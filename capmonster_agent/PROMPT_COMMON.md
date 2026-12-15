Set up the CapMonster Cloud MCP servers for me. Work step by step. Before every step that changes something, tell me in plain words what you are about to do and why. Do not claim a check passed unless it actually ran.

1. IS IT ALREADY CONNECTED?
   Look at your tool list. If the `capmonster` tools (get_balance, get_supported_tasks, create_task, get_docs) and the `patchright` browser tools (browser_navigate, browser_start) are both there, the servers are connected: skip to step 5. If only one of them is there, go on: step 4 adds the missing server and leaves the working one as it is.

2. LOOK AT MY ENVIRONMENT (read only, change nothing; use the commands of my shell, for example PowerShell on Windows)
   Find out: which client you run in (claude-code, codex, cursor, vscode or claude-desktop), the OS and shell, whether you can run shell commands, whether Node.js 18+ and `npx` work, whether `uvx` (uv) works, whether the CAPMONSTER_API_KEY environment variable is set (check only that it is set, never print it) and whether Google Chrome is installed (it is needed only for the browser; if it is missing, tell me, the setup report also says how to install it).

3. CHOOSE THE VERSION AND TELL ME WHY
   Both versions of the `capmonster` server give you the same tools.
   - npm (default): `npx -y capmonster-mcp`. Use it whenever Node.js 18+ and `npx` work.
   - Python: `uvx capmonster-mcp` (add `--runtime python` to the setup command). Use it only if I ask for it, or if Node.js is missing and `uvx` works.
   The `patchright` browser server and the `setup` command itself always need Node.js and `npx`. Without Node.js you can connect only `capmonster` (by hand, see below): that is enough to integrate CapMonster into code, but you cannot work with live pages. Say so and let me decide whether to install Node.js.
   Tell me in one or two sentences which version you chose and why. If neither works, tell me what to install and stop.

4. SET UP (the dry run changes nothing, so run it without asking; ask me to confirm before the real run that changes the configuration)
   FASTEST PATH, if you can run shell commands:
      npx -y capmonster-mcp setup --agent <id> --non-interactive --json
   where <id> is claude-code, codex, cursor, vscode or claude-desktop (add `--runtime python` for the Python version). It registers both servers, checks the key with get_balance and looks for Chrome. First run it with `--dry-run`: it runs every check and writes nothing. Read the report, fix what it names, then run it without `--dry-run`. Re-running is safe: servers that are already configured are left as they are.
   Exit code 0 = done, 1 = a step failed (read the report), 2 = input missing.
   The key: setup reads it only from the CAPMONSTER_API_KEY environment variable. If it is not set, do not ask me to paste the key into this chat: ask me to set it, or to run `npx -y capmonster-mcp setup` in my own terminal (it asks for the key with hidden input), then continue.
   BY HAND, if you cannot run commands, your client is not in the list, or Node.js is missing (the setup command needs `npx`, so there is no dry run either). Add the servers to the client's MCP configuration. The file and its format depend on the client (Codex, for example, uses TOML); the table "Where to put the entries" on https://docs.capmonster.cloud/docs/mcp/getting-started.txt lists them. The entries as JSON:
      capmonster (npm):    { "command": "npx", "args": ["-y", "capmonster-mcp"], "env": { "CAPMONSTER_API_KEY": "..." } }
      capmonster (Python): { "command": "uvx", "args": ["capmonster-mcp"], "env": { "CAPMONSTER_API_KEY": "..." } }
      patchright:          { "command": "npx", "args": ["-y", "capmonster-mcp-patchright"] }
   The real key never goes into a file you create: reference the environment variable.
   AFTER A REAL SETUP THAT CHANGED THE CONFIGURATION: ask me to restart the client completely and approve the new servers, then STOP. Do not try to continue in this session. When I send this prompt again, step 1 will find the servers connected. If setup changed nothing, no restart is needed.

5. VERIFY (do it once the tools are connected)
   Call get_supported_tasks and get_balance on the `capmonster` server (get_balance is what proves the key works), check that get_docs can fetch https://docs.capmonster.cloud/llms.txt, and open any page with the patchright browser (browser_navigate to https://example.com starts the browser itself; skip this if only `capmonster` is connected). If any check fails, stop and tell me what is wrong instead of going on. Do not call create_task: it is paid.

6. WORKING INSTRUCTIONS FOR LATER
   Read the skill from the `capmonster` server (MCP resource skill://capmonster-mcp/SKILL.md, or the get_skill tool if you cannot read resources); only if that server is not connected or cannot be reached, fetch the same file from https://raw.githubusercontent.com/CapMonsterCloud/capmonster-mcp-captcha-solver/main/capmonster_agent/SKILL.md . It is a strict, ordered procedure for solving a captcha with the two servers: follow the steps of your path in order.
   Documentation: start from https://docs.capmonster.cloud/llms.txt (use the get_docs tool) and read the one page of the captcha type you need. The page is the authority for field names; cross-check them with get_task_parameters before you create a task. Do not load https://docs.capmonster.cloud/llms-full.txt. The API spec is the last fallback for a field that stays unclear: https://api.capmonster.cloud/docs/swagger-ui/spec.js

When everything works, tell me in two or three lines what is connected and ask what I want to do: solve a captcha on a page (I will give you the URL) or integrate CapMonster into my project.
