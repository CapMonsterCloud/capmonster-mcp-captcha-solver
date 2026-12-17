I want to detect and solve a captcha using CapMonster Cloud. Set yourself up:

1. MCP SERVERS — if you support MCP servers, set up BOTH servers below.

   FASTEST PATH — if you can run shell commands and Node.js 18+ is installed, run
   the setup command instead of editing config files by hand:
      npx -y capmonster-mcp setup --agent <id> --non-interactive --json
      (add --runtime python: this prompt registers `uvx capmonster-mcp` instead of `npx`)
   where <id> is the client you run in: claude-code, codex, cursor, vscode or
   claude-desktop. It registers both servers, checks the key with get_balance and
   looks for Chrome. It reads the key only from the CAPMONSTER_API_KEY environment
   variable. If that variable is not set, do NOT ask me to paste the key into this
   chat: ask me to set it, or to run `npx -y capmonster-mcp setup` in my own terminal
   (it asks for the key with hidden input), then continue. Exit code 0 = done,
   1 = a step failed (read the report), 2 = input missing. If your client is not in
   the list or you cannot run commands, add the servers by hand:

   a) capmonster — the solve brain (CapMonster Cloud). Runs the published
      `capmonster-mcp` PyPI package (no cloning needed):
      { "command": "uvx", "args": ["capmonster-mcp"], "env": { "CAPMONSTER_API_KEY": "..." } }
      Its tools and their descriptions appear in your client once connected.
      (get_task_result_wait polls a task to completion for you — prefer it over
      looping get_task_result by hand.)

   b) patchright — a stealth Playwright browser kept alive across tool calls,
      that does all the page work: navigation, interaction, reading the live
      DOM/network, and injecting the solution (capmonster-mcp has no browser of its
      own). Also accepts a proxy (including authenticated user:pass proxies) via
      its `browser_start(proxy={server, username, password})` tool call — no
      config edit or restart needed. Runs the published `capmonster-mcp-patchright`
      npm package via npx (needs Node.js 18+):
      { "command": "npx", "args": ["-y", "capmonster-mcp-patchright"] }
      (auto-starts a session on first browser_navigate; call browser_start
      explicitly only to set non-default options like proxy/userAgent/locale.
      browser_evaluate / browser_run_code_unsafe run in an isolated stealth world
      by default; pass world:"main" to reach the page's own window globals —
      needed to fire a page-registered callback when injecting a solution.)

2. WORKFLOW SKILL — follow this as your working instructions for
   analyzing and solving captchas with the two servers together, whether or not
   your environment has a first-class "skill" feature. It is a strict, ordered
   procedure — follow the numbered steps for your path, in order. Read it from the capmonster
   server once it is connected (MCP resource skill://capmonster-mcp/SKILL.md,
   or the get_skill tool if you cannot read resources); only if that server is not
   connected yet or cannot be reached, fetch the same file from:
   https://raw.githubusercontent.com/CapMonsterCloud/capmonster-mcp-captcha-solver/main/capmonster_agent/SKILL.md
   If I ask you to integrate CapMonster into my project (not just solve one
   page), finish with the skill's "Move the solve into the user's code" step. If I
   already give you the task type and parameters and no page analysis is needed,
   use the skill's no-browser path: the capmonster server alone, no patchright.
   Use one User-Agent for the whole flow: get the current one with
   get_actual_user_agent, set it in the browser before the first request, and also
   pass it as `userAgent` in the task where the type accepts it. If the solution
   returns its own `userAgent`, use that for every request that uses the token.
   If I have my own browser or session, use my User-Agent instead. Never invent one.

3. DOCS — the capmonster MCP's `get_docs(url)` tool fetches any CapMonster doc
   page (docs.capmonster.cloud / api.capmonster.cloud only). Start from the
   index at https://docs.capmonster.cloud/llms.txt (it links every captcha
   type's detailed page); read the specific type's single page for exact
   parameters, how to extract them from a live page (DevTools + Playwright/JS
   snippet), and worked createTask/getTaskResult examples (get_docs paginates
   large pages and supports section="..." to jump straight to a section). The page is the authority for field names; cross-check them
   with get_task_parameters before creating a task. Do NOT
   pull the full single-file dump (https://docs.capmonster.cloud/llms-full.txt,
   the entire site at once) — read the one per-vendor page instead.
   If you have NO MCP access, fetch the per-type URLs directly instead.

4. FULL API SPEC — machine-readable contract, use it if you don't have MCP
   access and need to call the REST API directly, or as the last fallback for a
   field the type's docs page and get_task_parameters leave unclear:
   https://api.capmonster.cloud/openapi.json

5. VALIDATE THE SETUP before starting: confirm each capmonster tool responds
   (call get_supported_tasks and get_balance) and that get_docs can fetch
   https://docs.capmonster.cloud/llms.txt, and confirm the patchright browser
   opens (browser_navigate to any page) (not needed on the no-browser path). If any of these fails, stop and tell
   me what's wrong instead of proceeding.

Once set up, ask me for:
  - the URL of the page with the captcha;
  - whether the captcha is directly on that URL or must be triggered by a
    click / form submit / scroll / login;
  - any hints (the URL is only reachable via a specific proxy, extra headers
    are needed, a login is required, it only appears for some regions/UAs).
