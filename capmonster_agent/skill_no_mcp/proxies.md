# CapMonster skill (no MCP): proxies

A section of the CapMonster skill without MCP (`SKILL_NO_MCP.md`). Read it before the first step that involves a proxy: Step 1 when the user mentions one, and Step 3 / Step 7 when you set one.

## Two kinds of proxy: don't conflate them

A user-supplied proxy can go to two completely different places, and they are not
interchangeable. For IP-bound challenges (see below) you usually need it in **both**
places at once, not either/or:

- **Solver proxy (CapMonster).** Fields inside the *task object* of `createTask`:
  `proxyType`, `proxyAddress`, `proxyPort`, `proxyLogin`, `proxyPassword`. They are
  top-level fields of the task, next to `type`. **This needs no file edit and no restart.**
  Authentication is fine here: a `user:pass` proxy just goes into `proxyLogin` /
  `proxyPassword`. `proxyType` is `http`, `https` (try it if `http` does not work; some
  custom proxies need it), `socks4` or `socks5`; `proxyPort` is an integer. The docs do
  not allow transparent proxies (those exposing the client IP) or proxies on the local
  machine. The same fields in the three forms you will write:

  ```json
  {"type": "TurnstileTask", "websiteURL": "https://example.com/login", "websiteKey": "<site key>",
   "proxyType": "http", "proxyAddress": "203.0.113.10", "proxyPort": 8080,
   "proxyLogin": "user", "proxyPassword": "pass"}
  ```

  ```python
  # Python SDK: ProxyInfo (all five fields are required, so it cannot express a proxy without login and password)
  from capmonstercloudclient.requests import ProxyInfo, TurnstileRequest

  proxy = ProxyInfo(proxyType="http", proxyAddress="203.0.113.10", proxyPort=8080,
                    proxyLogin="user", proxyPassword="pass")
  request = TurnstileRequest(websiteURL="https://example.com/login", websiteKey="<site key>", proxy=proxy)
  ```

  ```js
  // Node.js SDK: the same five fields in a `proxy` object
  const request = new TurnstileRequest({
    websiteURL: "https://example.com/login", websiteKey: "<site key>",
    proxy: { proxyType: "http", proxyAddress: "203.0.113.10", proxyPort: 8080,
             proxyLogin: "user", proxyPassword: "pass" },
  });
  ```

- **Browser proxy (patchright).** Makes the *page itself* load through the proxy. It is
  the `proxy` option of the browser launch in your script (`launch`,
  `launch_persistent_context`, or `new_context`), with `server`, `username`, `password`
  and optionally `bypass`. It authenticates. Checked against a proxy that demands
  `user:pass`: the right password loads the page through the proxy, a wrong one fails with
  `net::ERR_HTTP_RESPONSE_CODE_FAILURE` (the proxy's `407`), and a dead proxy port fails with
  `net::ERR_PROXY_CONNECTION_FAILED`.

  ```python
  from patchright.sync_api import sync_playwright

  PROXY = {"server": "http://host:port", "username": "user", "password": "pass"}

  with sync_playwright() as p:
      browser = p.chromium.launch(headless=False, proxy=PROXY)
      context = browser.new_context(user_agent="<current User-Agent>", locale="en-US")
      page = context.new_page()
      page.goto("https://api.ipify.org", timeout=60000)
      print("exit IP seen by the browser:", page.inner_text("body"))
      browser.close()
  ```

  **Fixed at start:** the proxy (like `user_agent`, `locale`, `channel` and the other
  launch and context options) is set when the browser or context is created. A running
  browser does not pick up a change. To switch proxies, close the browser and start a new
  one with the new `proxy`. It **is** a fresh browser, so cookies, DOM and challenge
  state are lost, the same as any other context reset.

**If either side needs a proxy at all, both sides usually need the SAME one.** A proxy
requirement is a signal that the challenge (or the token or cookie it produces) is
IP-bound. That is *why* DataDome, Imperva, TSPD, Hunt and `cf_clearance` mandate one in
the first place. So the moment you add a solver proxy because the target won't accept a
proxyless token, also route the browser itself through that same proxy (the `proxy`
launch option above). And the other way round: if the browser is already on a proxy for
some other reason (for example a region-gated page), put the identical `proxyType` /
`proxyAddress` / `proxyPort` / `proxyLogin` / `proxyPassword` on the task object too. One
exit IP for both halves of the flow. Solving "as" an IP that never loaded the page (or
injecting into a browser on a different IP than the one CapMonster solved from) is a
common, easy-to-miss reason a token or cookie comes back valid from CapMonster but is
still rejected by the target. The one exception is a proxy the user hands you purely to
*reach* a geo- or network-restricted page that has no IP-bound challenge at all: that is
browser-only, there is nothing for the solver to match.

## Testing a user-supplied proxy: do it FIRST, and FAST

The moment the user hands you a proxy (or a list), **verify it before you build anything
on it**. A dead, slow, or TLS-intercepting proxy wastes solves and minutes. Spend a few
seconds per proxy with `curl`, not a full browser run. Note that `curl -x` tests the
**proxy itself** (reachable, exit IP, latency), not the browser. `curl` handles
`user:pass@` auth directly, so a green curl only confirms that the proxy is alive and
shows its exit IP and geo. It does not by itself prove that the browser will
authenticate through it. So curl-test first for speed, then do one real browser pass
(the `proxy` launch option above, open `https://api.ipify.org`, read the exit IP) to
confirm that patchright itself authenticates.

```bash
# reachability + exit IP + latency (neutral endpoint)
curl -sS -x "http://user:pass@host:port" https://api.ipify.org --max-time 20 -w " %{time_total}s\n"
# does it cleanly tunnel HTTPS to the TARGET, or MITM the cert / drop the tunnel?
curl -sS -o /dev/null -w "target HTTP %{http_code}\n" -x "http://user:pass@host:port" https://<target>/ --max-time 25
```

`-sS` keeps curl quiet but still prints the error. With plain `-s` every failure shows
only `000` and you cannot tell the causes below apart. Add `; echo "exit $?"` to see curl's
exit code.

Read the results before spending a solve:

- **`SSL certificate problem` (exit 60), or `ERR_CERT_*` / cert mismatch in a browser
  while curl "works"** → the proxy is doing **TLS interception (MITM)**. Unusable for a
  real browser session against the target: drop it. Curl fails like this when it does not
  trust the proxy's certificate; the check against the *target* domain is the one that
  matters, because that is the page the browser will load.
- **`000` with `Failed to connect` (exit 7), a closed connection or a failed tunnel** →
  dead or flaky exit: drop it.
- **`000` with `Received HTTP code 407 from proxy after CONNECT` (exit 56)** → the proxy
  is alive but rejected the login or password. Ask the user for correct credentials.
- **High latency (multi-second)** → likely to trip `ERROR_RECAPTCHA_TIMEOUT` on the
  CapMonster solver ("slow proxy server"). Prefer the fastest working ones.
- **A clean answer from ipify AND a proper response from the target (for example a `403`
  Cloudflare challenge, not a cert error)** → good candidate; use it.

Given a **list**, curl-test them all up front, rank them by (works-on-target,
low-latency), and try the good ones first. Tell the user the shortlist before running.
Never silently iterate a big list in a long-running process (see the foreground rule in
the `code` section). This function runs both curl checks for each proxy, prints one line
per proxy as it goes (never the login or password), and returns the proxies best first:

```python
import subprocess
from urllib.parse import urlsplit

IP_URL = "https://api.ipify.org"
IP_MAX_TIME, TARGET_MAX_TIME = 20, 25  # seconds, same as the curl commands above


def _curl(proxy, url, max_time, want_body):
    """Run one curl through the proxy. Returns (exit_code, stderr, http_code, seconds, body)."""
    cmd = ["curl", "-sS", "-x", proxy, url, "--max-time", str(max_time),
           "-w", "\n%{http_code} %{time_total}"]
    if not want_body:
        cmd[1:1] = ["-o", "/dev/null"]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=max_time + 5)
    except subprocess.TimeoutExpired:
        return 28, "timeout", "000", float(max_time), ""
    body, _, tail = p.stdout.rpartition("\n")
    code, seconds = tail.split()
    return p.returncode, p.stderr, code, float(seconds), body.strip()


def _verdict(exit_code, stderr):
    if exit_code == 0:
        return "ok"
    if exit_code == 60:
        return "TLS interception (certificate error)"
    if "407" in stderr:
        return "proxy login/password rejected (407)"
    if exit_code == 28:
        return "timeout"
    return "dead or closed tunnel"


def rank_proxies(proxies, target_url):
    """Test every proxy (http://user:pass@host:port), print one line each, return them best first."""
    n = len(proxies)
    print(f"Testing {n} proxies, at most {IP_MAX_TIME + TARGET_MAX_TIME}s each "
          f"(worst case ~{n * (IP_MAX_TIME + TARGET_MAX_TIME)}s), one line per proxy.", flush=True)
    results = []
    for i, proxy in enumerate(proxies, 1):
        u = urlsplit(proxy)
        name = f"{u.hostname}:{u.port}"  # never print the login or password
        print(f"Proxy {i}/{n} {name}: checking exit IP ...", flush=True)
        ec, err, _, ip_time, ip = _curl(proxy, IP_URL, IP_MAX_TIME, True)
        r = {"proxy": proxy, "name": name, "ip": ip if ec == 0 else None, "ip_time": ip_time,
             "target_code": None, "target_time": None, "verdict": _verdict(ec, err)}
        if ec == 0:
            print(f"Proxy {i}/{n} {name}: exit IP {ip} in {ip_time:.2f}s, checking target ...", flush=True)
            ec, err, code, t_time, _ = _curl(proxy, target_url, TARGET_MAX_TIME, False)
            r.update(target_code=code, target_time=t_time, verdict=_verdict(ec, err))
        extra = (f", target HTTP {r['target_code']} in {r['target_time']:.2f}s"
                 if r["target_time"] is not None else "")
        print(f"Proxy {i}/{n} {name}: {r['verdict']}{extra}", flush=True)
        results.append(r)
    good = [r for r in results if r["verdict"] == "ok"]
    good.sort(key=lambda r: (r["target_time"], r["ip_time"]))
    print(f"Shortlist ({len(good)} of {n}): " + ", ".join(r["name"] for r in good), flush=True)
    return good + [r for r in results if r["verdict"] != "ok"]
```

A proxy counts as good when the target answers over the tunnel with any HTTP status
(a `403` challenge page is fine); good proxies are sorted by the time of the target
request, then of the ipify request. The proxy list can use any scheme curl accepts in
`-x` (`http://`, `socks5://` and so on).

**Proxy-mandatory types:** **DataDome, Imperva, TSPD, Hunt, and Cloudflare Challenge in
`cf_clearance` (cookie) mode** require *your own* proxy and fail immediately without one.
Ask the user for a proxy in Step 1 if you expect any of them, and route it to **both** the
solver and the browser (see "Two kinds of proxy" above: these are exactly the IP-bound
types that rule applies to). TSPD additionally needs a **static session** (the same exit
IP across every stage of the solve). Everything else defaults to CapMonster's built-in
proxies and needs no proxy unless the site rejects the token or blocks the built-in IPs.
(Confirm per type in Step 5: the docs mark the proxy fields `required` for the mandatory
types.)

**If the user's proxy uses IP-based authorization** (a whitelisted IP instead of
user:pass), CapMonster's solver IP **`65.21.190.34`** must be added to the proxy's
allow-list, or every proxied task fails. This applies to the solver proxy (the fields on
the task object), independent of the browser proxy.
