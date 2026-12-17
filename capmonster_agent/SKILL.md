---
name: capmonster-mcp
description: How to analyze a captcha-protected page and solve it using the capmonster MCP server as the solve brain, driven by a patchright MCP server (a stealth Playwright browser kept alive across tool calls) that does all page work — navigation, interaction, reading the live DOM/network, and injecting the solution back into the page — and how to move a working solve into the user's own code with the official CapMonster SDK. Also covers a no-browser path for when the task type and parameters are already known. Use whenever the user gives a URL with a captcha, asks "what captcha is this / solve this captcha", wants a reusable script, or wants CapMonster integrated into their project.
---

# CapMonster MCP + patchright MCP: analyze, solve, move into code

This is a **strict, ordered procedure**. Pick your path below, then follow its numbered
steps in order. Within a path, do not reorder them, do not skip a step, and do not
improvise a shortcut — in particular,
**do step 2 (`get_supported_tasks`) before you open the page**, and **never write
extraction code before the step-5 docs lookup**. Each step below states what to do
and what must be true before you move on.

## Pick your path

- **Browser path (default).** The user gives a URL and the captcha has to be found on the
  live page: Steps 1–8, then Step 9 if the goal is code. Needs both servers below.
- **No-browser path.** The task type and its parameters are already known (from the user's
  existing code, a previous run, or the user's own words), or the only job is to integrate
  CapMonster into a backend. Do not open any page and do not use patchright — the
  `capmonster` server alone is enough: Step 2 → Step 5 (the type's docs page +
  a `get_task_parameters` cross-check) → Step 7 (one test `create_task` +
  `get_task_result_wait`) → Step 9.
  Skip Steps 1, 3, 4, 6 and 8. This is the one sanctioned shortcut; if the type needs
  values that only exist on a live page (tokens, nonces that change per load), you cannot
  know them in advance — take the browser path.

Whichever path you take, if the solve has to end up in the user's code, finish with Step 9:
the official CapMonster SDK for the project's language, not hand-written REST calls (REST only
when the SDK does not fit the project's stack, see Step 9).

## Sections to load on demand

This file is the core of the skill. The details of five steps live in sections you load when you reach them. A section is part of its step, not optional reading.

| Section | Load it | What it holds |
|---|---|---|
| `proxies` | Step 1, as soon as a proxy comes up; again before you set one in Step 3 or Step 7 | the two kinds of proxy, the same-IP rule, the proxy-mandatory types, testing a proxy with curl |
| `markers` | Step 4 | what each vendor looks like on the page and which task type it maps to |
| `extraction` | Step 6 | the extraction script, stale-capture traps, moving large payloads file-to-file |
| `injection` | Step 8 | how to apply each solution shape in the live page and verify it |
| `code` | Step 9 | SDK or REST, requirements for the code you write, running scripts for the user |

Load a section with `get_skill(section="<name>")`, or read the resource `skill://capmonster-mcp/<name>.md`. `get_skill(section="all")` returns the core and every section as one text.

If you read this skill from a file or a URL because the `capmonster` server is not connected yet, the sections are files next to it: `skill/<name>.md`, for example https://raw.githubusercontent.com/CapMonsterCloud/capmonster-mcp-captcha-solver/main/capmonster_agent/skill/proxies.md. This procedure is written for the `capmonster` and `patchright` MCP tools. If you will not have them, follow `SKILL_NO_MCP.md` in the same folder instead of this skill.

## The two servers (roles, never conflated)

- **`capmonster` MCP** (`mcp__capmonster__*`) — the **solve brain**. Backed by
  CapMonster Cloud. It has **no browser**: it lists task types, serves docs, creates
  and polls the solve task. Your client lists its tools; each tool's description is the
  reference for its arguments and limits (polling interval, how long a result is kept)
  — don't rely on numbers from memory or from this skill. The skill itself is also
  available as the `get_skill` tool.
- **`patchright` MCP** (`mcp__patchright__*`, the `capmonster-mcp-patchright` npm package) — the
  **eyes and hands** (browser path only): a live, stateful, stealth browser (a hardened Playwright fork
  that defeats most automation detection), headed by default, that keeps one browser
  context alive across tool calls. Everything that touches the page goes through it:
  navigation, clicks/typing/submits, reading the live DOM/network, and injecting the
  solution. `browser_navigate` auto-starts a session with sane defaults; call
  `browser_start` explicitly only to set non-default options (proxy, userAgent,
  locale, geolocation, etc. — see the `proxies` section).

  > **`browser_evaluate` runs in an ISOLATED world by default — page globals are
  > invisible there.** For stealth, JS runs in an isolated context that shares the DOM
  > but NOT the page's `window`: reading a page global (`window.grecaptcha`,
  > `v_appId`, …) or **calling a page-registered callback** returns `undefined` /
  > "is not a function". To reach them, pass **`world:"main"`** to `browser_evaluate`
  > (or `browser_run_code_unsafe`) — it runs in the page's real world. Use `"main"`
  > for callback-style injection (Step 8); keep the default (isolated) for plain
  > DOM/identify reads. (This is what the `-mainworld` package adds over upstream.)

On the browser path there is exactly one browser (patchright's). Do all page work in
patchright and all solving in capmonster.

## Where to stop (decide this before you start)

The user's goal sets the finish line. Read it, pick one, and stop there:

- **"Is this captcha type supported?"** → finish after **Step 4** (identified the
  vendor and confirmed it maps to a type in the Step-2 list; that list is the authority
  here, the Step-5 docs lookup is not needed). Do not solve.
- **"Does CapMonster return a token on this page?"** → finish after **Step 7**
  (a successful `get_task_result`). Do not inject.
- **"Give me a working / reusable solve (script)"** → go all the way through
  **Step 8** (injection verified), then Step 9 if a script was requested.
- **"Integrate CapMonster into my project / backend"** → finish with **Step 9**: code in
  the user's project using the official SDK. Run a successful test solve first (Step 7);
  on the browser path also Step 8, so the integration is built on a flow you verified.

Announce which finish line you're working toward at the start.

## Proxies

A user-supplied proxy can go to the **solver** (fields inside the `create_task` object) or to the **browser** (`browser_start(proxy=…)`), and IP-bound challenges need the **same** proxy in both. Test a proxy with `curl` before building anything on it. Load the section **`proxies`** as soon as a proxy comes up.

---

## Step 1 — Intake (ask before touching anything)

Ask the user, and wait for the answer:

1. **Is the captcha directly on the URL, or must it be triggered** by a click, form
   submit, scroll, or login? (This decides whether Step 3 needs a gating interaction.)
2. **Any hints?** e.g. the URL is only reachable via a specific proxy, extra headers
   are required, a login is needed, the captcha only appears for certain regions/UAs.
   If the user offers a proxy, work out whether it needs to go on the solver
   (`create_task`), the browser (`browser_start`), or — for IP-bound challenge types
   (DataDome, Imperva, TSPD, Hunt, `cf_clearance`, or any type the docs mark proxy fields
   `required` for) — **both** (see the `proxies` section).

Do not guess these — they change the whole run. If the user already told you, restate
your understanding and proceed.

## Step 2 — `get_supported_tasks()` FIRST (before opening the page)

Call `get_supported_tasks()` and load the list of supported task types into context.
You will match whatever you see on the page against **this** list in Step 4, so you
must have it before you look at the page. The result has two lists: `top_level` (values
for the task's `type`, e.g. `RecaptchaV2Task`, `TurnstileTask`) and `custom` (`CustomTask`
classes, e.g. `DataDome`, `Imperva`, `TenDI`; a task for these is
`{"type": "CustomTask", "class": "<name>", ...}`) — see Step 5.

Do not proceed to Step 3 until you have the task-type list. If a setup check already called
`get_supported_tasks` in this conversation (it may run before Step 1), that list counts; do not
call it again.

## Step 3 — Open the page in patchright

`browser_navigate(url)`. Patchright clears most anti-bot interstitials (Cloudflare
"Just a moment…", Akamai/DataDome) on its own. Then, **based on the Step-1 answer**:

- If the captcha must be triggered, perform the gating interaction now
  (`browser_click`, `browser_type`, `browser_fill_form`, `browser_press_key`) so the
  challenge actually renders.
- If the user gave hints (proxy-only, headers, login), honor them here. A **UA-based**
  block can use `get_actual_user_agent()`. An **IP-reputation** block that stealth can't
  clear needs a *browser* proxy — see the `proxies` section: `browser_start(proxy=
  {server, username, password})` (authenticated or not, no `.mcp.json` edit needed). A
  proxy the user gives for *solving* (IP-bound token, DataDome/Imperva) does not belong
  here — it goes into `create_task` in Step 7.

## Step 4 — Identify the captcha (match against the Step-2 list)

Read the **live** page and match what you find against the supported-task list from
Step 2, using the marker table (section `markers`). Read markers via `browser_snapshot` (structure),
`browser_evaluate` (DOM/globals/hidden fields), and `browser_network_requests`
(challenge XHR URLs — many vendors put the param you need straight in the URL).

Load the section **`markers`** now. It has the table of what each vendor looks like on the page (markers, the values to pull, the CapMonster task type) and the CustomTask-versus-top-level naming. The table only helps you recognize the vendor; Step 5 confirms the type and the fields.

If you don't see a captcha, don't conclude there isn't one — rule out, in order:
(1) an **interaction gate** (do the gating interaction, re-read); (2) **timing**
(`browser_wait_for` a marker, re-snapshot); (3) an **IP-reputation block** (needs a
proxy); (4) a **vendor outside this table** (check `get_supported_tasks()` by the
vendor's own script-domain/class name). Only then conclude "no supported captcha".

**Finish line check:** if the goal was only "is it supported?", stop here — report the
identified vendor and its supported task type.

## Step 5 — MANDATORY docs lookup (read the WHOLE per-vendor page, not greps, never the full dump)

Once you've identified a captcha, you **must** consult the docs before writing a single
line of extraction code. This gate is not optional and not skippable. The Step-4 table
is only an index — it does not count as "consulting the docs" and may be out of date,
so confirm the type and fields here even when the table already looks complete.

> **⚠️ Read the ENTIRE doc page for the solved type — do not grep it in fragments.**
> The vendor page is the source of truth for the *procedure*, and its **worked "Examples of solving…"
> section is the canonical flow** — often materially different from the Step-4 table and
> from the parameter-*extraction* snippet earlier on the same page. Skim only the marker
> table + "How to find parameters" snippet and you'll miss the real create/solve/inject
> recipe and reinvent a broken one.

1. **`get_docs(url)` on the ONE per-vendor page — never the full dump.**
   Fetch the llms.txt index at `https://docs.capmonster.cloud/llms.txt` first (if you
   don't already have it) and pick that vendor's single doc URL from it. **Do not call
   `get_docs("https://docs.capmonster.cloud/llms-full.txt")`** — it's a ~650KB dump of
   *every* captcha type concatenated; it is not a valid substitute for the per-vendor
   page and must not be used as a routine fallback.
   Some per-vendor pages are themselves large (e.g. the Cloudflare Challenge page, which
   covers several `cloudflareTaskType` modes with full worked examples per language) and
   won't fit in one call. **Prefer jumping to sections over paging by hand:** the first
   chunk of a large page is prefixed with a **section outline** listing every `##`/`###`
   heading and the exact `section="…"` string to fetch it. Then call
   `get_docs(url, section="Examples of solving")` (or `section="Create task"`,
   `section="Get task result"`, etc. — matching is case-insensitive substring) to get that
   whole section, nested subsections included, in one call. If you'd rather read raw, the
   page also paginates: each chunk carries a `[chars X-Y of TOTAL … call again with
   offset=Y]` header — **keep calling `get_docs(url, offset=Y)` until it says "end of
   document"**, don't stop at the first chunk. Either way you must actually cover the whole
   relevant page — do not settle for a few greps — including, at minimum, all of:
   - the **request-parameters** section (required vs optional, nesting, enums, and any
     mode selector like `cloudflareTaskType` with each of its values);
   - the **`## How to find all required parameters`** section (how to extract each param
     from a live page — this is *parameter extraction*, not the solve recipe);
   - **every `## Create task` / `## Get task result` variant** for the mode you're in;
   - the **`## Examples of solving …`** section — the end-to-end worked flow (fetch →
     createTask → poll → inject → verify). **This is the recipe you follow.** If a
     language example exists (Python/Node/C#), read it line by line and mirror its
     control flow, its headers, and how it obtains and encodes the HTML/params.
   If — and only if — the vendor genuinely has no entry in the llms.txt index (so no
   per-vendor URL exists), that's the one case where the full dump is a last resort:
   say so explicitly, then hand `get_docs("https://docs.capmonster.cloud/llms-full.txt")`
   to a subagent (Agent tool) to extract and summarize just that vendor's section — never
   read the full dump inline yourself. (`get_docs` only fetches `docs.capmonster.cloud` /
   `api.capmonster.cloud` URLs.)
2. **`get_task_parameters(task_type)`** — a machine-readable field list for that exact
   type or `CustomTask` class (required vs. optional, nesting, enums), read from the
   OpenAPI spec. Use it to **cross-check** the page, not to replace it.

**Order of trust** when sources disagree about a field name, its nesting, whether it is
required, or an enum value:

1. **the per-type docs page** — field names, nesting, required/optional, the solution
   shape, and the procedure (how to extract each parameter, the worked example);
2. `get_task_parameters` / the OpenAPI spec
   (`https://api.capmonster.cloud/openapi.json`) — a cross-check against typos
   and drift, and the fallback when the type has no docs page.

Build the task from the docs page, then compare it with `get_task_parameters`. If they
differ, follow the docs page and write the discrepancy down so you can tell the user; if
`create_task` then rejects the task with a validation error, re-read that field in the spec
before changing anything else. The list of supported task types comes from
`get_supported_tasks`. Do not extrapolate a shape from a different vendor's task, and do
not settle on a plausible-sounding type name on the strength of only one source. Some types
require a proxy to solve at all — if the docs list proxy fields, treat that as a signal, and
if the user gave no proxy, be ready to ask for one in Step 7.

**Follow the doc's worked example over your own instinct.** When the "Examples of
solving…" section shows a specific way to obtain the challenge HTML/params (e.g. a raw
HTTP fetch vs. a browser render), do it *that* way first. Only deviate if it verifiably
fails, and say why. Details that look cosmetic are often load-bearing: the exact header
set (incl. `sec-ch-ua`/`sec-ch-ua-platform`), the `Accept-Encoding` value, whether the
HTML is taken as decompressed **text** then base64'd (not raw/compressed bytes), and the
UA matching between solve task and browser. See Step 6 for the encoding pitfalls.

## Step 6 — Write the extraction script and RUN it via patchright

Load the section **`extraction`**. In short: write a `detect()` function that pulls the parameters Step 5's docs list, run it on the live page with `browser_evaluate`, and check that every required field is present and has the shape the docs describe. All parameters must come from the same page state. A task that holds a large blob (page HTML, several images) is never typed into `create_task` by hand: it goes file-to-file (`browser_save_blob` + `create_task(task_file=…)`) or through a script. The section also has the probe script and the Cloudflare stale-capture traps.

## Step 7 — Create the task and poll (loop on error)

`create_task(task={...})` with the extracted params, then collect the result
with `get_task_result_wait(task_id=...)`, which polls to completion for you, within the API's
polling limits. Use `get_task_result(task_id=...)` only if you want to drive the loop
yourself; the tool descriptions state the polling limits and how long a result is kept
(an expired result comes back as `ERROR_NO_SUCH_CAPCHA_ID`). The per-type polling schedule matters
only for project code: see Step 9. In this session, solve through the `capmonster` tools, not through
hand-made REST calls (curl, requests); REST belongs only in the code you write for the user, and
there only when no SDK fits (Step 9).

- **On error** → recheck the docs (Step 5), recheck the live page and the extraction
  output (Step 6), correct the task object, and `create_task` again. Loop until the
  result is a real solution, not an error. A **proxy-related error** comes back almost
  immediately — if it does and no proxy was supplied, ask the user for one and add it
  as the `proxyType`/`proxyAddress`/… fields *on the task object* (this is the solver
  proxy — no `.mcp.json` edit, no restart; see the `proxies` section). (Still
  "processing" after several polls is a mildly good sign, not a reason to abandon.)
  **`ERROR_CAPTCHA_UNSOLVABLE` on the first attempt, with parameters you've already
  verified are correct, is often transient** — confirmed live and repeatedly (5+ times
  across different sites/types): a second `create_task` with the *identical* task object
  frequently succeeds where the first one reported unsolvable. Retry once with the same
  parameters before concluding the params themselves are wrong or re-extracting anything —
  only fall back to re-checking params/docs if the retry also fails.
- **On success** → read the solution. On the browser path, where Step 8 injects it, ask for the
  result with `get_task_result_wait(task_id=..., result_file="/tmp/cm-<task_id>.json")`: a long
  token or cookie value then stays out of your own output (section `injection` shows how to
  hand it to the page). Without a browser step, call it without `result_file`. **Read the solution's shape from that vendor's
  docs** (Step 5) before extracting a field — the result's `solution` is CapMonster's
  raw solution verbatim, and both the field names (`gRecaptchaResponse`, `token`,
  `cookie`, `ticket`+`randstr`, …) and the nesting vary by type. Extract defensively. If
  the solution carries its own `userAgent` / `headers["User-Agent"]` (Cloudflare
  Challenge, FunCaptcha, AWS WAF, Binance, TenDI, Basilisk), the token is bound to **that**
  UA, normally the one you passed in the task — carry it into Step 8's injection and any
  follow-up requests (one UA for the whole flow, see "One User-Agent" in Step 9).

**Finish line check:** if the goal was only "does CapMonster return a token?", stop
here — report the solution.

## Step 8 — Inject the solution and verify (in-session)

Load the section **`injection`**. In short: read the injection example on the vendor's docs page (Step 5), apply the solution in the live patchright context (`browser_evaluate` / `browser_click`; a page-registered callback needs `world:"main"`, see "The two servers"), then verify that the page accepted it. If the captcha reappears, rule out a wrong token/UA pairing and a solver↔browser IP mismatch before concluding the solve failed.

## Step 9 — Move the solve into the user's code (only if asked)

Load the section **`code`**. In short: mirror the verified flow in the user's code with the official CapMonster SDK for the project's language (REST only when no SDK fits, and tell the user why), read the key from `CAPMONSTER_API_KEY`, use one User-Agent for the whole flow, and obtain one-time parameters from the page on every run. The section also covers timeouts, errors, browser-driven scripts, and running scripts for the user in the foreground with visible progress.

## Things to avoid

- Don't reorder the steps or skip the Step-5 docs gate: no extraction code before docs.
- Don't hardcode a task type, its fields, timings or limits from memory or a previous session. Reconfirm them with `get_supported_tasks`, `get_task_parameters` and `get_docs` every time.
- Don't expect `capmonster` to load a page: it has no browser. All page work is patchright.
- Don't give up on an interaction-gated or edge-blocked page after one navigate, and don't mix params from different page states.
- Don't type or paste a large base64 blob into a tool call (section `extraction`).
- Don't build on a user-supplied proxy before curl-testing it, and don't expect `browser_start` with a new proxy, `userAgent` or `locale` to change a running session (section `proxies`).
- Don't run a long test silently in the background (section `code`).
- Don't call `mcp__capmonster__*` or patchright tools from a generated script, don't hardcode the API key or put it in frontend or browser code, and don't add `patchright` to a backend that already has its parameters (section `code`).
- Don't replace `create_task` / `get_task_result_wait` with curl or requests in the session, and don't write REST calls in project code when an SDK for the language exists and fits (section `code`).
