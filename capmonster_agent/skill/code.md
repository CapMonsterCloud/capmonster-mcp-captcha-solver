# CapMonster skill: moving the solve into the user's code

A section of the CapMonster skill (`SKILL.md`). Read it in Step 9, when the goal is code in the user's project (or when you run a script for the user).

## Step 9 — Move the solve into the user's code (only if asked)

Mirror the flow you just verified in code the user owns: obtain the challenge parameters,
create the task, collect the result, apply the solution, continue. Only the tooling changes.

**Choose the client.**

- **Use the official CapMonster SDK for the project's language.** The type's docs page (Step 5)
  carries a worked example per supported language: take the package name and the request class
  from it, and check them against the SDK's own README (repositories `capmonster-<language>-captcha-solver`
  under `github.com/CapMonsterCloud`). Don't recall names from memory. The SDK already holds what you would otherwise copy by hand:
  a request class per task type (the parameter list), the polling schedule and total
  timeout tuned per task type, and typed errors. Build the request from the SDK's class and
  let the SDK poll; don't re-create parameter dicts or polling next to it.
- **Fall back to the REST API** ([createTask](https://docs.capmonster.cloud/docs/api/methods/create-task.txt),
  [getTaskResult](https://docs.capmonster.cloud/docs/api/methods/get-task-result.txt)) when the
  project's language has no SDK, or the SDK has no request class for the task type you need
  (an SDK can lag the API), or the SDK does not fit the project's stack: its async or HTTP client
  conflicts with the one the project uses (say, the project is built on `asyncio` with its own HTTP
  layer or on synchronous code), a new dependency is not allowed, or it cannot apply a proxy or TLS
  setting the project requires. Tell the user which reason applies. Either way, check the task type and every field name against
  the per-type docs page (and cross-check with `get_task_parameters`): an SDK's parameter
  names can differ from the API's.

**Requirements for the code you write.**

- **API key:** read it from the `CAPMONSTER_API_KEY` environment variable and pass it to the
  client. Never hardcode it, never write a real key into a file the project commits, and
  never put it into frontend or browser code — CapMonster calls run on the user's backend.
- **Timeouts:** with an SDK, keep its per-type polling schedule and set only the HTTP
  request timeout it exposes. With raw REST, take the first-request delay, polling interval
  and total timeout for the task type from the same schedule the SDKs use — the per-type
  docs page, or the SDK source, e.g. the Python SDK's
  [`GetResultTimeouts.py`](https://github.com/CapMonsterCloud/capmonster-python-captcha-solver/blob/main/capmonstercloud_client/GetResultTimeouts.py)
  — and fall back to the limits in the `get_task_result_wait` / `get_task_result` tool
  descriptions if neither gives the type. Put polling in one wrapper function with a hard
  overall deadline, and never poll in an unbounded loop.
- **One User-Agent for the whole flow.** A captcha binds to a User-Agent in one of two places.
  Some need the right UA already when the challenge is *initiated* (page load, widget init), so
  you pass your UA to CapMonster in the task. Others do not care at initiation but check it when
  you *submit*, and then the solution returns the UA to submit with. In practice both are the same
  value: get the current one with `get_actual_user_agent` (in code: GET
  `https://capmonster.cloud/api/useragent/actual`), set it once on the HTTP session or browser
  before the first request (HTTP libraries send their own UA, e.g. `python-requests/…`, unless you
  set one, for example `session.headers["User-Agent"] = ua`), so the page load and the submit carry
  it, and also pass it as `userAgent` in the task when the type's docs page lists that field. If the solution
  carries a `userAgent` (or `headers["User-Agent"]`), send every follow-up request that uses the
  token with exactly that value (normally what you passed). If the user supplies their own UA
  (their browser or session), use theirs throughout instead. A token paired with a different UA
  is often rejected even though CapMonster solved it. Never invent a UA: take it from the
  endpoint, the tool, the user or the solution.
- **Per-run values:** the code must obtain one-time parameters (tokens, nonces, challenge
  values) from the page on every run. Never copy values from the interactive session into
  the code.
- **Errors:** tell apart errors a retry cannot fix (bad key, no balance, invalid
  parameters) from transient ones ([error list](https://docs.capmonster.cloud/docs/api/api-errors.txt));
  retry a transient failure with a bounded number of attempts (Step 7: `ERROR_CAPTCHA_UNSOLVABLE`
  is retried once with identical parameters).
- **Browser only when the project needs one.** A backend that already has the parameters
  needs no `patchright`, only the CapMonster client. If the project does drive a browser,
  see below.

**If the code drives a browser:**

- Load the page with `patchright` (same stealth engine), do any gating interaction, run
  the Step-6 `detect()`, call CapMonster (SDK or REST, per above) to create and collect the
  task, then run the Step-8 `inject()` and continue.
- Use `page.goto(url, timeout=60000)` and a short `page.wait_for_timeout(2000)` after
  it, since some pages keep the network busy.
- **A generated script cannot call `mcp__capmonster__*` or the patchright MCP tools** —
  those exist only in this session. The script uses its own `patchright`/`playwright` +
  the CapMonster client. Note the `world:"main"` MCP option has no direct script equivalent: in a
  script, **vanilla `playwright`'s `page.evaluate` already runs in the main world**, so a
  page-registered callback is callable directly; if the script uses the `patchright`
  engine, pass its main-world flag (`isolated_context=False` in Python, `isolatedContext: false` in Node.js) for
  the callback injection, mirroring what `world:"main"` did in-session.

### Run scripts in the FOREGROUND with visible progress — never a silent long run

When you execute a script or test *for the user* (as opposed to shipping code they'll
run themselves), the user is watching a terminal and must be able to tell "it's working"
from "it hung." A single long-running command that prints nothing for minutes is **not
OK** — the user can't distinguish progress from a freeze, and can't tell how much longer.

- **Run in the foreground, streaming output** — not detached/background where the user
  waits blind. The user should see each step as it happens.
- **Emit progress the whole way**: print before each network wait, print which
  proxy/attempt you're on and how many remain (`Proxy 3/10 …`), print the taskId and
  each poll. Every line is a "still alive" signal.
- **Bound the wall-clock and say so up front.** Wrap runs in a timeout so nothing can
  hang the session, and *tell the user the expected duration before you start*
  ("testing 10 proxies, ~30s each, up to ~5 min — you'll see a line per proxy").
- **Don't silently iterate a long list.** Curl-test first (see Step 1's proxy-testing
  rule), shortlist, tell the user the plan, then run the short list with per-item output.
- If something genuinely must run long, **narrate before launching** what will happen and
  what the user will see — never leave them staring at a stalled prompt.
