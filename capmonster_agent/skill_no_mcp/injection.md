# CapMonster skill (no MCP): injecting the solution

A section of the CapMonster skill without MCP (`SKILL_NO_MCP.md`). Read it in Step 8, after the task has returned a solution.

## Step 8 — Inject the solution and verify (in the live browser)

Read the injection example in the vendor's docs (Step 5's page carries it); if there is no example, derive it from the widget. Apply it in the live browser context with `page.evaluate`, `page.mouse` and `locator.click()` from your patchright script, then verify:

| Solution shape | How it is applied | In the script |
|---|---|---|
| Cookie (AWS WAF `aws-waf-token`, DataDome, Imperva) | Seed into the real cookie jar so page JS reading `document.cookie` sees it, then reload | `context.add_cookies([...])` or `page.evaluate` with `document.cookie = ...`, then `page.reload()` |
| Token into a hidden field + submit (reCAPTCHA v2/v3, most `*Task`) | Set `<textarea id="g-recaptcha-response">` (or equivalent), then submit | `page.evaluate` to set the value, then `locator.click()` on the submit button or `page.evaluate` to submit |
| Direct JS callback (Turnstile and widgets with a registered `callback`) | Call e.g. `window.turnstileCallback(token)` directly. **Must run in the page's main world** | `page.evaluate("(t) => window.turnstileCallback(t)", token, isolated_context=False)`. Without `isolated_context=False`, patchright runs it in an isolated world where the callback is `undefined` |
| DOM manipulation + synthetic events (Altcha, custom widgets) | Set hidden inputs and widget state, dispatch a synthetic `change`/`click` | `page.evaluate` to set the values and `dispatchEvent`, or `locator.click()` |
| Click coordinates (`ComplexImageTask`, image grid) | Real mouse clicks on the returned cells | `page.mouse.click(x, y)` on the cells |

**The page must still be open when the solution arrives.** The live page exists only inside the running script, and every script run starts a fresh browser. For tokens, callbacks and clicks, keep extraction (Step 6), the solve (Step 7) and the injection in one script, or run the injection in the same script that holds the page, so the challenge state does not change under you. A cookie solution can also be applied in a later run if the script uses a persistent context (a user-data directory): set the cookie, reload, verify. Pass the token to `page.evaluate` as an argument (the second argument, `token` above) instead of building a JS string around it.

**The main-world rule.** In vanilla `playwright`, `page.evaluate` already runs in the page's main world. In `patchright` it runs by default in an isolated world that shares the DOM but not the page's `window`, so page globals and page-registered callbacks are invisible there. Pass `isolated_context=False` (the keyword name in the Python API of patchright) for callback-style injection and for reading page globals. Keep the default for plain DOM reads and writes.

### Snippets

The snippets below were run against a live page (the reCAPTCHA demo page for the cookie and hidden-field ones, a local page for the rest), with test selectors in place of the placeholders. `token` is the solution value, `context` and `page` are the Playwright objects of your script.

Cookie seeding, then reload. Take `name`, `value` and the cookie's domain from the docs page of the type; the domain is the target site's:

```python
context.add_cookies([{"name": "aws-waf-token", "value": token, "domain": ".yourwebsite.com", "path": "/"}])
page.reload(wait_until="domcontentloaded")
print(page.evaluate("document.cookie"))  # a cookie that is not HttpOnly shows up here
```

The same for a cookie the page itself reads, without the cookie jar API:

```python
page.evaluate("(t) => { document.cookie = 'aws-waf-token=' + t + '; path=/'; }", token)
```

Token into a hidden field, then read it back:

```python
page.evaluate("""(token) => {
  document.querySelector('#g-recaptcha-response').value = token;
}""", token)
assert page.evaluate("document.querySelector('#g-recaptcha-response').value") == token
```

A page callback, called in the main world (the page's own `window.turnstileCallback` is what you call; check the real callback name in the widget's render parameters or `data-callback`):

```python
page.evaluate("(t) => window.turnstileCallback(t)", token, isolated_context=False)
```

Hidden inputs plus synthetic events:

```python
page.evaluate("""(token) => {
  const el = document.querySelector('#h');
  el.value = token;
  el.dispatchEvent(new Event('input',  { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}""", token)
```

Real mouse clicks. Convert the solution's coordinates into page coordinates first (what they are relative to is in the type's docs page), here as offsets `dx, dy` inside an element:

```python
box = page.locator("#grid").bounding_box()
for dx, dy in [(50, 60), (250, 100)]:
    page.mouse.click(box["x"] + dx, box["y"] + dy)
```

A real click on a button, for the submit:

```python
page.locator("#submit").click()
```

**If a form submit from the script through `page.evaluate` (for example `form.submit()` or a JS `element.click()` on the submit button) does not seem to trigger the page's handler**, observed once live on `eznamka.sk`, where the form's own JS listener was apparently waiting for a real browser-originated click event and ignored the synthetic one, it is worth trying a real click on the button (`locator.click()` or `page.mouse.click`) instead of a JS-triggered click. In a local test, `page.mouse.click` produced click events with `isTrusted` true. This is not a hard rule for every site (plenty of forms submit fine either way), just a thing to try if a submit silently does nothing.

**Verify:** for cookie solves, seed the cookie and reload in the same context (this also verifies context/IP-bound tokens, since solver and reload share one context; add a proxy so the CapMonster solver and the browser share an IP if the token is IP-bound). For token/callback solves, re-read the hidden field's value or watch for the success state or navigation the page shows once the callback fires. If the captcha reappears, rule out (1) a wrong token/User-Agent pairing, (2) a solver↔browser IP mismatch, and, for callback solves, (3) that the callback was invoked in the **main world** (`isolated_context=False`; an isolated-world call fails because the callback is not defined there) before concluding the solve failed.
