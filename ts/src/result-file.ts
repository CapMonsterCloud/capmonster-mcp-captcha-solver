import { createHash } from "node:crypto";
import { chmod, writeFile } from "node:fs/promises";
import { ToolError } from "./docs.js";

// Strings longer than this are kept out of the tool response when a result_file
// is written, so the model does not have to re-type a multi-KB token.
// Keep in sync with RESULT_INLINE_MAX in capmonster_mcp/server.py.
export const RESULT_INLINE_MAX = 256;

function shortenLongStrings(value: unknown): unknown {
  if (typeof value === "string" && value.length > RESULT_INLINE_MAX) {
    const digest = createHash("sha256").update(value, "utf8").digest("hex").slice(0, 8);
    return `<omitted: ${value.length} chars, sha256:${digest}; full value in result_file>`;
  }
  if (Array.isArray(value)) return value.map(shortenLongStrings);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shortenLongStrings(v)]));
  }
  return value;
}

/**
 * With resultFile set, write the full ready result there (owner-only
 * permissions) and return it with long strings replaced by a short stub, so a
 * solved token goes into the browser from the file and never through the
 * model's output. Without resultFile, or while still processing, return the
 * result unchanged.
 */
export async function saveResult<T extends { status: string }>(
  result: T,
  resultFile: string | undefined,
): Promise<T | (Record<string, unknown> & { result_file: string })> {
  if (!resultFile || result.status !== "ready") return result;
  try {
    await writeFile(resultFile, JSON.stringify(result), { mode: 0o600 });
    // writeFile's mode only applies to a newly created file.
    await chmod(resultFile, 0o600).catch(() => {});
  } catch (e) {
    const reason = (e as NodeJS.ErrnoException).code ?? String(e);
    throw new ToolError(`Cannot write result_file ${resultFile}: ${reason}`);
  }
  return { ...(shortenLongStrings(result) as Record<string, unknown>), result_file: resultFile };
}
