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
