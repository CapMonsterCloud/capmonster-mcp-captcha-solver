# CapMonster skill: proxies

A section of the CapMonster skill (`SKILL.md`). Read it before the first step that involves a proxy: Step 1 when the user mentions one, and Step 3 / Step 7 when you set one.

## Two kinds of proxy — don't conflate them

A user-supplied proxy can go to two completely different places, and they're not
interchangeable — but for IP-bound challenges (see below) you usually need it in **both**
places at once, not either/or:

- **Solver proxy (CapMonster).** Passed as fields *inside the task object* of
  `create_task` — `proxyType`, `proxyAddress`, `proxyPort`, `proxyLogin`,
  `proxyPassword` (some vendors nest none of this; it's top-level on the task). **This
  needs NO file edit and NO restart.** Authentication is fine here — a `user:pass` proxy
  just goes into `proxyLogin`/`proxyPassword`, no script needed (the auth limitation
  below is *browser*-proxy only).
- **Browser proxy (patchright).** Makes the *page itself* load through the proxy.
  Passed as a **tool-call parameter**: `browser_start(proxy={server, username,
  password, bypass})`. This genuinely authenticates — confirmed by live test against
  two different auth proxies (`user:pass@host:port`, distinct geos), each producing
  the expected, distinct exit IP with no `407`. No `.mcp.json` edit and no restart
  needed for either an authenticated or an unauthenticated browser proxy.

  **Launch-time only:** the proxy (like `userAgent`, `locale`, `channel`, and other
  launch options) is baked into the OS browser process at start — calling
  `browser_start` again on an *already-running* session with a different proxy now
  raises an explicit error rather than silently keeping the old one (confirmed live
  pre-fix: same context, unchanged exit IP, no error). To actually switch proxies:
  `browser_close` first, then `browser_start` with the new `proxy` — a single extra
  tool call, but it **is** a fresh browser context (cookies/DOM/challenge state lost),
  same as any other context reset.

**If either side needs a proxy at all, both sides usually need the SAME one.** A proxy
requirement is a signal that the challenge (or the token/cookie it produces) is IP-bound —
that's *why* DataDome/Imperva/TSPD/Hunt/`cf_clearance` mandate one in the first place. So
the moment you add a solver proxy because the target won't accept a proxyless token, also
route the browser itself through that same proxy (`browser_start(proxy={...})`) — and vice
versa: if the browser is already on a proxy for some other reason (e.g. a region-gated
page), put the identical `proxyType`/`proxyAddress`/`proxyPort`/`proxyLogin`/
`proxyPassword` on the `create_task` object too. One exit IP for both halves of the flow.
Solving "as" an IP that never actually loaded the page (or injecting into a browser on a
different IP than the one CapMonster solved from) is a common, easy-to-miss reason a
token/cookie comes back valid from CapMonster but still gets rejected by the target. The
one exception is a proxy the user hands you purely to *reach* a geo/network-restricted
page that has no IP-bound challenge at all — that's browser-only, nothing for the solver
to match.

### Testing a user-supplied proxy — do it FIRST, and FAST

The moment the user hands you a proxy (or a list), **verify it before you build anything
on it** — a dead, slow, or TLS-intercepting proxy wastes solves and minutes. Spend a few
seconds per proxy with `curl`, not a full browser run. Note `curl -x` tests the **proxy
itself** (reachable, exit IP, latency), not the browser. `curl` handles `user:pass@` auth
directly, so a green curl only confirms the proxy is alive and its exit IP/geo — it does
not by itself prove the browser will authenticate through it, so curl-test first for
speed, then do one real `browser_start(proxy=...)` + `browser_navigate` +
read-the-exit-IP pass to confirm patchright itself authenticates (confirmed reliable
live).

```bash
# reachability + exit IP + latency (neutral endpoint)
curl -s -x "http://user:pass@host:port" https://api.ipify.org --max-time 20 -w " %{time_total}s\n"
# does it cleanly tunnel HTTPS to the TARGET, or MITM the cert / drop the tunnel?
curl -s -o /dev/null -w "target HTTP %{http_code}\n" -x "http://user:pass@host:port" https://<target>/ --max-time 25
```

Read the results before spending a solve:
- **`ERR_CERT_*` / cert-mismatch in a browser but curl "works"** → the proxy is doing
  **TLS interception (MITM)**. Unusable for a real browser session against the target —
  drop it. (curl against `ipify` won't reveal this; the cert check against the *target*
  domain will.)
- **`000` / connection closed / tunnel failed** → dead or flaky exit — drop it.
- **high latency (multi-second)** → likely to trip `ERROR_RECAPTCHA_TIMEOUT` on the
  CapMonster solver ("slow proxy server"). Prefer the fastest working ones.
- **clean `200` on ipify AND a proper response (e.g. `403` CF challenge, not a cert
  error) on the target** → good candidate; use it.

Given a **list**, curl-test them all up front, rank by (works-on-target, low-latency),
and try the good ones first. Tell the user the shortlist before running. Never silently
iterate a big list in a long-running process (see the foreground rule in the `code` section).

**Proxy-mandatory types:** **DataDome, Imperva, TSPD, Hunt, and Cloudflare Challenge in
`cf_clearance` (cookie) mode** require *your own* proxy and fail immediately without one —
ask the user for a proxy in Step 1 if you expect any of them, and route it to **both** the
solver and the browser (see "Two kinds of proxy" above — these are exactly the IP-bound
types that rule applies to). TSPD additionally needs a **static session** (the same exit
IP across every stage of the solve). Everything else defaults to CapMonster's built-in
proxies and needs no proxy unless the site rejects the token or blocks the built-in IPs.
(Confirm per-type in Step 5 — the docs mark the proxy fields `required` for the mandatory
types.)

**If the user's proxy uses IP-based authorization** (whitelisted IP instead of
user:pass), CapMonster's solver IP **`65.21.190.34`** must be added to the proxy's
allow-list, or every proxied task fails. This applies to the solver proxy (the fields on
the `create_task` object), independent of the browser proxy.
