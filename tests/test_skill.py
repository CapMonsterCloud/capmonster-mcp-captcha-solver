import re
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastmcp import Client

from capmonster_mcp.middleware import KEYLESS_TOOLS, ApiKeyMiddleware
from capmonster_mcp.server import get_skill, mcp
from capmonster_mcp.skill import (
    SECTIONS,
    SKILL_SECTION_URI,
    SKILL_URI,
    load_instructions,
    load_skill,
    load_skill_all,
)
from tests.test_tools import MINIMAL_SPEC

SOURCE = Path(__file__).resolve().parent.parent / "capmonster_agent"


@pytest.fixture(autouse=True)
def no_key(monkeypatch):
    monkeypatch.delenv("CAPMONSTER_API_KEY", raising=False)
    monkeypatch.delenv("CM_API_KEY", raising=False)


def test_skill_is_the_single_source_file():
    assert load_skill() == (SOURCE / "SKILL.md").read_text(encoding="utf-8")


def section_file(name: str) -> str:
    return (SOURCE / "skill" / f"{name}.md").read_text(encoding="utf-8")


def test_sections_are_the_files_in_skill_dir():
    on_disk = {p.stem for p in (SOURCE / "skill").glob("*.md")}
    assert on_disk == set(SECTIONS)


def test_core_table_lists_every_section_and_nothing_else():
    core = load_skill()
    named = set(re.findall(r"^\| `([a-z]+)` \|", core, flags=re.MULTILINE))
    assert named == set(SECTIONS)


def test_core_stays_small():
    assert len(load_skill().encode("utf-8")) < 30000


def test_all_is_core_plus_sections_in_order():
    expected = "\n\n---\n\n".join([load_skill(), *(section_file(n) for n in SECTIONS)])
    assert load_skill_all() == expected


def test_instructions_are_three_to_five_lines():
    lines = [ln for ln in load_instructions().splitlines() if ln.strip()]
    assert 3 <= len(lines) <= 5


def test_instructions_cover_the_required_points():
    text = load_instructions()
    assert SKILL_URI in text and "get_skill" in text
    assert "CAPMONSTER_API_KEY" in text
    assert "userAgent" in text
    assert "one-time" in text


def test_server_exposes_instructions():
    assert mcp.instructions == load_instructions()


async def test_skill_resource_is_listed_and_readable():
    async with Client(mcp) as client:
        resources = await client.list_resources()
        match = [r for r in resources if str(r.uri) == SKILL_URI]
        assert len(match) == 1
        wire = match[0].model_dump(by_alias=True)  # stable across SDK versions
        assert wire["mimeType"] == "text/markdown"
        contents = await client.read_resource(SKILL_URI)
        assert contents[0].text == load_skill()


async def test_get_skill_tool_matches_resource_and_needs_no_key():
    async with Client(mcp) as client:
        result = await client.call_tool("get_skill", {})
        assert result.content[0].text == load_skill()


async def test_get_skill_function_returns_skill():
    assert await get_skill("") == load_skill()


@pytest.mark.parametrize("name", SECTIONS)
async def test_section_via_tool_and_resource_matches_file(name):
    async with Client(mcp) as client:
        result = await client.call_tool("get_skill", {"section": name})
        assert result.content[0].text == section_file(name)
        contents = await client.read_resource(SKILL_SECTION_URI.format(name=name))
        assert contents[0].text == section_file(name)


async def test_section_name_is_trimmed_and_case_insensitive():
    assert await get_skill(" Proxies ") == section_file("proxies")


async def test_get_skill_all_via_tool():
    async with Client(mcp) as client:
        result = await client.call_tool("get_skill", {"section": "all"})
        assert result.content[0].text == load_skill_all()


async def test_get_skill_unknown_section_is_an_error():
    async with Client(mcp) as client:
        with pytest.raises(Exception, match="Unknown section 'nope'"):
            await client.call_tool("get_skill", {"section": "nope"})


async def test_section_resources_are_listed():
    async with Client(mcp) as client:
        listed = {str(r.uri) for r in await client.list_resources()}
    assert {SKILL_SECTION_URI.format(name=n) for n in SECTIONS} <= listed


async def test_middleware_lets_keyless_tool_through_without_key():
    ctx = MagicMock()
    ctx.message.name = "get_skill"
    call_next = AsyncMock(return_value="ok")
    assert await ApiKeyMiddleware().on_call_tool(ctx, call_next) == "ok"


# ─── which tools need the API key ────────────────────────────────────────────

KEYED = ["create_task", "get_task_result", "get_task_result_wait", "get_balance"]


def test_keyless_and_keyed_tools_cover_every_tool():
    import asyncio

    names = {t.name for t in asyncio.run(mcp.list_tools())}
    assert names == set(KEYLESS_TOOLS) | set(KEYED)


@pytest.mark.parametrize("name", sorted(KEYLESS_TOOLS))
async def test_middleware_keyless_tools_pass_without_key(name):
    ctx = MagicMock()
    ctx.message.name = name
    call_next = AsyncMock(return_value="ok")
    assert await ApiKeyMiddleware().on_call_tool(ctx, call_next) == "ok"


@pytest.mark.parametrize("name", KEYED)
async def test_middleware_keyed_tools_fail_without_key(name):
    from fastmcp.exceptions import ToolError

    ctx = MagicMock()
    ctx.message.name = name
    with pytest.raises(ToolError, match="CAPMONSTER_API_KEY"):
        await ApiKeyMiddleware().on_call_tool(ctx, AsyncMock())


async def test_docs_tool_works_end_to_end_without_key():
    with patch("capmonster_mcp.server._openapi_load_spec", return_value=MINIMAL_SPEC):
        async with Client(mcp) as client:
            result = await client.call_tool("get_supported_tasks", {})
    assert "RecaptchaV2Task" in str(result.content[0].text)


async def test_keyed_tool_fails_end_to_end_without_key():
    async with Client(mcp) as client:
        with pytest.raises(Exception, match="CAPMONSTER_API_KEY"):
            await client.call_tool("get_balance", {})
