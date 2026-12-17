# CapMonster skill: injecting the solution

A section of the CapMonster skill (`SKILL.md`). Read it in Step 8, after the task has returned a solution.

## Step 8 — Inject the solution and verify (in-session)

Read the injection example in the vendor's docs (Step 5's page carries it); if there's
no example, derive it from the widget. Apply it in the live patchright context with
`browser_evaluate` / `browser_click`, then verify:

| Solution shape | How it's applied | patchright tools |
|---|---|---|
| Cookie (AWS WAF `aws-waf-token`, DataDome, Imperva) | Seed into the real cookie jar so page JS reading `document.cookie` sees it, then reload | `browser_evaluate` (`document.cookie = ...`) or `browser_navigate` with cookie set |
| Token into a hidden field + submit (reCAPTCHA v2/v3, most `*Task`) | Set `<textarea id="g-recaptcha-response">` (or equivalent), then submit | `browser_evaluate` to set + `browser_click`/`browser_evaluate` to submit |
| Direct JS callback (Turnstile and widgets with a registered `callback`) | Call e.g. `window.turnstileCallback(token)` directly — **must run in the page's main world** | `browser_evaluate({expression:"window.turnstileCallback('<token>')", world:"main"})` (without `world:"main"` the callback is `undefined` — see the isolated-world note in "The two servers") |
| DOM manipulation + synthetic events (Altcha, custom widgets) | Set hidden inputs + widget state, dispatch a synthetic `change`/`click` | `browser_evaluate` to set + `dispatchEvent`, or `browser_click` |
| Click coordinates (`ComplexImageTask`, image-grid) | Real mouse clicks on returned cells | `browser_click` on the cells |

### A long token or cookie value: pass it by file, don't retype it

A token can be several KB, and retyping it into the injection code risks a silently changed
character. With `result_file` (Step 7) the full result is in a file and the response shows a
long string only as `<omitted: N chars, sha256:…; full value in result_file>`. Give the same path
as **`args_file`** to `browser_run_code_unsafe` (or `browser_evaluate`); patchright reads the
JSON and the code sees it as the variable `args`, so you write the field and never the value:

- field: `browser_run_code_unsafe({script:"document.getElementById('g-recaptcha-response').value = args.solution.<field>; return args.solution.<field>.length", args_file:"/tmp/cm-<id>.json"})`
- callback: `browser_run_code_unsafe({script:"window.<callback>(args.solution.<field>); return args.solution.<field>.length", args_file:"/tmp/cm-<id>.json", world:"main"})`
- cookie: `document.cookie = "<name>=" + args.solution.<path to the value> + "; path=/"`

`<field>` and the path are the ones from the solution shape you read in Step 5. Return only
the length (compare it with `N` from the response), never the value: the token is one-time and
should not end up in your output or logs. Both servers run on the same machine, so one path
works for both.

If the `browser_run_code_unsafe` / `browser_evaluate` schema has no `args_file` (an older
patchright), call `get_task_result_wait` without `result_file`, copy the value exactly, and after
injecting return its length plus the first and last 8 characters from the page; compare them with
the original and redo the injection on a mismatch.

**If a form submit via `browser_evaluate` (e.g. `form.submit()` or a JS `element.click()`
on the submit button) doesn't seem to trigger the page's handler** — observed once live
on `eznamka.sk`, where the form's own JS listener was apparently waiting for a real
browser-originated click event and ignored the synthetic one — it's worth trying
`browser_click` on the button instead of a JS-triggered click. Not a hard rule for every
site (plenty of forms submit fine either way), just a thing to try if a submit silently
does nothing.

**Verify:** for cookie solves, seed + reload in the same context (this also verifies
context/IP-bound tokens, since solver and reload share one context — add a proxy so the
CapMonster solver and the browser share an IP if the token is IP-bound). For token/
callback solves, re-read the hidden field's value or watch for the success
state/navigation the page shows once the callback fires. If the captcha reappears, rule
out (1) a wrong token/UA pairing, (2) a solver↔browser IP mismatch, and — for callback
solves — (3) that the callback was invoked in **`world:"main"`** (an isolated-world call
silently no-ops because the callback isn't defined there) before concluding the solve
failed.
