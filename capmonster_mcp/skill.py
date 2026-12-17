"""Agent-facing documents shipped with the package.

The single source of truth lives in the repository's ``capmonster_agent/``
directory. At build time hatch copies the files into the wheel as
``capmonster_mcp/agent/`` (see ``[tool.hatch.build.targets.wheel.force-include]``
in pyproject.toml); the TypeScript package copies the same files into
``dist/agent/``. In a source checkout they are read from ``capmonster_agent/``.
"""

import json
from importlib import resources
from pathlib import Path
from typing import Any

SKILL_URI = "skill://capmonster-mcp/SKILL.md"
SKILL_SECTION_URI = "skill://capmonster-mcp/{name}.md"

# Parts of the skill loaded on demand (capmonster_agent/skill/<name>.md), in the order
# ``get_skill(section="all")`` returns them. The core SKILL.md names the step for each.
SECTIONS = ("proxies", "markers", "extraction", "injection", "code")
SECTIONS_DESCRIPTION = {
    "proxies": "Step 1/3/7: the two kinds of proxy, the same-IP rule, testing a proxy.",
    "markers": "Step 4: what each vendor looks like on the page and its task type.",
    "extraction": "Step 6: the extraction script; moving large payloads file-to-file.",
    "injection": "Step 8: applying each solution shape in the page, and verifying it.",
    "code": "Step 9: moving the solve into the user's code with the official SDK.",
}

_SOURCE_DIR = Path(__file__).resolve().parent.parent / "capmonster_agent"


def _read(name: str) -> str:
    packaged = resources.files("capmonster_mcp").joinpath("agent", *name.split("/"))
    if packaged.is_file():
        return packaged.read_text(encoding="utf-8")
    return (_SOURCE_DIR / name).read_text(encoding="utf-8")


def load_skill() -> str:
    """The core skill (SKILL.md)."""
    return _read("SKILL.md")


def load_skill_section(name: str) -> str:
    if name not in SECTIONS:
        raise KeyError(name)
    return _read(f"skill/{name}.md")


def load_skill_all() -> str:
    """The core and every section as one text."""
    parts = [load_skill(), *(load_skill_section(name) for name in SECTIONS)]
    return "\n\n---\n\n".join(parts)


def skill_text(section: str = "") -> str:
    """Text for ``get_skill``: core for an empty name, ``all``, or one section."""
    name = section.strip().lower()
    if not name:
        return load_skill()
    if name == "all":
        return load_skill_all()
    if name in SECTIONS:
        return load_skill_section(name)
    available = ", ".join((*SECTIONS, "all"))
    raise ValueError(f"Unknown section '{section}'. Available: {available}.")


def load_instructions() -> str:
    return _read("INSTRUCTIONS.md").strip()


def load_prompts() -> list[dict[str, Any]]:
    """Prompt definitions (name, title, description, arguments, template)."""
    return json.loads(_read("prompts.json"))["prompts"]


def get_prompt_def(name: str) -> dict[str, Any]:
    for prompt in load_prompts():
        if prompt["name"] == name:
            return prompt
    raise KeyError(name)


def render_prompt(name: str, **values: str | None) -> str:
    """Fill ``{argument}`` placeholders; an empty optional argument gets its default."""
    prompt = get_prompt_def(name)
    text = prompt["template"]
    for arg in prompt["arguments"]:
        value = values.get(arg["name"])
        if value is None or not value.strip():
            value = arg.get("default", "")
        text = text.replace("{" + arg["name"] + "}", value.strip())
    return text
