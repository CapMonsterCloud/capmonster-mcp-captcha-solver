import { readFileSync } from "node:fs";

// Agent-facing documents shipped with the package. Single source of truth is the
// repository's capmonster_agent/ directory: `npm run build` copies the files into
// dist/agent (scripts/copy-agent-docs.mjs), the Python wheel gets the same files via
// hatch force-include. When running from a source checkout (tsx) they are read from
// capmonster_agent/ directly.
export const SKILL_URI = "skill://capmonster-mcp/SKILL.md";
export const skillSectionUri = (name: string): string => `skill://capmonster-mcp/${name}.md`;

// Parts of the skill loaded on demand (capmonster_agent/skill/<name>.md), in the order
// get_skill({section: "all"}) returns them. The core SKILL.md names the step for each.
export const SKILL_SECTIONS = ["proxies", "markers", "extraction", "injection", "code"] as const;
export type SkillSection = (typeof SKILL_SECTIONS)[number];
export const SKILL_SECTIONS_DESCRIPTION: Record<SkillSection, string> = {
  proxies: "Step 1/3/7: the two kinds of proxy, the same-IP rule, testing a proxy.",
  markers: "Step 4: what each vendor looks like on the page and its task type.",
  extraction: "Step 6: the extraction script and moving large payloads file-to-file.",
  injection: "Step 8: applying each solution shape in the live page and verifying it.",
  code: "Step 9: moving the solve into the user's code with the official SDK.",
};

function read(name: string): string {
  const candidates = [
    new URL(`./agent/${name}`, import.meta.url),
    new URL(`../../capmonster_agent/${name}`, import.meta.url),
    new URL(`../capmonster_agent/${name}`, import.meta.url),
  ];
  for (const url of candidates) {
    try {
      return readFileSync(url, "utf-8");
    } catch {
      // try the next location
    }
  }
  throw new Error(`Packaged file ${name} not found`);
}

// The core skill (SKILL.md).
export function loadSkill(): string {
  return read("SKILL.md");
}

export function loadSkillSection(name: SkillSection): string {
  return read(`skill/${name}.md`);
}

// The core and every section as one text.
export function loadSkillAll(): string {
  return [loadSkill(), ...SKILL_SECTIONS.map(loadSkillSection)].join("\n\n---\n\n");
}

// Text for get_skill: core for an empty name, "all", or one section; throws on an unknown name.
export function skillText(section = ""): string {
  const name = section.trim().toLowerCase();
  if (!name) return loadSkill();
  if (name === "all") return loadSkillAll();
  if ((SKILL_SECTIONS as readonly string[]).includes(name)) {
    return loadSkillSection(name as SkillSection);
  }
  throw new Error(`Unknown section '${section}'. Available: ${[...SKILL_SECTIONS, "all"].join(", ")}.`);
}

export function loadInstructions(): string {
  return read("INSTRUCTIONS.md").trim();
}

export interface PromptArgumentDef {
  name: string;
  description: string;
  required: boolean;
  default?: string;
}

export interface PromptDef {
  name: string;
  title: string;
  description: string;
  arguments: PromptArgumentDef[];
  template: string;
}

// Prompt definitions shared with the Python server (capmonster_agent/prompts.json).
export function loadPrompts(): PromptDef[] {
  return (JSON.parse(read("prompts.json")) as { prompts: PromptDef[] }).prompts;
}

// Fills the {argument} placeholders; an empty optional argument gets its default.
export function renderPrompt(def: PromptDef, values: Record<string, string | undefined>): string {
  let text = def.template;
  for (const arg of def.arguments) {
    const given = values[arg.name]?.trim();
    const value = given ? given : (arg.default ?? "");
    text = text.split(`{${arg.name}}`).join(value);
  }
  return text;
}
