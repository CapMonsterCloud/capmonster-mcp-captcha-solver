# CapMonster skill (no MCP): extraction script and large payloads

A section of the CapMonster skill without MCP (`SKILL_NO_MCP.md`). Read it in Step 6, before you write any extraction code.

## Step 6 — Write the extraction script and RUN it in the browser script

Write a JS `detect()`-style function that pulls exactly the parameters Step 5's docs say this task needs (sitekey/pkey/captchaId/action/cookies/URL, whatever the field list requires). Then **execute it on the live page with `page.evaluate`** in your patchright script and read back what it returns. Do not just write it: run it and verify:

- every required field from the Step 5 docs page (cross-checked against the OpenAPI spec) is present and non-empty;
- each value matches the shape the docs describe (a sitekey looks like a sitekey, a captchaId like a captchaId, and so on).

`page.evaluate` runs arbitrary JS on the live page. It sees the rendered DOM, JS-injected nodes, hidden input values and JS globals, so it is how you both extract and confirm.

**Main world versus isolated world.** Page globals (`window.grecaptcha`, `v_appId`, and so on) and page-registered callbacks live in the page's main world. In vanilla `playwright`, `page.evaluate` already runs there. In `patchright` it runs by default in an isolated world that shares the DOM but not the page's `window`: reading a page global returns `undefined` and calling a page callback fails with "is not a function". Pass `isolated_context=False` to run in the main world. Checked on the reCAPTCHA demo page: `typeof window.grecaptcha` is `"undefined"` with the default and `"object"` with `isolated_context=False`. Use the main world for globals and callbacks (Step 8). Keep the default for plain DOM reads.

### Template: launch, open the page, run `detect()`, log the network

Save it as a file and run it with Python. It launches a persistent context (the user-data directory keeps cookies between runs; every run starts a fresh browser otherwise), opens the page, runs the probe, prints the result as JSON, and writes the network log to `network.json`. Adapt the selectors and regexes of the probe to the vendor.

```python
import json
import os
from patchright.sync_api import sync_playwright

URL = "https://www.google.com/recaptcha/api2/demo"
PROXY = None        # or {"server": "http://host:port", "username": "user", "password": "pass"}
USER_AGENT = None   # or the current value from https://capmonster.cloud/api/useragent/actual
PROFILE_DIR = os.environ.get("PROFILE_DIR", "./profile")  # persistent profile: cookies survive between runs
WATCH = "recaptcha"                                       # substring of the challenge URLs to print
HEADLESS = os.environ.get("HEADLESS") == "1"              # headed unless HEADLESS=1 (for a machine without a display)

DETECT_JS = r"""() => {
  const html = document.documentElement.outerHTML;
  const attr = (sel, name) => document.querySelector(sel)?.getAttribute(name) || null;
  return {
    recaptchaSitekey: attr('.g-recaptcha, [data-sitekey]', 'data-sitekey'),
    funcaptchaPkey:   attr('[data-pkey]', 'data-pkey'),
    turnstile:        /class="cf-turnstile"/.test(html),
    inlineSitekey:    (html.match(/sitekey["']?\s*[:=]\s*["']([\w-]+)/i) || [])[1] || null,
    globals: {
      grecaptcha: typeof window.grecaptcha,
      turnstile:  typeof window.turnstile,
      geetest4:   typeof window.initGeetest4,
    },
    gRecaptchaResponse: document.querySelector('#g-recaptcha-response')?.value || null,
  };
}"""

net = []  # network log: requests and responses with status

with sync_playwright() as p:
    opts = {"headless": HEADLESS}
    if PROXY:
        opts["proxy"] = PROXY
    if USER_AGENT:
        opts["user_agent"] = USER_AGENT
    context = p.chromium.launch_persistent_context(PROFILE_DIR, **opts)
    page = context.pages[0] if context.pages else context.new_page()
    page.on("request", lambda r: net.append({"event": "request", "method": r.method, "type": r.resource_type, "url": r.url}))
    page.on("response", lambda r: net.append({"event": "response", "status": r.status, "url": r.url}))

    page.goto(URL, wait_until="domcontentloaded", timeout=60000)
    page.wait_for_timeout(3000)  # let the widget render

    # isolated_context=False: run in the page's main world, so page globals are visible
    result = page.evaluate(DETECT_JS, isolated_context=False)
    print(json.dumps(result, indent=2))

    # challenge-related requests: many vendors put the parameter you need in the URL
    with open("network.json", "w") as f:
        json.dump(net, f, indent=1)
    for e in net:
        if e["event"] == "response" and WATCH in e["url"]:
            print(e["status"], e["url"][:150])
    context.close()
```

The same without a persistent profile: launch the browser, then create the context with the User-Agent. The proxy goes to the launch call.

```python
from patchright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(headless=False, proxy=None)  # or proxy={"server": ..., "username": ..., "password": ...}
    context = browser.new_context(user_agent="<the one User-Agent for the whole flow>")
    page = context.new_page()
    page.goto("https://yourwebsite.com/")
```

The proxy and the User-Agent are fixed when the browser starts. To change either, start a new browser: cookies and challenge state are lost.

### Network and response bodies

The `page.on("request")` / `page.on("response")` log above gives URL, status and resource type; many vendors put the parameter you need straight in a challenge URL. If you need a response body, read it in the handler with `response.text()` or `response.body()`, or refetch from the page's own context:

```python
text = page.evaluate("async (u) => (await fetch(u)).text()", "https://yourwebsite.com/challenge")
```

To read a cross-origin iframe challenge, work with that frame (`page.frames`, `frame.evaluate`) or read its `src` and its XHRs from the network log.

**This in-page refetch is a NEW request, not a replay: it can silently return a different state than the one you observed.** This is not about the resource being "static" or "dynamic" as a fixed property; it is about the gap in time between when you saw a state (for example a 403) and when you issue the fetch. Anything can change in that gap: a challenge that self-clears in the background, a session or cookie that expires or advances, a poll-driven redirect, a widget that re-renders. The page (or the server behind it) keeps moving on its own clock, independent of you, between script runs and between steps of one script, even ones that look purely observational. A `fetch()` issued after the fact, even from `page.evaluate` in the same page context, hits the server fresh and gets back **whatever is true now**, which can be silently different from what you meant to capture: no error, no warning, just the wrong body. Never assume "I saw X a moment ago, so a fetch now will still return X". Verify what you actually got (see the mandatory check below) instead of trusting the timing.

### Cloudflare managed challenge: capture outside the browser

**Cloudflare's live managed challenge ("Just a moment...", `cType: 'managed'`) is the concrete case this bit. Do not refetch it in the page for `cf_clearance` capture.** Once the browser has landed on the 403, Cloudflare's own JS keeps orchestrating the challenge in the background, and on a trusted-enough IP it can pass on its own within seconds. Sending a stale, already-cleared 200 page as `htmlPageBase64` produces `ERROR_CAPTCHA_UNSOLVABLE` (there is no `cData`/`chlPageData`/challenge script left in it to solve), which reads as a solver problem but is actually a stale-capture problem. This was confirmed live: an in-page fetch issued a few steps after the 403 silently returned the already-cleared 200 page twice in a row. The fix: **capture with a one-shot request outside the browser entirely**: `curl`/`requests`/`fetch` in a throwaway process, through the *same proxy* you will pass in the task, with no JS execution and no session to race against. Nothing else can "finish solving" a request that is not attached to a live browser tab, so whatever status and body come back is final and matches the JSON `createTask` will receive. This is also what the vendor's own worked examples in Step 5 do (`fetch(URL)`/`requests.get(URL)`), so treat it as the default for `cf_clearance` capture, not a fallback.

A script could also read the body of the navigation response that `page.goto()` returns (`response.body()`; checked on a local server: it is the exact 403 body the server sent). That is the only browser-side source that is not a re-fetch, but it is still tied to a live browser that keeps running the challenge. Do not improvise it as the first choice, and never use `page.content()` or `outerHTML` (see below).

**Mandatory check before you send the task, for any capture of a page that can transition on its own:** check the captured status and title (or decode the captured HTML) and confirm it is actually the state you meant to capture. For `cf_clearance` that is `status == 403`, title `"Just a moment..."`, and a body that contains `cType`/`cRay`/`chlPageData`-style markers. Do this **before** you put the HTML into the task. If any of that is missing (the title is the real page, the status is 200), the capture is stale: discard it and capture again. Do not send a capture you have not checked.

All params must come from the **same** page state. Challenge IDs are typically single-use and session-bound, so re-run the extraction after any navigation or reload and never mix a value read before an interaction with one read after.

When a task needs a page-HTML snapshot (`htmlPageBase64` and similar), capture it the way the Step 5 example does (often a raw HTTP fetch, not the browser's `page.content()`: a rendered page may have spent its single-use challenge token). base64 the **decompressed HTML text** (`resp.text.encode("utf-8")`), not the raw/compressed `resp.content`, and do not request encodings you cannot decode (drop `br` unless brotli is installed). Keep the `userAgent` in the task, the fetch's client-hint headers, and the browser all on one fingerprint: solutions are bound to it.

**For Cloudflare `cf_clearance` specifically, this "raw response body, not a re-serialized DOM" rule is not optional.** Capture `htmlPageBase64` from the network response body (`response.body()`/`response.text()` off the navigation response, or the out-of-browser request above), never from `document.documentElement.outerHTML`, `page.content()` or any other post-render DOM read. `outerHTML` reflects the *parsed-and-possibly-mutated* DOM (attributes normalized, tags reflowed), not the exact bytes Cloudflare's challenge issued, and the single-use tokens CapMonster needs from the HTML (`cData`/`chlPageData`-equivalents, CSP nonces) are set by the page's own inline bootstrap script. So do not block `<script>` requests (for example with `page.route`) before capturing either, even to stop the page from self-refreshing away from the fresh 403: that prevents the same bootstrap from running and can strip the very tokens the capture is meant to preserve. If a `cf_clearance` task keeps coming back unsolvable, check whether the HTML was captured via a DOM read instead of the raw response body before concluding the target itself is unsolvable.

### Template: one-shot capture for `cf_clearance`, check, base64, send

This script does the whole chain in one process: capture outside the browser through the same proxy, run the check, base64 the decompressed text, build the task and post it. The page HTML never passes through your context. It posts a real task, which is paid: ask the user before the first run. The key comes from `CAPMONSTER_API_KEY` and is never printed. Fields follow the Cloudflare Challenge docs page (option 2, `cf_clearance`): re-check them there (Step 5). Polling for the result is Step 7.

```python
import base64
import os
import re
import requests

URL = "https://yourwebsite.com/page-with-cf-challenge"
API = "https://api.capmonster.cloud"
# The same proxy goes to this request and into the task (cf_clearance needs your own proxy).
PROXY = {"type": "http", "address": "1.2.3.4", "port": 8080, "login": "user", "password": "pass"}  # or None

MARKERS = ("cType", "cRay", "chlPageData")


def get_user_agent():
    return requests.get("https://capmonster.cloud/api/useragent/actual", timeout=20).text.strip()


def capture(url, user_agent):
    """One-shot request outside the browser: no JS, no session to race against."""
    proxies = None
    if PROXY:
        p = f"{PROXY['type']}://{PROXY['login']}:{PROXY['password']}@{PROXY['address']}:{PROXY['port']}"
        proxies = {"http": p, "https": p}
    headers = {
        "User-Agent": user_agent,
        "Accept-Encoding": "gzip, deflate",  # no "br" unless brotli is installed
        # add the client-hint headers (sec-ch-ua, ...) that the Step 5 example sends
    }
    return requests.get(url, headers=headers, proxies=proxies, timeout=30, allow_redirects=False)  # status and body are what the server sent, final


def check_capture(resp):
    """Return a list of problems; an empty list means this is the 403 'Just a moment...' page."""
    m = re.search(r"<title[^>]*>(.*?)</title>", resp.text, re.I | re.S)
    title = m.group(1).strip() if m else ""
    problems = []
    if resp.status_code != 403:
        problems.append(f"status is {resp.status_code}, expected 403")
    if title != "Just a moment...":
        problems.append(f"title is {title!r}, expected 'Just a moment...'")
    if not any(marker in resp.text for marker in MARKERS):
        problems.append("none of the markers " + "/".join(MARKERS) + " in the body")
    return problems


def post_create_task(task):
    r = requests.post(f"{API}/createTask",
                      json={"clientKey": os.environ["CAPMONSTER_API_KEY"], "task": task}, timeout=30)
    data = r.json()
    if data.get("errorId"):
        raise SystemExit(f"createTask failed: {data.get('errorCode')}: {data.get('errorDescription')}")
    return data["taskId"]


user_agent = get_user_agent()
resp = capture(URL, user_agent)
problems = check_capture(resp)
if problems:
    raise SystemExit("stale capture, discard it and capture again: " + "; ".join(problems))

# base64 of the DECOMPRESSED text (resp.text), not of resp.content
html_b64 = base64.b64encode(resp.text.encode("utf-8")).decode("ascii")

task = {
    "type": "TurnstileTask",
    "websiteURL": URL,
    "websiteKey": "xxxxxx",  # the docs accept any string here for cf_clearance
    "cloudflareTaskType": "cf_clearance",
    "htmlPageBase64": html_b64,
    "userAgent": user_agent,
}
if PROXY:
    task.update(proxyType=PROXY["type"], proxyAddress=PROXY["address"], proxyPort=PROXY["port"],
                proxyLogin=PROXY["login"], proxyPassword=PROXY["password"])

print(f"captured {len(resp.text)} chars of HTML, base64 {len(html_b64)} chars; posting from this script")
task_id = post_create_task(task)   # the body goes out from this process; it is never pasted anywhere
print("taskId:", task_id)     # then poll getTaskResult as in Step 7
```

### Large payloads: build them in code

**Never type or paste a large payload by hand into a command or a script, and never round-trip it through your own context.** This is not just an `htmlPageBase64`/`cf_clearance` thing. The same failure hits **`ComplexImageTask`** whenever the challenge has multiple images (grids like `bls_3x3`, multi-frame puzzles, and so on): each image is its own base64 blob, and the *combined* `task` payload can get large even though every individual field looks small on its own. **Rule of thumb: if the `task` object you are about to send holds one or more base64/opaque blobs, whether it is one big field or several smaller ones added together, do not type or paste it by hand. Generate and send it from a script.** Concretely: a full HTML page base64'd (`cf_clearance` and similar modes) can be hundreds of KB to several MB; a `ComplexImageTask` with several images can add up well before any single field looks alarming.

**Where the corruption actually happens (confirmed by live reproduction, not a theory):** it is not the HTTP transport and not the CapMonster API that drops or truncates data. The failure point is **you** typing or reproducing a 5-50 KB base64 literal by hand, inside a command or a script's source, copied from something you read a few turns ago in your own context. Over that length, a dropped character, a duplicated chunk, or, most commonly, an unclosed quote partway through one of several concatenated base64 strings, silently merges what should be N separate array elements into one garbled element. This is exactly why the observed symptom for a 9-image `bls_3x3` task was CapMonster reporting **"Image count: 1, but the task supports: 9"**: a perfectly valid JSON array, just one element instead of nine, because a quote never closed and swallowed the rest. Small, easily typed values (short IDs, a handful of characters) never trigger this; only genuinely long opaque blobs do. Confirmed independently: the exact same 9-image payload, generated and sent by a script in one process, was accepted and solved on the first try. The repro is in `DEV_RESPONSE.md` in the repo root.

Printing the blob(s) from a script (or `cat`-ing a file) into your own context and then re-typing or re-pasting them into a command or a script burns huge amounts of context, is slow, and risks this **silent corruption**. A cut-off or garbled payload is not rejected with a clear "too big" error: CapMonster just reports whatever generic error matches the broken data it received (for example `ERROR_ZERO_CAPTCHA_FILESIZE`, `InputValidationError`, "Image count: N instead of M"), which reads as a solver or task-config problem and sends you chasing the wrong root cause.

Without MCP there is one way, and it is the same for every blob: **build the whole task object in code, from the response bytes or from files, and post it from the same script.** The bytes are generated on one side (the script's own fetch, a file the script reads, a value the page hands to the script) and consumed on the other (the direct `createTask` POST) in one process. They never pass through a command or a source file you had to type or copy by hand. Print only the final status, the `taskId`, and sizes (never the blob and never the key). Run it per Step 9's guidance on foreground execution with visible progress. The same applies to any other single-shot large field a vendor's docs call for (for example a full challenge JSON dump).

### Template: a task with several images

This one builds a `ComplexImageTask` (`bls_3x3`, nine images) from URLs or local files, encodes every image in the script, and sends the request body from the same process. Field names and the image count come from the module's docs page; adapt them to your type. It posts a real task, so ask the user first.

```python
import base64
import os
import pathlib
import requests

API = "https://api.capmonster.cloud"
IMAGE_SOURCES = [f"https://yourwebsite.com/captcha/{i}.png" for i in range(1, 10)]  # URLs or local file paths
EXPECTED = 9          # the module's image count, from its docs page
TASK_ARGUMENT = "123" # the number to find, read from the page


def load_bytes(src):
    if src.startswith(("http://", "https://")):
        r = requests.get(src, timeout=30)
        r.raise_for_status()
        return r.content
    return pathlib.Path(src).read_bytes()


images_b64 = [base64.b64encode(load_bytes(s)).decode("ascii") for s in IMAGE_SOURCES]
assert len(images_b64) == EXPECTED, f"got {len(images_b64)} images, the module takes {EXPECTED}"

task = {
    "type": "ComplexImageTask",
    "class": "recognition",
    "imagesBase64": images_b64,   # plain base64, no "data:image/png;base64," prefix
    "metadata": {"Task": "bls_3x3", "TaskArgument": TASK_ARGUMENT},
}

r = requests.post(f"{API}/createTask",
                  json={"clientKey": os.environ["CAPMONSTER_API_KEY"], "task": task}, timeout=30)
data = r.json()
print(f"sent {len(images_b64)} images, {sum(map(len, images_b64))} base64 chars; errorId={data.get('errorId')}")
```

If the images are already on the page as `data:` URIs, let the browser script hand them over inside the same process. The `page.evaluate` result goes into a Python variable, not into your context, as long as you do not print it:

```python
srcs = page.evaluate("() => [...document.querySelectorAll('img.captcha')].map(i => i.src)")
images_b64 = [s.split("base64,", 1)[1] for s in srcs]  # drop the data:image/...;base64, prefix
```
