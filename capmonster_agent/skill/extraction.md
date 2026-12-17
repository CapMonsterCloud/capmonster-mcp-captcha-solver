# CapMonster skill: extraction script and large payloads

A section of the CapMonster skill (`SKILL.md`). Read it in Step 6, before you write any extraction code.

## Step 6 — Write the extraction script and RUN it via patchright

Write a JS `detect()`-style function that pulls exactly the parameters Step 5's docs
say this task needs (sitekey/pkey/captchaId/action/cookies/URL — whatever the field
list requires), then **execute it on the live page with `browser_evaluate`** and read
back what it returns. Do not just write it — run it and verify:

- every required field from `get_task_parameters` is present and non-empty;
- each value matches the shape the docs describe (a sitekey looks like a sitekey, a
  captchaId like a captchaId, etc.).

`browser_evaluate` runs arbitrary JS on the live page — it sees the rendered DOM,
JS-injected nodes, hidden input values, and JS globals, so it's how you both extract
and confirm. Example one-pass probe (adapt selectors/regex to the vendor):

```js
() => {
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
}
```

`browser_network_requests` gives URL + status only. If you need a response body, refetch
from the page's own context: `async () => (await fetch('<challenge URL>')).text()`. To read
a cross-origin iframe challenge, target that frame or read its `src` + XHRs.

**This in-page refetch is a NEW request, not a replay — it can silently return a different
state than the one you observed.** This isn't about the resource being "static" or "dynamic"
as a fixed property; it's about the gap in time between when you saw a state (e.g. a 403) and
when you issue the fetch. Anything can change in that gap: a challenge that self-clears in the
background, a session/cookie that expires or advances, a poll-driven redirect, a widget that
re-renders. The page (or the server behind it) keeps moving on its own clock, independent of
you, between tool calls — even ones that look purely observational. A `fetch()` issued after
the fact — even from `browser_evaluate`/`browser_save_blob` in the same page context — hits
the server fresh and gets back **whatever is true now**, which can be silently different from
what you meant to capture: no error, no warning, just the wrong body. Never assume "I saw X a
moment ago, so a fetch now will still return X" — verify what you actually got (see the
mandatory check below) instead of trusting the timing.

**Cloudflare's live managed challenge ("Just a moment...", `cType: 'managed'`) is the
concrete case this bit — do not in-page-refetch it for `cf_clearance` capture.** Once the
browser has landed on the 403, Cloudflare's own JS keeps orchestrating the challenge in the
background, and on a trusted-enough IP it can pass on its own within seconds. Sending a
stale, already-cleared 200 page as `htmlPageBase64` produces `ERROR_CAPTCHA_UNSOLVABLE`
(there's no `cData`/`chlPageData`/challenge script left in it to solve), which reads as a
solver problem but is actually a stale-capture problem — confirmed live: a `browser_save_blob`
fetch issued a few tool-calls after the 403 silently returned the already-cleared 200 page
twice in a row. The fix: **capture with a one-shot request outside the browser entirely** —
`curl`/`requests`/`fetch` in a throwaway process, through the *same proxy* you'll pass to
`create_task`, with no JS execution and no session to race against. Nothing else can "finish
solving" a request that isn't attached to a live browser tab, so whatever status/body comes
back is final and matches the JSON `createTask` will receive. This is also what the vendor's
own worked examples in Step 5 do (`fetch(URL)`/`requests.get(URL)`, no Playwright) — treat it
as the default for `cf_clearance` capture, not a fallback. Patchright's tools don't expose the
navigation response's own body directly (only `status`/`url`/`title`), so there is no
equivalent atomic capture from the live browser session — don't try to improvise one.

**Mandatory check before `create_task`, for any capture of a page that can transition on
its own:** decode the captured HTML (or check the captured status/title) and confirm it's
actually the state you meant to capture — for `cf_clearance`, `status == 403`, title
`"Just a moment..."`, and the body contains `cType`/`cRay`/`chlPageData`-style markers —
**before** writing it into the task file. If any of that is missing (title is the real page,
status is 200), the capture is stale: discard it and capture again. Do not send a
capture you haven't checked.

All params must come from the **same** page state — challenge IDs are typically
single-use and session-bound, so re-run the extraction after any navigation/reload and
never mix a value read before an interaction with one read after.

When a task needs a page-HTML snapshot (`htmlPageBase64` etc.): capture it the way the
Step-5 example does (often a raw HTTP fetch, not browser `page.content()` — a rendered
page may have spent its single-use challenge token). base64 the **decompressed HTML
text** (`resp.text.encode("utf-8")`), not raw/compressed `resp.content`, and don't
request encodings you can't decode (drop `br` unless brotli is installed). Keep the
`userAgent` in the task, the fetch's client-hint headers, and the browser all on one
fingerprint — solutions are bound to it.

**For Cloudflare `cf_clearance` specifically, this "raw response body, not a re-serialized
DOM" rule is not optional.** Capture `htmlPageBase64` from the network response body
(`response.body()`/`response.text()` off the navigation response), never from
`document.documentElement.outerHTML` or any other post-render DOM read — `outerHTML`
reflects the *parsed-and-possibly-mutated* DOM (attributes normalized, tags reflowed),
not the exact bytes Cloudflare's challenge issued, and the single-use tokens CapMonster
needs from the HTML (`cData`/`chlPageData`-equivalents, CSP nonces) are set by the page's
own inline bootstrap script — so don't block `<script>` requests before capturing either,
even to stop the page from self-refreshing away from the fresh 403; that prevents the same
bootstrap from running and can strip the very tokens the capture is meant to preserve. If
a `cf_clearance` task keeps coming back unsolvable, check whether the HTML was captured
via a DOM read instead of the raw response body before concluding the target itself is
unsolvable.

**Never round-trip a large payload through your own context and back into an MCP tool
call — this is not just an `htmlPageBase64`/`cf_clearance` thing.** The same failure
hits **`ComplexImageTask`** whenever the challenge has multiple images (grids like
`bls_3x3`, multi-frame puzzles, …): each image is its own base64 blob, and the *combined*
`task` payload can get large even though every individual field looks small on its own.
**Rule of thumb: if the `task` object you're about to pass to `create_task` holds one or
more base64/opaque blobs — whether it's one big field or several smaller ones added
together — don't type/paste it by hand — generate and send it from a script.**
Concretely: a full HTML page base64'd (`cf_clearance` and similar modes) can be hundreds
of KB to several MB; a `ComplexImageTask` with several images can add up well before any
single field looks alarming.

**Where the corruption actually happens (confirmed by live reproduction — not a theory):**
it is not the MCP transport and not `create_task`'s own code that drops or truncates
data — both faithfully pass through whatever JSON they receive. The failure point is
**you** typing/reproducing a 5-50 KB base64 literal by hand inside a tool-call argument,
copied from something you read a few turns ago in your own context. Over that length, a
dropped character, a duplicated chunk, or — most commonly — an unclosed quote partway
through one of several concatenated base64 strings, silently merges what should be N
separate array elements into one garbled element. This is exactly why the observed
symptom for a 9-image `bls_3x3` task was CapMonster reporting **"Image count: 1, but the
task supports: 9"** — a perfectly valid JSON array, just one element instead of nine,
because a quote never closed and swallowed the rest. Small, easily-typed values (short
IDs, a handful of characters) never trigger this; only genuinely long opaque blobs do.
Confirmed independently: the exact same 9-image payload, generated and sent by a script
in one process, was accepted and solved on the first try — see `DEV_RESPONSE.md` in the
repo root for the full repro.

Reading the blob(s) via `browser_evaluate`/`browser_get_visible_html` (or collecting
several images) and then re-typing or re-pasting them into `create_task`'s arguments
burns huge amounts of context, is slow, and risks this **silent corruption** — a
cut-off/garbled payload is not rejected with a clear "too big" error; CapMonster just
reports whatever generic error matches the broken data it received (e.g.
`ERROR_ZERO_CAPTCHA_FILESIZE`, `InputValidationError`, "Image count: N instead of M"),
which reads as a solver/task-config problem and sends you chasing the wrong root cause.
The moment a task needs one or more of these opaque blobs, stop working turn-by-turn
through tool calls with the blob typed inline, and use one of these instead:

1. **`browser_save_blob` + `create_task(task_file=...)`** (preferred when the patchright
   MCP exposes `browser_save_blob`, **except** for `cf_clearance`/managed-challenge HTML —
   see the "unsafe for a live Cloudflare managed challenge" warning above; use a one-shot
   out-of-browser request for that specific case instead, still saved to a file the same
   way) — the file-to-file path, no script needed:
   - Build the full task object *inside the page* (or with a couple of `browser_evaluate`
     calls) as a single JS object holding `type`, `imagesBase64: [...]` (or
     `htmlPageBase64`, etc.), and `metadata` — everything `create_task` needs.
   - `browser_save_blob({expression: "JSON.stringify({...task object...})", path: "<scratch
     path>/task.json"})` writes it straight to disk. The blob's bytes never appear in this
     tool's response and never pass through your own context.
   - `create_task(task_file="<scratch path>/task.json")` — the capmonster MCP reads the
     JSON off disk itself and posts it verbatim. You never see or retype the blob.
   - Then `get_task_result_wait(task_id=...)` as normal.
2. **A standalone script** (Node/Playwright or plain HTTP client) — when `browser_save_blob`
   isn't available, or the flow needs more control (a raw HTTP fetch of an HTML page rather
   than a browser render, custom headers, a proxy): in one process, fetch/capture the
   blob(s), base64 them, POST directly to the CapMonster REST API (`/createTask`, then poll
   `/getTaskResult`), and print just the final solution/status. Run it per Step 9's guidance
   on foreground execution with visible progress.

Either way, the blob's bytes are generated on one side (the page, or the script's own fetch)
and consumed on the other (a file `create_task` reads, or a direct API POST) — they never
pass through a tool-call argument you had to type or copy by hand. The same applies to any
other single-shot large field a vendor's docs call for (e.g. a full challenge JSON dump).
