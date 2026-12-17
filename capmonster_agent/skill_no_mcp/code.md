# CapMonster skill (no MCP): moving the solve into the user's code

A section of the CapMonster skill without MCP (`SKILL_NO_MCP.md`). Read it in Step 9, when the goal is code in the user's project (or when you run a script for the user). The MCP-based skill solves through `capmonster` MCP tools and drives the browser through `patchright` MCP tools; this skill uses none of them, so the code below is plain SDK, HTTP and browser-script code.

## Step 9 — Move the solve into the user's code (only if asked)

Mirror the flow you just verified in code the user owns: obtain the challenge parameters,
create the task, collect the result, apply the solution, continue. Only the tooling changes.

**Choose the client.**

- **Use the official CapMonster SDK for the project's language.** The type's docs page (Step 5)
  carries a worked example per supported language: take the package name and the request class
  from it, and check them against the SDK's own README (repositories `capmonster-<language>-captcha-solver`
  under `github.com/CapMonsterCloud`). Don't recall names from memory. The docs list the packages as
  Python `capmonstercloudclient` (PyPI), Node.js `@zennolab_com/capmonstercloud-client` (npm), C#
  `Zennolab.CapMonsterCloud.Client` (NuGet), Go `github.com/CapMonsterCloud/capmonster-go-captcha-solver/v2`,
  PHP `capmonstercloud/capmonster-client` (Packagist) and Rust `capmonstercloud-client` (crates.io).
  The SDK already holds what you would otherwise copy by hand: a request class per task type
  (the parameter list), the polling schedule and total timeout tuned per task type, and its
  own errors. Build the request from the SDK's class and let the SDK poll; don't re-create
  parameter dicts or polling next to it.
- **Fall back to the REST API** ([createTask](https://docs.capmonster.cloud/docs/api/methods/create-task.txt),
  [getTaskResult](https://docs.capmonster.cloud/docs/api/methods/get-task-result.txt)) when the
  project's language has no SDK, or the SDK has no request class for the task type you need
  (an SDK can lag the API), or the SDK does not fit the project's stack: its async or HTTP client
  conflicts with the one the project uses (say, the project is built on `asyncio` with its own HTTP
  layer or on synchronous code), a new dependency is not allowed (the Python SDK pins exact versions of
  its dependencies, such as `aiohttp` and `pydantic`, which can collide with the project's), or it cannot
  apply a proxy or TLS setting the project requires (the Python SDK's `ProxyInfo` needs a login and a
  password). Tell the user which reason applies. Either way, check the task type and every field name against
  the per-type docs page (and cross-check with the OpenAPI spec,
  `components.schemas.Task.discriminator.mapping` in `https://api.capmonster.cloud/openapi.json`):
  an SDK's parameter names can differ from the API's.

### Templates

Each template runs as it is once the page-specific values are replaced. The examples use
`TurnstileTask`; for another type take the request class or the task fields from its docs
page (Step 5). Replace the placeholder `websiteURL` and `websiteKey` with values extracted
from the live page. A real solve is paid, so ask the user before the first one.

Python with the official SDK (`pip install capmonstercloudclient`): the key comes from the
environment, the request is built from the SDK's class, the SDK creates the task and polls on its
own per-type schedule. The SDK has no retry, so the wrapper retries `ERROR_CAPTCHA_UNSOLVABLE` once with
the identical request. The SDK reports API errors as `GetTaskError` (task creation) and `GetResultError`
(polling), with the message `[ERROR_CODE] description.`; a missing solution within the SDK's own limit is
`TimeoutError`. A rejected key is answered by the API with HTTP 403, which the SDK raises as `HTTPException`
carrying only the status, so run the `getBalance` check from the core to read the API's own error.

```python
import asyncio
import os
import re
import sys
import time
import urllib.request
from http.client import HTTPException

import aiohttp
from capmonstercloudclient import CapMonsterClient, ClientOptions
from capmonstercloudclient.exceptions import GetResultError, GetTaskError
from capmonstercloudclient.requests import TurnstileRequest

T0 = time.monotonic()


def log(message):
    print(f"[{time.monotonic() - T0:6.1f}s] {message}", flush=True)


def actual_user_agent():
    with urllib.request.urlopen("https://capmonster.cloud/api/useragent/actual", timeout=20) as r:
        return r.read().decode().strip()


def api_error_code(exc):
    """The SDK puts the API error code first in the message: '[ERROR_CODE] description.'"""
    m = re.match(r"\[(\w+)\]", str(exc))
    return m.group(1) if m else None


async def heartbeat(every=5):
    while True:
        await asyncio.sleep(every)
        log("still waiting for the solution ...")


async def solve(request, attempts=2):
    # client_timeout (seconds) is the HTTP timeout of one request; the polling schedule stays the SDK's
    client = CapMonsterClient(options=ClientOptions(api_key=os.environ["CAPMONSTER_API_KEY"]))
    for attempt in range(1, attempts + 1):
        log(f"attempt {attempt}/{attempts}: creating the task, the SDK then polls on its own schedule")
        beat = asyncio.ensure_future(heartbeat())
        try:
            solution = await client.solve_captcha(request)
        except (GetTaskError, GetResultError) as exc:
            if api_error_code(exc) == "ERROR_CAPTCHA_UNSOLVABLE" and attempt < attempts:
                log("ERROR_CAPTCHA_UNSOLVABLE: retrying once with identical parameters")
                continue
            raise  # bad key, no balance, invalid parameters ...: a retry cannot fix them
        finally:
            beat.cancel()
        log("solved")
        return solution


async def main():
    if "CAPMONSTER_API_KEY" not in os.environ:
        sys.exit("Set CAPMONSTER_API_KEY in the environment (never in the code).")
    request = TurnstileRequest(
        websiteURL="https://example.com/login",   # replace with the page URL
        websiteKey="0x4AAAAAAAxxxxxxxxxxxxxx",    # replace with the value taken from the live page
        userAgent=actual_user_agent(),            # only for types whose docs page lists userAgent
    )
    try:
        solution = await solve(request)
    except (GetTaskError, GetResultError) as exc:
        sys.exit(f"CapMonster error, not retrying: {exc}")
    except (TimeoutError, asyncio.TimeoutError) as exc:
        sys.exit(f"No solution in time: {exc}")
    except (HTTPException, aiohttp.ClientError) as exc:
        # the API answers a rejected key with HTTP 403; the SDK raises it as HTTPException without the API error code
        sys.exit(f"HTTP problem, not retrying: {str(exc).rstrip('.')}. Run the getBalance curl check to see the API's own error.")
    print(solution)


if __name__ == "__main__":
    asyncio.run(main())
```

Python REST fallback with `requests` (`pip install requests`). The wrapper has one hard deadline over all
attempts and a cap of 120 polls per attempt (the limit of the getTaskResult page). It retries
`ERROR_CAPTCHA_UNSOLVABLE` once with the identical task and raises every other API error. The API
can send an error with a non-200 status and a JSON body (HTTP 403 for a wrong key), so the body is read before the
status is judged. Set `Schedule` for your type from its docs page and the SDK source: the page gives the
total timeout ("Recommended timeout"), the SDK's `GetResultTimeouts.py` gives the first delay and the interval. The numbers below are the
Python SDK's for Turnstile. The error list on the docs site asks for at least 2 seconds between `getTaskResult`
calls and answers faster polling with `ERROR_TOO_MUCH_REQUESTS`; if you get it, raise the interval.

```python
import os
import sys
import time
from dataclasses import dataclass

import requests

API_URL = "https://api.capmonster.cloud"
MAX_POLLS = 120  # getTaskResult docs page: limit of 120 requests per task
T0 = time.monotonic()


def log(message):
    print(f"[{time.monotonic() - T0:6.1f}s] {message}", flush=True)


@dataclass
class Schedule:
    """Take these three numbers for the task type from its docs page ("Recommended timeout") or the SDK source."""
    first_delay: float  # seconds before the first getTaskResult
    interval: float     # seconds between polls
    timeout: float      # total seconds for one task


TURNSTILE = Schedule(first_delay=1, interval=1, timeout=80)  # Python SDK GetResultTimeouts: Turnstile


def actual_user_agent():
    return requests.get("https://capmonster.cloud/api/useragent/actual", timeout=20).text.strip()


class CapMonsterError(Exception):
    def __init__(self, code, description):
        super().__init__(f"[{code}] {description}")
        self.code = code


def post(path, payload, http_timeout=20):
    """POST JSON. The API can answer an error with a non-200 status and a JSON body (HTTP 403 for a wrong key)."""
    resp = requests.post(f"{API_URL}/{path}", json=payload, timeout=http_timeout)
    try:
        body = resp.json()
    except ValueError:
        body = None
    if isinstance(body, dict) and body.get("errorId"):
        raise CapMonsterError(body.get("errorCode"), body.get("errorDescription"))
    if resp.status_code == 500 and path == "getTaskResult":
        return {"status": "processing"}  # the Python SDK also treats a 500 on a poll as "still processing"
    resp.raise_for_status()
    if not isinstance(body, dict):
        raise ValueError(f"{path}: the answer is not a JSON object")
    return body


def wait_result(api_key, task_id, schedule, deadline):
    time.sleep(schedule.first_delay)
    for poll in range(1, MAX_POLLS + 1):
        if time.monotonic() >= deadline:
            raise TimeoutError(f"no solution for task {task_id} before the deadline")
        log(f"task {task_id}: poll {poll}")
        body = post("getTaskResult", {"clientKey": api_key, "taskId": task_id})
        if body.get("status") == "ready":
            return body["solution"]
        time.sleep(min(schedule.interval, max(0, deadline - time.monotonic())))
    raise TimeoutError(f"task {task_id}: {MAX_POLLS} polls used, stopping")


def solve(task, schedule, attempts=2):
    api_key = os.environ["CAPMONSTER_API_KEY"]
    deadline = time.monotonic() + schedule.timeout * attempts  # hard limit over all attempts
    for attempt in range(1, attempts + 1):
        try:
            log(f"attempt {attempt}/{attempts}: createTask {task['type']}")
            task_id = post("createTask", {"clientKey": api_key, "task": task})["taskId"]
            return wait_result(api_key, task_id, schedule, deadline)
        except CapMonsterError as exc:
            if exc.code == "ERROR_CAPTCHA_UNSOLVABLE" and attempt < attempts:
                log("ERROR_CAPTCHA_UNSOLVABLE: retrying once with identical parameters")
                continue
            raise  # bad key, no balance, invalid parameters ...: a retry cannot fix them


if __name__ == "__main__":
    if "CAPMONSTER_API_KEY" not in os.environ:
        sys.exit("Set CAPMONSTER_API_KEY in the environment (never in the code).")
    task = {
        "type": "TurnstileTask",
        "websiteURL": "https://example.com/login",  # replace with the page URL
        "websiteKey": "0x4AAAAAAAxxxxxxxxxxxxxx",   # replace with the value taken from the live page
        "userAgent": actual_user_agent(),           # only for types whose docs page lists userAgent
    }
    try:
        print(solve(task, TURNSTILE))
    except CapMonsterError as exc:
        sys.exit(f"CapMonster error, not retrying: {exc}")
    except (TimeoutError, ValueError, requests.RequestException) as exc:
        sys.exit(f"Stopped: {exc}")
```

Node.js with the official SDK (`npm install @zennolab_com/capmonstercloud-client`). Unlike the Python
SDK, `Solve` does not throw for API errors: it returns a result with `error` (a value of `ErrorType`, the code
without the `ERROR_` prefix, or `Timeout`) or `solution`. An HTTP failure, such as the 403 for a rejected key, is
thrown with the status code only.

```js
const {
  CapMonsterCloudClientFactory,
  ClientOptions,
  ErrorType,
  TurnstileRequest,
} = require("@zennolab_com/capmonstercloud-client");

const T0 = Date.now();
const log = (message) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s] ${message}`);

async function actualUserAgent() {
  const res = await fetch("https://capmonster.cloud/api/useragent/actual");
  return (await res.text()).trim();
}

async function solve(request, attempts = 2) {
  // the SDK polls on its own per-type schedule and returns { error } instead of throwing for API errors
  const client = CapMonsterCloudClientFactory.Create(
    new ClientOptions({ clientKey: process.env.CAPMONSTER_API_KEY })
  );
  for (let attempt = 1; attempt <= attempts; attempt++) {
    log(`attempt ${attempt}/${attempts}: creating the task, the SDK then polls on its own schedule`);
    const result = await client.Solve(request);
    if (!result.error) {
      log("solved");
      return result.solution;
    }
    if (result.error === ErrorType.CAPTCHA_UNSOLVABLE && attempt < attempts) {
      log("CAPTCHA_UNSOLVABLE: retrying once with identical parameters");
      continue;
    }
    // bad key, no balance, invalid parameters, Timeout ...: a retry cannot fix them
    throw new Error(`CapMonster error, not retrying: ${result.error}`);
  }
}

async function main() {
  if (!process.env.CAPMONSTER_API_KEY) {
    throw new Error("Set CAPMONSTER_API_KEY in the environment (never in the code).");
  }
  const request = new TurnstileRequest({
    websiteURL: "https://example.com/login", // replace with the page URL
    websiteKey: "0x4AAAAAAAxxxxxxxxxxxxxx", // replace with the value taken from the live page
    userAgent: await actualUserAgent(), // only for types whose docs page lists userAgent
  });
  console.log(await solve(request));
}

main().catch((err) => {
  console.error(err.message); // an HTTP problem (HTTP 403 for a wrong key) is thrown with the status code only
  process.exit(1);
});
```

**Requirements for the code you write.**

- **API key:** read it from the `CAPMONSTER_API_KEY` environment variable and pass it to the
  client. Never hardcode it, never write a real key into a file the project commits, and
  never put it into frontend or browser code: CapMonster calls run on the user's backend.
- **Timeouts:** with an SDK, keep its per-type polling schedule and set only the HTTP
  request timeout it exposes. With raw REST, take the first-request delay, polling interval
  and total timeout for the task type from the same schedule the SDKs use: the "Recommended timeout"
  line on the per-type docs page (the total timeout), or the SDK source for all three, e.g. the Python SDK's
  [`GetResultTimeouts.py`](https://github.com/CapMonsterCloud/capmonster-python-captcha-solver/blob/main/capmonstercloud_client/GetResultTimeouts.py).
  The [getTaskResult page](https://docs.capmonster.cloud/docs/api/methods/get-task-result.txt) limits
  polling to 120 requests per task; exceeding it can lock the account temporarily. A result is kept only
  for a limited time: an expired one comes back as `ERROR_NO_SUCH_CAPCHA_ID`, and polling the same
  `taskId` again will not help. Put polling in one wrapper function with a hard overall deadline, and
  never poll in an unbounded loop.
- **One User-Agent for the whole flow.** A captcha binds to a User-Agent in one of two places.
  Some need the right UA already when the challenge is *initiated* (page load, widget init), so
  you pass your UA to CapMonster in the task. Others do not care at initiation but check it when
  you *submit*, and then the solution returns the UA to submit with. In practice both are the same
  value: get the current one with GET `https://capmonster.cloud/api/useragent/actual` (plain text),
  set it once on the HTTP session or browser before the first request (HTTP libraries send their own
  UA, e.g. `python-requests/…`, unless you set one, for example `session.headers["User-Agent"] = ua`),
  so the page load and the submit carry it, and also pass it as `userAgent` in the task when the type's
  docs page lists that field. If the solution carries a `userAgent` (or `headers["User-Agent"]`), send
  every follow-up request that uses the token with exactly that value (normally what you passed). If
  the user supplies their own UA (their browser or session), use theirs throughout instead. A token
  paired with a different UA is often rejected even though CapMonster solved it. Never invent a UA:
  take it from the endpoint, the user or the solution.
- **Per-run values:** the code must obtain one-time parameters (tokens, nonces, challenge
  values) from the page on every run. Never copy values from the interactive session into
  the code.
- **Errors:** tell apart errors a retry cannot fix (bad key, no balance, invalid
  parameters) from transient ones ([error list](https://docs.capmonster.cloud/docs/api/api-errors.txt));
  retry a transient failure with a bounded number of attempts (Step 7: `ERROR_CAPTCHA_UNSOLVABLE`
  is retried once with identical parameters). The templates above do exactly this and raise
  everything else to the caller.
- **Browser only when the project needs one.** A backend that already has the parameters
  needs no `patchright`, only the CapMonster client. If the project does drive a browser,
  see below.

**If the code drives a browser:**

- Load the page with `patchright` (same stealth engine), do any gating interaction, run
  the Step 6 extraction, call CapMonster (SDK or REST, per above) to create and collect the
  task, then run the Step 8 injection and continue.
- Use `page.goto(url, timeout=60000)` and a short `page.wait_for_timeout(2000)` after
  it, since some pages keep the network busy.
- The script uses its own `patchright` or `playwright` plus the CapMonster client. Mind the
  JavaScript world: **vanilla `playwright`'s `page.evaluate` already runs in the main world**, so a
  page-registered callback is callable directly; with the `patchright` engine, `page.evaluate`
  runs in an isolated world by default, where page globals are invisible. Pass its main-world flag
  for the callback injection: `page.evaluate(fn, arg, isolated_context=False)` in Python
  (`isolatedContext: false` in Node.js).

### Run scripts in the FOREGROUND with visible progress: never a silent long run

When you execute a script or test *for the user* (as opposed to shipping code they'll
run themselves), the user is watching a terminal and must be able to tell "it's working"
from "it hung." A single long-running command that prints nothing for minutes is **not
OK**: the user can't distinguish progress from a freeze, and can't tell how much longer.

- **Run in the foreground, streaming output**, not detached or in the background where the user
  waits blind. The user should see each step as it happens.
- **Emit progress the whole way**: print before each network wait, print which
  proxy/attempt you're on and how many remain (`Proxy 3/10 …`), print the taskId and
  each poll. Every line is a "still alive" signal. Use `print(..., flush=True)`: output of
  a script that is piped or captured is buffered otherwise, and the lines arrive all at once at
  the end. The templates above print this way, and `python -u` does the same for a whole script.
- **Bound the wall-clock and say so up front.** Wrap runs in a timeout so nothing can
  hang the session, and *tell the user the expected duration before you start*
  ("testing 10 proxies, ~30s each, up to ~5 min — you'll see a line per proxy").
- **Don't silently iterate a long list.** Curl-test first (see Step 1's proxy-testing
  rule and the `proxies` section), shortlist, tell the user the plan, then run the short list
  with per-item output.
- If something genuinely must run long, **narrate before launching** what will happen and
  what the user will see: never leave them staring at a stalled prompt.

The shortest form is the shell's own limit and an unbuffered interpreter:

```bash
timeout 300 python -u solve.py
```

`timeout` stops only the process it started; a process that script launched (a browser, for
example) can outlive it. For such a script use this wrapper: it shows every output line with the
elapsed time and, at the limit, kills the script together with the processes it started. It uses POSIX
process groups, so it is for Linux and macOS.

```python
import os
import signal
import subprocess
import sys
import threading
import time


def run_visible(cmd, timeout):
    """Run a command in the foreground: show every output line with elapsed seconds, kill it at the timeout."""
    print(f"Running {' '.join(cmd)} (hard limit {timeout}s)", flush=True)
    t0 = time.monotonic()
    env = {**os.environ, "PYTHONUNBUFFERED": "1"}  # a piped Python child would otherwise hold its output back
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                            env=env, start_new_session=True)  # own process group: browsers die with the script
    timed_out = threading.Event()

    def kill():
        timed_out.set()
        os.killpg(proc.pid, signal.SIGKILL)

    timer = threading.Timer(timeout, kill)
    timer.start()
    for line in proc.stdout:
        print(f"[{time.monotonic() - t0:6.1f}s] {line.rstrip()}", flush=True)
    proc.wait()
    timer.cancel()
    if timed_out.is_set():
        print(f"Stopped after {timeout}s: the script did not finish in time", flush=True)
        return 124
    print(f"Finished with exit code {proc.returncode} after {time.monotonic() - t0:.1f}s", flush=True)
    return proc.returncode


if __name__ == "__main__":
    sys.exit(run_visible(sys.argv[2:], float(sys.argv[1])))  # usage: python run_visible.py 300 python solve.py
```
