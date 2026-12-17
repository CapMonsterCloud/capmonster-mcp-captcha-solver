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

## Sections to load on demand

This file is the core of the skill. The details of five steps live in sections you read when you reach them. A section is part of its step, not optional reading. Download it with `curl` to a file and read the whole file.

| Section | Read it | What it holds |
|---|---|---|
| [proxies](https://raw.githubusercontent.com/CapMonsterCloud/capmonster-mcp-captcha-solver/main/capmonster_agent/skill_no_mcp/proxies.md) | Step 1, as soon as a proxy comes up; again before you set one in Step 3 or Step 7 | the two kinds of proxy, the same-IP rule, the proxy-mandatory types, testing and ranking proxies with curl |
| [markers](https://raw.githubusercontent.com/CapMonsterCloud/capmonster-mcp-captcha-solver/main/capmonster_agent/skill/markers.md) | Step 4 | what each vendor looks like on the page and which task type it maps to |
| [extraction](https://raw.githubusercontent.com/CapMonsterCloud/capmonster-mcp-captcha-solver/main/capmonster_agent/skill_no_mcp/extraction.md) | Step 6 | the extraction script, stale-capture traps, building large payloads in code, script templates |
| [injection](https://raw.githubusercontent.com/CapMonsterCloud/capmonster-mcp-captcha-solver/main/capmonster_agent/skill_no_mcp/injection.md) | Step 8 | how to apply each solution shape in the live page and verify it, with snippets |
| [code](https://raw.githubusercontent.com/CapMonsterCloud/capmonster-mcp-captcha-solver/main/capmonster_agent/skill_no_mcp/code.md) | Step 9 | SDK or REST, requirements for the code you write, templates, running scripts for the user |

## Proxies

A user-supplied proxy can go to the **solver** (fields inside the task object) or to the **browser** (a launch option of your browser script), and IP-bound challenges need the **same** proxy in both. Test a proxy with `curl` before building anything on it. Read the section **proxies** as soon as a proxy comes up.

## Step 1 — Intake (ask before touching anything)

Ask the user and wait for the answer:

1. Is the captcha directly on the URL, or must it be triggered by a click, form submit, scroll or login?
2. Any hints? A proxy the page is reachable through, required headers, a login, regions or User-Agents for which the captcha appears. Work out where a proxy goes (section proxies).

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

Open the URL in the browser. If the captcha must be triggered, do the gating interaction now so the challenge renders. Take one current User-Agent from `https://capmonster.cloud/api/useragent/actual` and set it on the browser before the first request: CapMonster requires a current Windows User-Agent, and one User-Agent has to carry through the whole flow (see Step 9). An IP-reputation block that stealth does not clear needs a browser proxy (section proxies).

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

Read the section **extraction**. In short: write code that pulls the parameters Step 5's docs list, run it on the live page with `page.evaluate` in your browser script, and check that every required field is present and has the shape the docs describe. All parameters must come from the same page state. A task that holds a large blob (page HTML, several images) is built and sent from code: you never paste a long base64 literal into a script or a command. The section also has the script templates and the Cloudflare stale-capture traps.

## Step 7 — Create the task and poll (loop on error)

Run the solve in a script, using the official SDK for the language you run (Step 9 says how to pick it and when REST is the fallback). Build the request from the SDK's request class and let the SDK poll. With raw REST:

- `POST https://api.capmonster.cloud/createTask` with `{"clientKey": …, "task": {…}}` returns a `taskId`;
- `POST https://api.capmonster.cloud/getTaskResult` with `{"clientKey": …, "taskId": …}` until `status` is `ready`. The limit is 120 requests per task, and exceeding it can lock the account temporarily. Take the first delay, the interval and the total timeout for the type from its docs page (the "Recommended timeout" line) or the SDK source, never from memory. A result is kept only a few minutes: an expired one comes back as `ERROR_NO_SUCH_CAPCHA_ID`.

Print the `taskId` and each poll so the user sees progress, and never print the key. A real solve is paid: ask the user before the first one.

- **On error:** recheck the docs (Step 5), the live page and the extraction output (Step 6), correct the task and create it again. A proxy-related error comes back almost at once: if no proxy was given, ask the user for one and add it to the task fields. `ERROR_CAPTCHA_UNSOLVABLE` on the first attempt with parameters you already verified is often transient: retry **once** with identical parameters before re-checking anything. Errors a retry cannot fix (bad key, no balance, invalid parameters) are reported to the user; a rejected key comes back as HTTP 403 with the error in a JSON body, so read the body before judging the status: [error list](https://docs.capmonster.cloud/docs/api/api-errors.txt).
- **On success:** read the solution's shape from the type's docs page before taking a field: the names (`gRecaptchaResponse`, `token`, `cookie`, `ticket` + `randstr`, …) and the nesting differ per type. If the solution carries its own `userAgent` (or `headers["User-Agent"]`: Cloudflare Challenge, FunCaptcha, AWS WAF, Binance, TenDI, Basilisk), the token is bound to that value: use it for the injection and every follow-up request.

**Finish line check:** if the goal was only "does CapMonster return a token?", stop here and report the solution.

## Step 8 — Inject the solution and verify

Read the section **injection**. In short: read the injection example on the vendor's docs page (Step 5), apply the solution in the live browser from your script (a page-registered callback needs the page's main world), then verify that the page accepted it. If the captcha reappears, rule out a wrong token/User-Agent pairing and a solver↔browser IP mismatch before concluding the solve failed.

## Step 9 — Move the solve into the user's code (only if asked)

Read the section **code**. In short: mirror the verified flow in the user's code with the official CapMonster SDK for the project's language (REST only when no SDK fits, and tell the user why), read the key from `CAPMONSTER_API_KEY`, use one User-Agent for the whole flow, and obtain one-time parameters from the page on every run. The section also covers timeouts, errors, browser-driven scripts, templates, and running scripts for the user in the foreground with visible progress.

## Things to avoid

- Don't skip the Step 5 docs lookup and don't write extraction code before it.
- Don't hardcode a task type, its fields, timings or limits from memory or a previous session: read them from the docs page, the spec and the SDK each time.
- Don't read a docs page through a summarizing fetch tool; download it and read the file.
- Don't mix parameters from different page states, and don't give up on an interaction-gated page after one visit.
- Don't paste large base64 blobs into code or commands by hand (section extraction).
- Don't build on a proxy before testing it with `curl`, and don't expect a running browser to switch to a new proxy or User-Agent (section proxies).
- Don't hardcode the API key, put it in frontend or browser code, or print it; don't write REST calls in project code when an SDK for the language exists and fits (section code).
- Don't run a long script silently in the background (section code).
