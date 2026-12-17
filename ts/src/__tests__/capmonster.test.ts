import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import {
  apiPost,
  CAPMONSTER_API_URL,
  pollTaskResult,
  pollTaskResultWait,
} from "../capmonster.js";
import { ToolError } from "../docs.js";
import { saveResult } from "../result-file.js";
import { jsonResponse, mockFetch, restoreFetch } from "./test-utils.js";

const FAKE_KEY = "test-api-key-123";

afterEach(() => {
  restoreFetch();
});

// ─── apiPost ────────────────────────────────────────────────────────────────

test("apiPost: createTask success", async () => {
  mockFetch((url) => {
    assert.equal(url, `${CAPMONSTER_API_URL}/createTask`);
    return jsonResponse(200, { errorId: 0, taskId: 42 });
  });
  const data = await apiPost("/createTask", {
    clientKey: FAKE_KEY,
    task: { type: "ImageToTextTask" },
  });
  assert.equal(data.taskId, 42);
});

test("apiPost: CapMonster error raises ToolError", async () => {
  mockFetch(() =>
    jsonResponse(200, {
      errorId: 1,
      errorCode: "ERROR_KEY_DOES_NOT_EXIST",
      errorDescription: "Account authorization key not found.",
    }),
  );
  await assert.rejects(
    () => apiPost("/createTask", {}),
    (err: unknown) => err instanceof ToolError && err.message.includes("ERROR_KEY_DOES_NOT_EXIST"),
  );
});

test("apiPost: getTaskResult ready", async () => {
  mockFetch(() =>
    jsonResponse(200, {
      errorId: 0,
      status: "ready",
      solution: { gRecaptchaResponse: "abc123" },
    }),
  );
  const data = await apiPost("/getTaskResult", { clientKey: FAKE_KEY, taskId: 42 });
  assert.equal(data.status, "ready");
  assert.equal(data.solution.gRecaptchaResponse, "abc123");
});

test("apiPost: getTaskResult processing", async () => {
  mockFetch(() => jsonResponse(200, { errorId: 0, status: "processing" }));
  const data = await apiPost("/getTaskResult", { clientKey: FAKE_KEY, taskId: 42 });
  assert.equal(data.status, "processing");
});

// ─── pollTaskResult ─────────────────────────────────────────────────────────

test("pollTaskResult: ready returns full solution verbatim", async () => {
  const solution = { domains: { "example.com": { cookies: { datadome: "abc" } } } };
  mockFetch(() =>
    jsonResponse(200, {
      errorId: 0,
      status: "ready",
      solution,
      cost: "0.001",
      ip: "1.2.3.4",
    }),
  );
  const result = await pollTaskResult(FAKE_KEY, 42);
  assert.equal(result.status, "ready");
  assert.deepEqual(result.solution, solution);
  assert.equal(
    (result.solution as any).domains["example.com"].cookies.datadome,
    "abc",
  );
  assert.equal(result.cost, "0.001");
  assert.equal(result.ip, "1.2.3.4");
});

test("pollTaskResult: preserves solution userAgent", async () => {
  mockFetch(() =>
    jsonResponse(200, {
      errorId: 0,
      status: "ready",
      solution: { token: "tok", userAgent: "Mozilla/5.0 ..." },
    }),
  );
  const result = await pollTaskResult(FAKE_KEY, 1);
  assert.equal((result.solution as any).userAgent, "Mozilla/5.0 ...");
});

test("pollTaskResult: processing returns dict", async () => {
  mockFetch(() => jsonResponse(200, { errorId: 0, status: "processing" }));
  const result = await pollTaskResult(FAKE_KEY, 7);
  assert.equal(result.status, "processing");
  assert.equal(result.taskId, 7);
});

test("pollTaskResult: empty solution raises", async () => {
  mockFetch(() => jsonResponse(200, { errorId: 0, status: "ready", solution: {} }));
  await assert.rejects(() => pollTaskResult(FAKE_KEY, 9), /solution was empty/);
});

// ─── pollTaskResultWait ─────────────────────────────────────────────────────

test("pollTaskResultWait: polls until ready", async () => {
  const responses = [
    { errorId: 0, status: "processing" },
    { errorId: 0, status: "processing" },
    { errorId: 0, status: "ready", solution: { token: "t" } },
  ];
  let call = 0;
  mockFetch(() => jsonResponse(200, responses[call++]));

  const result = await pollTaskResultWait(FAKE_KEY, 5, 120, 0.001);
  assert.equal(result.status, "ready");
  assert.equal(call, 3);
});

test("pollTaskResultWait: clamps interval to 2s and eventually times out", async () => {
  mockFetch(() => jsonResponse(200, { errorId: 0, status: "processing" }));
  await assert.rejects(
    () => pollTaskResultWait(FAKE_KEY, 1, 3, 0.1),
    /still processing/,
  );
});

test("pollTaskResultWait: times out", async () => {
  mockFetch(() => jsonResponse(200, { errorId: 0, status: "processing" }));
  await assert.rejects(
    () => pollTaskResultWait(FAKE_KEY, 2, 3, 1),
    /still processing after/,
  );
});

// ─── saveResult (result_file) ───────────────────────────────────────────────

const LONG_TOKEN = "AbC-_/+=".repeat(400); // 3200 chars
const readyLong = () => ({
  status: "ready",
  solution: { gRecaptchaResponse: LONG_TOKEN, userAgent: "Mozilla/5.0 test" },
  cost: 0.001,
});

test("saveResult: long token goes to the file, response has a stub", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cm-result-"));
  const out = join(dir, "res.json");
  const result: any = await saveResult(readyLong(), out);
  const saved = JSON.parse(await readFile(out, "utf8"));
  assert.equal(saved.solution.gRecaptchaResponse, LONG_TOKEN);
  assert.match(result.solution.gRecaptchaResponse, /^<omitted: 3200 chars, sha256:[0-9a-f]{8};/);
  assert.ok(!JSON.stringify(result).includes(LONG_TOKEN.slice(0, 50)));
  assert.equal(result.solution.userAgent, "Mozilla/5.0 test");
  assert.equal(result.cost, 0.001);
  assert.equal(result.result_file, out);
});

test("saveResult: file is owner-only even if it existed", { skip: process.platform === "win32" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "cm-result-"));
  const out = join(dir, "res.json");
  await writeFile(out, "old", { mode: 0o644 });
  await saveResult(readyLong(), out);
  assert.equal((await stat(out)).mode & 0o777, 0o600);
});

test("saveResult: without result_file the result is unchanged", async () => {
  const result = await saveResult(readyLong(), undefined);
  assert.deepEqual(result, readyLong());
});

test("saveResult: processing result writes no file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cm-result-"));
  const out = join(dir, "res.json");
  const processing = { status: "processing", taskId: 5 };
  assert.deepEqual(await saveResult(processing, out), processing);
  await assert.rejects(stat(out));
});

test("saveResult: unwritable path throws ToolError", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cm-result-"));
  await assert.rejects(saveResult(readyLong(), join(dir, "no-such-dir", "res.json")), ToolError);
});
