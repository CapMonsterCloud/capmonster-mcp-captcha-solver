---
name: capmonster-cloud
description: How to find a captcha on a page, solve it with CapMonster Cloud and move the working solve into the user's code, when the `capmonster` MCP server is not available. Everything is done with plain HTTP calls, the official CapMonster SDK and a script. Use when the user gives a URL with a captcha, asks "what captcha is this / solve this captcha", wants a reusable script, or wants CapMonster Cloud integrated into their project, and no CapMonster MCP tools are connected.
---

# CapMonster Cloud without the MCP server: analyze, solve, move into code

This is the variant for agents that have no `capmonster` MCP tools. If those tools are connected, use `SKILL.md` instead. Here the same work is done with HTTP calls, the official SDK and scripts you run yourself.

This is a **strict, ordered procedure**. Pick your path, then follow its steps in order: do not reorder them, do not skip a step, and **never write extraction code before the Step 5 docs lookup**.

## What you need

- **A shell** where you can run Python or Node (or the language of the user's project).
- **The API key in the `CAPMONSTER_API_KEY` environment variable.** If it is not set, ask the user to set it in their environment. Never ask them to paste the key into the chat, never put it in code, and never write it to a file the project commits.
- **A browser script**, for the live-page path only: a script with `patchright` (a stealth fork of Playwright; prefer it) or `playwright`, run headed, installed per its README. All page work (opening the page, interaction, reading the DOM and the network, injecting the solution) is done by scripts you write and run. A plain HTTP client is blocked by most captcha pages. Every script run starts a fresh browser: keep a multi-stage flow in one script, or use a persistent context (a user-data directory) so cookies survive between runs.

Check the key and the connection once. A balance in the answer means both work:

```bash
curl -s -X POST https://api.capmonster.cloud/getBalance \
  -H 'Content-Type: application/json' \
  -d "{\"clientKey\":\"$CAPMONSTER_API_KEY\"}"
```

## Pick your path

- **Live-page path (default).** The user gives a URL and the captcha has to be found on the page: Steps 1–8, then Step 9 if the goal is code.
- **Known-type path.** The task type and its parameters are already known (from the user's existing code, a previous run, or the user's own words), or the only job is to integrate CapMonster into a backend. Do not open a page: Step 2 → Step 5 → Step 7 (one test solve) → Step 9. If the type needs values that exist only on a live page (tokens or nonces that change per load), take the live-page path.

## Where to stop

The user's goal sets the finish line. Announce it at the start and stop there:

- **"Is this captcha type supported?"** → after Step 4. Do not solve.
- **"Does CapMonster return a token on this page?"** → after Step 7. Do not inject.
- **"Give me a working / reusable solve (script)"** → through Step 8 (injection verified), then Step 9.
- **"Integrate CapMonster into my project / backend"** → finish with Step 9. Run a successful test solve first (Step 7); on the live-page path also Step 8.

## Reading the documentation

The docs are Markdown pages. The index is `https://docs.capmonster.cloud/llms.txt`; every page in it has a `.txt` URL. **Download a page with `curl` to a file and read the whole file.** Many fetch tools return a summary, and a summary drops the worked examples, which are the recipe you follow. Do not use `llms-full.txt` (about 1 MB, every type at once). Take documentation only from `docs.capmonster.cloud` and `api.capmonster.cloud`.

## Proxies

A user-supplied proxy can go to two places, and for IP-bound challenges it must go to **both**, the same proxy:

- **The solver.** Fields inside the task object: `proxyType`, `proxyAddress`, `proxyPort`, `proxyLogin`, `proxyPassword`. Authentication (`user:pass`) goes into `proxyLogin` / `proxyPassword`.
- **The browser.** The `proxy` option (`server`, `username`, `password`) of the script's browser launch or context. It is fixed when the browser starts: to change it, start a new browser (cookies and challenge state are lost).

A proxy requirement means the challenge, or the token it produces, is bound to the IP. DataDome, Imperva, TSPD, Hunt and Cloudflare Challenge in `cf_clearance` mode need **your own** proxy and fail without one; the docs mark the proxy fields `required` for such types. TSPD also needs a static session (the same exit IP in every stage). If the proxy authorizes by IP instead of user:pass, add CapMonster's solver IP `65.21.190.34` to its allow-list. A proxy that only gets the browser to a geo-restricted page, with no IP-bound challenge, is browser-only.

**Test a proxy before building on it**, with `curl`, not a full browser run:

```bash
curl -s -x "http://user:pass@host:port" https://api.ipify.org --max-time 20 -w " %{time_total}s\n"
curl -s -o /dev/null -w "target HTTP %{http_code}\n" -x "http://user:pass@host:port" https://<target>/ --max-time 25
```

A certificate error against the target means the proxy intercepts TLS: drop it. `000` or a closed tunnel means a dead exit: drop it. Multi-second latency risks `ERROR_RECAPTCHA_TIMEOUT` in the solver. A clean answer from ipify and a real response from the target (even a `403` challenge page) means a good candidate. Given a list, test all of them first, rank them, tell the user the shortlist, then run the best ones.

## Step 1 — Intake (ask before touching anything)

Ask the user and wait for the answer:

1. Is the captcha directly on the URL, or must it be triggered by a click, form submit, scroll or login?
2. Any hints? A proxy the page is reachable through, required headers, a login, regions or User-Agents for which the captcha appears. Work out where a proxy goes (see Proxies).

If the user already told you, restate your understanding and proceed.

## Step 2 — Get the list of supported task types

The task types are in the OpenAPI spec. Top-level types and `CustomTask` classes (for example `DataDome`, `Imperva`, `TenDI`) are listed separately:

```bash
curl -s https://api.capmonster.cloud/openapi.json | python3 -c "
import json, sys
s = json.load(sys.stdin)['components']['schemas']
print('types:', [k for k in s['Task']['discriminator']['mapping'] if k != 'CustomTask'])
print('CustomTask classes:', list(s['CustomTask']['discriminator']['mapping']))"
```

Do this before you open the page: you will match what you see against this list. A `CustomTask` class is sent as `{"type":"CustomTask","class":"<class>","metadata":{…}}`.

## Step 3 — Open the page

Open the URL in the browser. If the captcha must be triggered, do the gating interaction now so the challenge renders. Take one current User-Agent from `https://capmonster.cloud/api/useragent/actual` and set it on the browser before the first request: CapMonster requires a current Windows User-Agent, and one User-Agent has to carry through the whole flow (see Step 9). An IP-reputation block that stealth does not clear needs a browser proxy.

## Step 4 — Identify the captcha

Read the **live** page and match it against the Step 2 list: the page structure, hidden fields, JS globals, and the URLs of the challenge requests in the network log (`page.on('request', …)` / `page.on('response', …)` in the script; many vendors put the parameter you need straight in the URL). The table of what each vendor looks like, what to pull and which task type it maps to is in `skill/markers.md`: https://raw.githubusercontent.com/CapMonsterCloud/capmonster-mcp-captcha-solver/main/capmonster_agent/skill/markers.md. It is an index for recognizing the vendor, not the source of truth: Step 5 confirms the type and the fields. If you cannot fetch it, pick the type from the page descriptions in `llms.txt`.

If you do not see a captcha, do not conclude there is none. Rule out, in order: an interaction gate (do it, read again); timing (wait for a marker, read again); an IP-reputation block (needs a proxy); a vendor outside the table (check the Step 2 list by the vendor's script domain or class name). Only then conclude "no supported captcha".

**Finish line check:** if the goal was only "is it supported?", stop here and report the vendor and its task type.

## Step 5 — MANDATORY docs lookup

Before any extraction code, read the docs for the type you identified. The Step 4 table does not count: it may be out of date.

1. **Read the whole per-type page** (find its URL in `llms.txt`, download it, read the file). Take the task type name from the `type` field of the request examples on the page, not from the URL (some slugs are old names such as `no-captcha-task`). Cover at least the request parameters (required or optional, nesting, enums, any mode selector such as `cloudflareTaskType` with each value), the section on how to find the parameters on a live page, every create-task and get-result variant for your mode, and the **"Examples of solving"** section. The worked example is the recipe: read the language example line by line and mirror its flow, its headers, and how it gets and encodes the HTML or parameters.
2. **Cross-check the fields against the spec.** In `openapi.json`, `components.schemas.Task.discriminator.mapping[<type>]` (or `CustomTask.discriminator.mapping[<class>]`) is a `$ref` to the type's schema. It lists the fields, the required ones, a `description` that records mutually exclusive variants (the flat required list cannot show them), and `x-solution`, the name of the solution schema.

When they disagree about a field name, nesting, whether it is required or an enum value, **the docs page wins**; the spec is a check against typos and the fallback when a type has no page. Write the discrepancy down so you can tell the user. Do not extrapolate a shape from another vendor's task. Follow the doc's worked example over your own instinct and deviate only if it verifiably fails, and say why: details that look cosmetic (the exact header set including `sec-ch-ua`, the `Accept-Encoding` value, HTML taken as decompressed text before base64, the same User-Agent in the task and the browser) are often load-bearing.

## Step 6 — Extract the parameters and verify them

Write code that pulls exactly the parameters Step 5 says the task needs, **run it on the live page** (`page.evaluate` in your browser script), and check the output: every required field is present and non-empty, and each value has the shape the docs describe. Page globals are reachable only from the page's main world; read hidden fields, inline scripts and the network log for the rest.

- All parameters must come from the **same page state**. Challenge IDs are usually single-use and session-bound, so extract again after any navigation or reload.
- For an HTML snapshot (`htmlPageBase64` and similar), capture it the way the Step 5 example does, usually a raw HTTP request and not the browser's rendered DOM. Base64 the **decompressed text**, not the raw compressed bytes, and do not ask for an encoding you cannot decode (drop `br` unless brotli is installed).
- **Cloudflare `cf_clearance`:** capture the page with a one-shot request outside the browser (`curl`, `requests`, `fetch` in a throwaway process) through the same proxy you give the task. Never take it from `document.documentElement.outerHTML`, and never re-fetch it from the live browser: the challenge keeps running there and may already be cleared. Before using the capture check that the status is `403`, the title is `Just a moment...` and the body has `cType` / `cRay` / `chlPageData` markers. If not, the capture is stale: discard it and capture again.
- **Build large payloads in code, never by hand.** A page's HTML in base64, or a `ComplexImageTask` with several images, runs from several KB to megabytes. Read the bytes from the response or a file, encode them in the script, and put them into the request object there. Do not paste a long base64 literal into a script or a command: one dropped or unclosed quote silently merges array elements (a 9-image task became "Image count: 1, but the task supports: 9").

## Step 7 — Create the task and poll (loop on error)

Run the solve in a script, using the official SDK for the language you run (Step 9 says how to pick it and when REST is the fallback). Build the request from the SDK's request class and let the SDK poll. With raw REST:

- `POST https://api.capmonster.cloud/createTask` with `{"clientKey": …, "task": {…}}` returns a `taskId`;
- `POST https://api.capmonster.cloud/getTaskResult` with `{"clientKey": …, "taskId": …}` until `status` is `ready`. The limit is 120 requests per task, and exceeding it can lock the account temporarily. Take the first delay, the interval and the total timeout for the type from its docs page (the "Recommended timeout" line) or the SDK source, never from memory. A result is kept only a few minutes: an expired one comes back as `ERROR_NO_SUCH_CAPCHA_ID`.

Print the `taskId` and each poll so the user sees progress, and never print the key. A real solve is paid: ask the user before the first one.

- **On error:** recheck the docs (Step 5), the live page and the extraction output (Step 6), correct the task and create it again. A proxy-related error comes back almost at once: if no proxy was given, ask the user for one and add it to the task fields. `ERROR_CAPTCHA_UNSOLVABLE` on the first attempt with parameters you already verified is often transient: retry **once** with identical parameters before re-checking anything. Errors a retry cannot fix (bad key, no balance, invalid parameters) are reported to the user: [error list](https://docs.capmonster.cloud/docs/api/api-errors.txt).
- **On success:** read the solution's shape from the type's docs page before taking a field: the names (`gRecaptchaResponse`, `token`, `cookie`, `ticket` + `randstr`, …) and the nesting differ per type. If the solution carries its own `userAgent` (or `headers["User-Agent"]`: Cloudflare Challenge, FunCaptcha, AWS WAF, Binance, TenDI, Basilisk), the token is bound to that value: use it for the injection and every follow-up request.

**Finish line check:** if the goal was only "does CapMonster return a token?", stop here and report the solution.

## Step 8 — Inject the solution and verify

Read the injection example on the vendor's docs page; if there is none, derive it from the widget. Apply it in the live browser, then verify:

| Solution shape | How it is applied |
|---|---|
| Cookie (AWS WAF `aws-waf-token`, DataDome, Imperva) | Set it in the browser's cookie jar so page scripts reading `document.cookie` see it, then reload |
| Token into a hidden field + submit (reCAPTCHA v2/v3, most `*Task`) | Set the `g-recaptcha-response` textarea (or the equivalent field), then submit |
| Direct JS callback (Turnstile and widgets with a registered `callback`) | Call the page's callback with the token, **in the page's main world** |
| DOM changes + synthetic events (Altcha, custom widgets) | Set the hidden inputs and widget state, dispatch a `change` / `click` event |
| Click coordinates (`ComplexImageTask`, image grid) | Real mouse clicks on the returned cells |

The main-world rule: in a script, vanilla `playwright`'s `page.evaluate` already runs in the main world; in `patchright` pass the main-world flag (`isolatedContext=false`), otherwise page globals are invisible and page-registered callbacks cannot be called. If a form submit through a script (`form.submit()` or a scripted `click()`) does nothing, try a real mouse click on the button.

**Verify:** for cookies, set and reload in the same browser; for tokens and callbacks, re-read the hidden field or watch for the success state or navigation. If the captcha reappears, rule out a wrong token/User-Agent pairing, a solver↔browser IP mismatch, and (for callbacks) a call made outside the main world, before concluding the solve failed.

## Step 9 — Move the solve into the user's code (only if asked)

Mirror the flow you verified in code the user owns: get the parameters, create the task, collect the result, apply the solution, continue. Only the tooling changes.

- **Client.** Use the **official CapMonster SDK for the project's language**. The type's docs page carries a worked example per language with the package and request class; check them against the SDK's own README (`capmonster-<language>-captcha-solver` under `github.com/CapMonsterCloud`), and do not recall names from memory. The SDK holds the request class per type, the polling schedule and timeout per type, and typed errors, so do not re-create parameter dicts or polling next to it. Fall back to REST ([createTask](https://docs.capmonster.cloud/docs/api/methods/create-task.txt), [getTaskResult](https://docs.capmonster.cloud/docs/api/methods/get-task-result.txt)) only when the language has no SDK, the SDK has no request class for the type, or it does not fit the project (its async or HTTP client conflicts with the project's, a new dependency is not allowed, or it cannot apply a required proxy or TLS setting). Tell the user which reason applies. Either way check the type and every field name against the docs page: an SDK's parameter names can differ from the API's.
- **API key** from `CAPMONSTER_API_KEY`, passed to the client. Never hardcode it, never commit a real key, never put it in frontend or browser code: CapMonster calls run on the backend.
- **Timeouts.** With an SDK keep its per-type polling schedule and set only the HTTP timeout it exposes. With REST take the schedule from the docs page or the SDK source, put polling in one wrapper with a hard overall deadline, and never poll in an unbounded loop.
- **One User-Agent for the whole flow.** Some captchas bind to the User-Agent when the challenge starts (you pass it as `userAgent` in the task), others check it when you submit (the solution returns the one to use). In practice both are the same value: take the current one from `https://capmonster.cloud/api/useragent/actual`, set it once on the HTTP session or browser before the first request (HTTP libraries send their own unless you set it), and also pass it as `userAgent` in the task when the docs page lists that field. If the solution carries a `userAgent`, send every follow-up request with exactly that value. If the user supplies their own User-Agent, use theirs throughout. Never invent one.
- **Per-run values.** The code gets one-time parameters (tokens, nonces, challenge values) from the page on every run. Never copy them from the interactive session into the code.
- **Errors.** Tell errors a retry cannot fix apart from transient ones and retry transient ones a bounded number of times (`ERROR_CAPTCHA_UNSOLVABLE` once, with identical parameters).
- **A browser only when the project needs one.** A backend that already has the parameters needs the CapMonster client only. If the code drives a browser, load the page with `patchright`, do the gating interaction, run the Step 6 extraction, create and collect the task, then run the Step 8 injection. Use `page.goto(url, timeout=60000)` and a short wait after it.

**When you run a script for the user, run it in the foreground with visible progress.** The user must be able to tell "working" from "hung": stream the output, print before each network wait and each poll (`Proxy 3/10 …`, the `taskId`), wrap the run in a timeout, and say the expected duration before you start. Do not iterate a long list silently: test first, shortlist, tell the user the plan, then run the short list with a line per item.

## Things to avoid

- Don't skip the Step 5 docs lookup and don't write extraction code before it.
- Don't hardcode a task type, its fields, timings or limits from memory or a previous session: read them from the docs page, the spec and the SDK each time.
- Don't read a docs page through a summarizing fetch tool; download it and read the file.
- Don't mix parameters from different page states, and don't give up on an interaction-gated page after one visit.
- Don't paste large base64 blobs into code or commands by hand, and don't capture a Cloudflare challenge page from the live browser.
- Don't build on a proxy before testing it with `curl`, and don't expect a running browser to switch to a new proxy or User-Agent.
- Don't hardcode the API key, don't put it in frontend or browser code, and don't print it.
- Don't write REST calls in project code when an SDK for the language exists and fits the project.
- Don't run a long script silently in the background.
