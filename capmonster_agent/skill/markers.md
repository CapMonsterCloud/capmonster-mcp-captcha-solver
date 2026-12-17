# CapMonster skill: vendor markers

A section of the CapMonster skill (`SKILL.md`, and the no-MCP variant `SKILL_NO_MCP.md`). Read it in Step 4, when you match the live page against the supported-task list.

### Aggregate marker table — what to look for on the page

> **This table is a starting index, NOT the source of truth.** It's a snapshot that
> can drift behind the live API — task types get added/renamed, required fields and
> solution shapes change, and CustomTask classes move to top-level types (or vice
> versa). Use it only to recognize the vendor and know *roughly* where to look. Before
> you create a task you MUST confirm the exact type, field list, nesting, and
> solution shape against the live docs in **Step 5** (the type's docs page and the API spec).
> If this table and the live docs disagree, the docs win — trust them and ignore the
> table.

The **Task type** column is the exact CapMonster task type / `CustomTask` class name
(verified against the supported-task list at the time of writing). Entries marked
**CustomTask · `<class>`** are NOT standalone types — the task object is
`{"type":"CustomTask","class":"<class>","metadata":{…}}`.

This table exists to **recognise the vendor and pick the task type** — nothing more. It
deliberately does **not** list required fields or the solution shape: those come from
the per-type docs page in Step 5 (the authority for field names), cross-checked with
the API spec, and a duplicated copy here would only drift out of date. "What to pull" names the raw values to
read off the page so you know what to look for; Step 5 tells you which task fields they
map to and how they nest.

| What you see on the page / in network | Vendor | What to pull | Task type |
|---|---|---|---|
| `class="g-recaptcha" data-sitekey="..."`, `grecaptcha.render(...)`, `/recaptcha/api2/anchor` | reCAPTCHA v2 | `data-sitekey`, any `data-s` value | `RecaptchaV2Task` |
| `enterprise.js`, `grecaptcha.enterprise.render(...)` | reCAPTCHA v2 Enterprise | `websiteKey`, any `s` data | `RecaptchaV2EnterpriseTask` |
| `grecaptcha.execute(..., {action: ...})`, `/recaptcha/api.js?render=<key>` | reCAPTCHA v3 | `websiteKey`, the `action` string | `RecaptchaV3TaskProxyless` |
| `data-pkey`, `/fc/gt2/public_key/…`, Arkose/FunCaptcha script | FunCaptcha (Arkose) | `pk` (→ `websitePublicKey`), `surl` (→ `funcaptchaApiJSSubdomain`), `data[blob]` if used | `FunCaptchaTask` |
| `class="cf-turnstile" data-sitekey="..."` | Turnstile | `data-sitekey` | `TurnstileTask` |
| Cloudflare interstitial / managed challenge (no cf-turnstile div) | Cloudflare Challenge | page URL, UA, `cloudflareTaskType` + `htmlPageBase64`/`pageData` per mode | `TurnstileTask` (`cloudflareTaskType`) |
| `initGeetest(...)`, `gt`+`challenge` in `api.geetest.com/gettype`/`init-params` XHR | GeeTest v3 | `gt`, `challenge` (re-fetch fresh each time) | `GeeTestTask` (`version:3`) |
| `initGeetest4(...)`, `captcha_id` in `gcaptcha4.geetest.com/load` XHR | GeeTest v4 | `captcha_id` (→ `gt`), `risk_type` | `GeeTestTask` (`version:4`) |
| `service.mtcaptcha.com/.../getchallenge.json?sk=MTPublic-…&act=…` | MTCaptcha | `sk` (→ `websiteKey`), `act` (→ `pageAction`) | `MTCaptchaTask` |
| `captcha-delivery.com/captcha`, `var dd={...}` script, `datadome` cookie | DataDome | `captchaUrl` (built from `dd` obj), `datadome` cookie | CustomTask · `DataDome` |
| `405` page + `window.gokuProps`, `*.awswaf.com` `challenge.js`/`captcha.js`/`jsapi.js`, `aws-waf-token` cookie | AWS WAF | `gokuProps.key`/`.context`/`.iv`, `challengeScript`/`captchaScript` URLs, or `apiKey`+`jsapi.js` | `AmazonTask` |
| `get?referer=`/`check?referer=` XHR to `*.dun.163.com`, NECaptcha widget | Yidun (NECaptcha) | `websiteKey` (the `id`), `websiteURL` (the `referer`); Enterprise also `challenge`,`hcg`,`hct`,`yidunGetLib`,`yidunApiServerSubdomain` | `YidunTask` |
| `TCaptcha.js`/`TCaptcha-global.js`, `cap_union_prehandle?aid=…`, Tencent widget | TenDI (Tencent) | `aid` (→ `websiteKey`), captcha JS URL (→ `metadata.captchaUrl`) | CustomTask · `TenDI` |
| `#main-iframe`, `_Incapsula_Resource?…`, `visid_incap_*`/`incap_ses_*` cookies | Imperva (Incapsula) | `incapsulaScriptUrl`, the `incap_`/`visid_incap_` cookies, `reese84` endpoint | CustomTask · `Imperva` |
| `securityId`/`validateId` in Binance `bcaptcha` flow | Binance | `websiteKey`, `validateId` (dynamic) | `BinanceTask` |
| Prosopo widget / `procaptcha` markers | Prosopo | `data-sitekey` (→ `websiteKey`) | `ProsopoTask` |
| Friendly Captcha widget, `widget.module.min.js`/`site.min.js` | Friendly | `data-sitekey`, the api-get-lib JS URL | CustomTask · `friendly` |
| Alibaba/AliCloud slider, `sceneId` in captcha init | Alibaba | `sceneId`, `prefix` (subdomain), api-get-lib | CustomTask · `alibaba` |
| `altcha-widget`, hidden `altcha` input, `challenge`/`salt`/`signature` JSON | Altcha | `challenge`, `iterations` (maxnumber), `salt`, `signature` | CustomTask · `altcha` |
| TSPD challenge page (Thales/`TS…` cookies, JS challenge) | TSPD | the TSPD cookie, whole page HTML | CustomTask · `tspd` |
| Hunt captcha widget, `api.js` from the Hunt vendor | Hunt | the `api.js` URL, `meta.token` (solving mode only) | CustomTask · `HUNT` |
| Basilisk widget / `data-sitekey` | Basilisk | `data-sitekey` (→ `websiteKey`) | CustomTask · `Basilisk` |
| A single image to transcribe (no JS challenge) | image-to-text | the image (URL or base64) | `ImageToTextTask` |
| Rotate/grid/coordinate/audio image puzzle (baidu, shein, bls, oocl, …) | ComplexImage | the challenge images + task class | `ComplexImageTask` |

Note the CapMonster type names that do **not** match the vendor's own name: AWS WAF →
`AmazonTask`, Yidun → `YidunTask`, Tencent → `CustomTask · TenDI`, Incapsula →
`CustomTask · Imperva`.

**CustomTask vs. top-level type:** DataDome, TenDI, Imperva, altcha, tspd, HUNT,
alibaba, friendly, and Basilisk are `{"type":"CustomTask","class":"<class>", …}` (class
names exactly as written above — several are lowercase). MTCaptcha, Yidun, Amazon,
Binance, Prosopo, GeeTest, Turnstile, FunCaptcha, and the reCAPTCHA family are
top-level types. Step 5 confirms the exact shape before you build the task.
