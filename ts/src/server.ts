#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { apiPost, pollTaskResult, pollTaskResultWait, USER_AGENT_URL } from "./capmonster.js";
import {
  loadInstructions,
  loadPrompts,
  loadSkill,
  loadSkillSection,
  renderPrompt,
  SKILL_SECTIONS,
  SKILL_SECTIONS_DESCRIPTION,
  SKILL_URI,
  skillSectionUri,
  skillText,
} from "./agent-docs.js";
import { API_KEY_ENV, LEGACY_KEY_WARNING, loadSettings } from "./config.js";
import { DOCS_ALLOWED_HOSTS, DOCS_CHUNK_SIZE, getDocs, ToolError } from "./docs.js";
import { saveResult } from "./result-file.js";
import { getSupportedTasks, getTaskParameters } from "./tasks.js";

const require = createRequire(import.meta.url);
const packageVersion: string = require("../package.json").version;

const settings = loadSettings();

// MCP tool annotations (hints for clients: run read-only tools without asking,
// confirm before tools that spend balance). Keep in sync with capmonster_mcp/server.py.
const READ_ONLY_TOOL = { readOnlyHint: true, idempotentHint: true, openWorldHint: true } as const;
const LOCAL_READ_ONLY_TOOL = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const;
const PAID_TOOL = {
  readOnlyHint: false,
  idempotentHint: false,
  destructiveHint: false,
  openWorldHint: true,
} as const;

function textResult(text: string): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text }] };
}

function jsonResult(value: unknown): { content: Array<{ type: "text"; text: string }> } {
  return textResult(JSON.stringify(value));
}

function errorResult(error: unknown): { content: Array<{ type: "text"; text: string }>; isError: true } {
  const text = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text", text }], isError: true };
}

function requireApiKey(): string {
  if (!settings.apiKey) {
    throw new ToolError(`Missing ${API_KEY_ENV} env var.`);
  }
  return settings.apiKey;
}

export function createServer(): McpServer {
  const server = new McpServer(
    { name: settings.mcpServerName, version: packageVersion },
    { instructions: loadInstructions() },
  );

  server.registerResource(
    "capmonster-mcp-skill",
    SKILL_URI,
    {
      title: "CapMonster skill (procedure for solving captchas)",
      description: `Core procedure for analyzing a captcha-protected page and solving it with this server. Read it before the first captcha task; it says when to load each section (${skillSectionUri("<section>")}).`,
      mimeType: "text/markdown",
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: loadSkill() }],
    }),
  );

  for (const section of SKILL_SECTIONS) {
    server.registerResource(
      `capmonster-mcp-skill-${section}`,
      skillSectionUri(section),
      {
        title: `CapMonster skill section: ${section}`,
        description: SKILL_SECTIONS_DESCRIPTION[section],
        mimeType: "text/markdown",
      },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: "text/markdown", text: loadSkillSection(section) }],
      }),
    );
  }

  server.registerTool(
    "get_skill",
    {
      title: "Get CapMonster skill",
      annotations: LOCAL_READ_ONLY_TOOL,
      description: `Return the CapMonster skill: the step-by-step procedure for analyzing a
captcha-protected page and solving it with this server.

Read it before the first captcha task. Without arguments it returns the core
procedure; the core says when to load each section (get_skill with section=...).
section="all" returns everything in one text. The same texts are the MCP resources
${SKILL_URI} and ${skillSectionUri("<section>")}; use this tool if your client
cannot read resources. Needs no API key.`,
      inputSchema: {
        section: z
          .string()
          .optional()
          .describe(
            `Empty: the core procedure. One of ${SKILL_SECTIONS.join(", ")}: that section. 'all': the core and every section in one text.`,
          ),
      },
    },
    async ({ section }) => {
      try {
        return textResult(skillText(section));
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // Prompts are user-started scenarios (slash commands in clients that support them).
  // Texts, titles and argument descriptions live in capmonster_agent/prompts.json, shared
  // with the Python server; the procedure itself lives only in SKILL.md.
  for (const def of loadPrompts()) {
    const reply = (args: Record<string, string | undefined>) => ({
      messages: [
        { role: "user" as const, content: { type: "text" as const, text: renderPrompt(def, args) } },
      ],
    });
    if (def.arguments.length === 0) {
      // No argsSchema at all: an empty one would reject clients that omit `arguments`.
      server.registerPrompt(def.name, { title: def.title, description: def.description }, () =>
        reply({}),
      );
      continue;
    }
    const argsSchema: Record<string, z.ZodString | z.ZodOptional<z.ZodString>> = {};
    for (const arg of def.arguments) {
      const field = z.string().describe(arg.description);
      argsSchema[arg.name] = arg.required ? field : field.optional();
    }
    server.registerPrompt(
      def.name,
      { title: def.title, description: def.description, argsSchema },
      (args: Record<string, string | undefined>) => reply(args),
    );
  }

  server.registerTool(
    "get_actual_user_agent",
    {
      title: "Get actual User-Agent",
      annotations: READ_ONLY_TOOL,
      description: `Fetch a current, real-world (Windows) User-Agent string from CapMonster's
UA service.

Use ONE User-Agent as a single fingerprint thread across the whole solve —
they must all match or the solved token is likely to be rejected:

  1. set it as the patchright browser context's UA (browser-launch flag /
     device emulation), so the page is loaded with it;
  2. pass the SAME string as the \`userAgent\` field of any CapMonster task
     that accepts one (reCAPTCHA, Turnstile/Cloudflare, FunCaptcha, AWS WAF,
     DataDome, Imperva, Yidun, TenDI, …);
  3. when the solution comes back with its own \`userAgent\` (or
     \`headers["User-Agent"]\`), the token is bound to THAT value — reuse it
     for the injection and any follow-up requests instead of your original.

CapMonster requires a current Windows-OS UA; a stale/invalid one fails with
ERROR_WRONG_USERAGENT, so re-fetch here rather than reusing an old one.`,
      inputSchema: {},
    },
    async () => {
      try {
        const res = await fetch(USER_AGENT_URL);
        if (!res.ok) throw new ToolError(`HTTP ${res.status} fetching User-Agent`);
        const text = await res.text();
        return textResult(text.trim());
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "create_task",
    {
      title: "Create captcha task",
      annotations: PAID_TOOL,
      description: `Submit a captcha task; returns taskId. Poll with get_task_result.

task must include 'type' and all required fields. Always look up
required params at https://docs.capmonster.cloud/docs/captchas/ —
do not rely on training data.

For a task holding one or more large base64 blobs (ComplexImageTask with
several images, htmlPageBase64 for Cloudflare cf_clearance/wait_room, or
any other opaque field/combined payload too big to type safely) pass
\`task_file\` instead of \`task\`: the path to a JSON file, on this machine's
filesystem, containing the exact task object. Write that file with a
script or a browser-side save (never by hand-typing a long base64 literal
into this tool call's own arguments — a single dropped/unclosed quote in
a multi-KB string silently merges what should be separate array elements
into one, which is why this exists: a 9-image ComplexImageTask sent
inline this way became "Image count: 1, but the task supports: 9" even
though the array had 9 entries when written). Provide exactly one of
\`task\` or \`task_file\`.`,
      inputSchema: { task: z.record(z.any()).optional(), task_file: z.string().optional() },
    },
    async ({ task, task_file }) => {
      try {
        if ((task === undefined) === (task_file === undefined)) {
          throw new ToolError("Provide exactly one of task or task_file.");
        }
        if (task_file !== undefined) {
          let raw: string;
          try {
            raw = await readFile(task_file, "utf-8");
          } catch {
            throw new ToolError(`task_file not found: ${task_file}`);
          }
          try {
            task = JSON.parse(raw);
          } catch (e) {
            throw new ToolError(`task_file is not valid JSON: ${e instanceof Error ? e.message : e}`);
          }
          if (typeof task !== "object" || task === null || Array.isArray(task)) {
            throw new ToolError("task_file must contain a JSON object (the task itself), not an array or scalar.");
          }
        }
        const key = requireApiKey();
        const data = await apiPost("/createTask", { clientKey: key, task, softId: 151 });
        const taskId = data.taskId;
        if (!taskId) {
          throw new ToolError("No taskId returned from createTask.");
        }
        return textResult(String(taskId));
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_task_result",
    {
      title: "Get task result (single poll)",
      annotations: READ_ONLY_TOOL,
      description: `Fetch a task result ONCE (a single poll).

Prefer \`get_task_result_wait\`, which polls for you. Use this only if you
want to drive the poll loop yourself.

Returns a dict:
  - while solving:  {"status": "processing", ...} — retry after 2-3 s.
    Poll no faster than once per 2 s (max 120 polls per task), and fetch
    the result promptly: the task is stored for only ~5 min before it
    expires with ERROR_NO_SUCH_CAPCHA_ID.
  - when ready:     {"status": "ready", "solution": {...}, "cost": ..., ...}

The \`solution\` object is CapMonster's raw solution, returned verbatim — its
shape differs per captcha type. Extract fields by the shape documented for
that type (get_docs), e.g. \`gRecaptchaResponse\`/\`token\` for
reCAPTCHA/Turnstile, nested \`domains[host].cookies.*\` for DataDome/Imperva,
\`data.randstr\` + \`data.ticket\` for TenDI, etc.

IMPORTANT: several types return a \`userAgent\` (or \`headers["User-Agent"]\`)
inside the solution — the solved token is bound to it, so reuse that exact
UA in the browser / subsequent requests when injecting (Cloudflare
Challenge, FunCaptcha, AWS WAF, Binance, TenDI, Basilisk).

Pass \`result_file\` (a path on this machine) to keep a long solution value,
such as a multi-KB token, out of this response: the full result is written
there as JSON (owner-only permissions) and the response carries the same
dict with every string longer than 256 characters replaced by
"<omitted: N chars, sha256:XXXXXXXX; full value in result_file>", plus the
\`result_file\` path. Then give the same path as \`args_file\` to patchright's
browser_evaluate / browser_run_code_unsafe, and the page code reads the
value from \`args\` (e.g. \`args.solution.gRecaptchaResponse\`) with no
re-typing. Short fields (userAgent, cookies of normal length) stay in the
response. The file holds a live one-time token: do not print it, and
return only its length from page code.`,
      inputSchema: { task_id: z.number(), result_file: z.string().optional() },
    },
    async ({ task_id, result_file }) => {
      try {
        const key = requireApiKey();
        const result = await pollTaskResult(key, task_id);
        return jsonResult(await saveResult(result, result_file));
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_task_result_wait",
    {
      title: "Get task result (poll to completion)",
      annotations: READ_ONLY_TOOL,
      description: `Poll a task to completion and return its solution (the usual way to
collect a result after create_task).

Blocks, polling /getTaskResult every \`poll_interval_seconds\` until the task
is ready or \`timeout_seconds\` elapses. This respects CapMonster's limits for
you — the interval is clamped to a minimum of 2 s (the API rejects faster
polling with ERROR_TOO_MUCH_REQUESTS) and the number of polls is capped at
120 per task.

Returns the same ready dict as get_task_result:
  {"status": "ready", "solution": {...}, "cost": ..., ...}
The \`solution\` is CapMonster's raw solution, verbatim — its shape differs
per captcha type (see get_task_result / get_docs).

IMPORTANT: several types return a \`userAgent\` (or \`headers["User-Agent"]\`)
inside the solution — the token is bound to it, so reuse that exact UA when
injecting (Cloudflare Challenge, FunCaptcha, AWS WAF, Binance, TenDI,
Basilisk).

Pass \`result_file\` (a path on this machine) to keep a long solution value,
such as a multi-KB token, out of this response: the full result is written
there as JSON (owner-only permissions) and the response carries the same
dict with every string longer than 256 characters replaced by
"<omitted: N chars, sha256:XXXXXXXX; full value in result_file>", plus the
\`result_file\` path. Then give the same path as \`args_file\` to patchright's
browser_evaluate / browser_run_code_unsafe, and the page code reads the
value from \`args\` (e.g. \`args.solution.gRecaptchaResponse\`) with no
re-typing. Short fields (userAgent, cookies of normal length) stay in the
response. The file holds a live one-time token: do not print it, and
return only its length from page code.

Raises an error on solve error (e.g. ERROR_RECAPTCHA_TIMEOUT — often a slow
proxy) or if the task is still processing when \`timeout_seconds\` is reached
(increase the timeout, or check the proxy/params and re-create the task).`,
      inputSchema: {
        task_id: z.number(),
        timeout_seconds: z.number().optional(),
        poll_interval_seconds: z.number().optional(),
        result_file: z.string().optional(),
      },
    },
    async ({ task_id, timeout_seconds, poll_interval_seconds, result_file }) => {
      try {
        const key = requireApiKey();
        const result = await pollTaskResultWait(
          key,
          task_id,
          timeout_seconds ?? 120,
          poll_interval_seconds ?? 3.0,
        );
        return jsonResult(await saveResult(result, result_file));
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_balance",
    {
      title: "Get CapMonster balance",
      annotations: READ_ONLY_TOOL,
      description: "Get CapMonster account balance.",
      inputSchema: {},
    },
    async () => {
      try {
        const key = requireApiKey();
        const data = await apiPost("/getBalance", { clientKey: key });
        return textResult(`Balance: ${data.balance}`);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_supported_tasks",
    {
      title: "List supported captcha task types",
      annotations: READ_ONLY_TOOL,
      description: `List captcha task types supported by CapMonster, sourced from the OpenAPI spec.

Returns {"top_level": [...], "custom": [...]}:
  - top_level: values for the task's \`type\` field (e.g. RecaptchaV2Task, TurnstileTask).
  - custom: CustomTask classes. A task for one of these is
    {"type": "CustomTask", "class": "<name>", ...}, not {"type": "<name>"}.
Pass either kind to get_task_parameters.`,
      inputSchema: {},
    },
    async () => {
      try {
        const tasks = await getSupportedTasks();
        return jsonResult(tasks);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_task_parameters",
    {
      title: "Get task type parameters",
      annotations: READ_ONLY_TOOL,
      description: `Return the parameters for a CapMonster task type, from the live OpenAPI spec.

Use after get_supported_tasks() to look up what fields a task needs.
Pass either a top-level type name (e.g. 'RecaptchaV2Task', 'TurnstileTask')
or a CustomTask class name (e.g. 'DataDome', 'altcha', 'HUNT').

Returns:
  - all_parameters: every field with its type/description (nested objects
    like \`metadata\` are expanded).
  - required: the fields the spec marks required.
  - description: the type's own spec note. READ IT — for several types it is
    where the spec records that the type has mutually-exclusive VARIANTS and
    which fields each needs (e.g. Turnstile's \`cloudflareTaskType\`, AWS WAF's
    challenge/captcha/cookie option-sets). The flat \`required\` list CANNOT
    express those variants, so it under-reports what a given variant needs.
  - solution: the name of the solution schema this type returns.

⚠️ The flat field list is a starting point, not the whole contract. When
\`description\` mentions variants/options/modes — or whenever you are unsure —
confirm the exact per-variant field set and the solution shape against the
worked examples via get_docs before building the task.`,
      inputSchema: { task_type: z.string() },
    },
    async ({ task_type }) => {
      try {
        const result = await getTaskParameters(task_type);
        return jsonResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_docs",
    {
      title: "Fetch CapMonster documentation",
      annotations: READ_ONLY_TOOL,
      description: `Fetch a CapMonster documentation page by its URL and return its text.

Use this to read a captcha type's docs (exact task parameters, how to extract
them from a live page, and worked createTask/getTaskResult examples). Pick the
URL from the llms.txt index (https://docs.capmonster.cloud/llms.txt) — it lists
every doc page. Also accepts llms-full.txt and the OpenAPI spec URL.

Only URLs on ${DOCS_ALLOWED_HOSTS.join(" or ")} are allowed.

Jumping to a section (preferred on big pages — avoids paging by hand):
  - Pass \`section="<heading>"\` to return just that \`##\`/\`###\` section (from its
    heading down to the next same-or-higher-level heading). Matching is
    case-insensitive and substring-based, so \`section="Examples of solving"\`
    or even \`section="examples"\` works. Great for going straight to
    "Create task", "Get task result", or "Examples of solving …".
  - When a page is returned in chunks, the first chunk is prefixed with a
    section outline (each heading and the exact \`section="…"\` to jump to it),
    so you can pick the section you need in one follow-up call.

Paging (when you want the raw text, no section):
  Pages that don't fit in \`limit\` characters are returned one chunk at a time,
  starting at \`offset\`. The chunk is prefixed with a header showing the range,
  the total length, and (if there's more) the \`offset\` to pass on the next
  call — keep calling with that offset until the header says end of document.`,
      inputSchema: {
        url: z.string(),
        offset: z.number().optional(),
        limit: z.number().optional(),
        section: z.string().optional(),
      },
    },
    async ({ url, offset, limit, section }) => {
      try {
        const text = await getDocs(url, {
          offset: offset ?? 0,
          limit: limit ?? DOCS_CHUNK_SIZE,
          section,
        });
        return textResult(text);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  return server;
}

async function main(): Promise<void> {
  // `npx -y capmonster-mcp setup ...` configures a client instead of starting the server
  if (process.argv[2] === "setup") {
    const { runSetupCli } = await import("./setup/cli.js");
    process.exit(await runSetupCli(process.argv.slice(3)));
  }
  if (settings.usesLegacyApiKey) console.error(LEGACY_KEY_WARNING);
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
