import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  LUOGU_BANK_MAX_TAG_LEN,
  LUOGU_BANK_MAX_TAGS,
  LUOGU_BANK_MAX_TITLE_LEN,
  normalizeSlimLuoguProblem,
  parseSlimLuoguBank,
  slimLuoguNdjsonStream,
  slimLuoguNdjsonToBank
} from "../src/luoguBank.ts";

function chunkStream(bytes, chunkSize) {
  return new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
        controller.enqueue(bytes.slice(offset, offset + chunkSize));
      }
      controller.close();
    }
  });
}

async function gzipBytes(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

test("normalizeSlimLuoguProblem 过滤非法项并按精简字段裁剪去重", () => {
  assert.equal(normalizeSlimLuoguProblem({ pid: "P1", difficulty: 0 }), null);
  assert.equal(normalizeSlimLuoguProblem({ pid: "P1", difficulty: 9 }), null);
  assert.equal(normalizeSlimLuoguProblem({ pid: "P1", difficulty: 3.5 }), null);
  assert.equal(normalizeSlimLuoguProblem({ pid: "   ", difficulty: 3 }), null);

  const normalized = normalizeSlimLuoguProblem({
    pid: " P1001 ",
    name: ` ${"题".repeat(250)} `,
    difficulty: 2,
    tags: ["DP", " dp ", "", "a".repeat(60), "图论", "数学", "贪心", "二分", "树", "多出标签"],
    description: "会被丢弃的大字段",
    samples: [["1 2", "3"]]
  });
  assert.deepEqual(Object.keys(normalized), ["pid", "title", "difficulty", "tags"]);
  assert.equal(normalized.pid, "P1001");
  assert.equal(normalized.title.length, LUOGU_BANK_MAX_TITLE_LEN);
  assert.equal(normalized.difficulty, 2);
  assert.equal(normalized.tags.length, LUOGU_BANK_MAX_TAGS);
  assert.equal(normalized.tags[0], "DP");
  assert.equal(normalized.tags[1].length, LUOGU_BANK_MAX_TAG_LEN);
});

test("slimLuoguNdjsonToBank 跳过坏行、按 pid 去重并按难度和 pid 排序", () => {
  const ndjson = [
    JSON.stringify({ pid: "P2000", title: "旧标题", difficulty: 5, tags: ["模拟"] }),
    "{broken json",
    JSON.stringify({ pid: "P1000", name: "备用标题", difficulty: 1, tags: ["入门"] }),
    JSON.stringify({ pid: "P2000", title: "新标题", difficulty: 5, tags: ["DP"] }),
    JSON.stringify({ pid: "P3000", title: "无难度", difficulty: 0, tags: [] }),
    ""
  ].join("\r\n");

  assert.deepEqual(slimLuoguNdjsonToBank(ndjson), [
    { pid: "P1000", title: "备用标题", difficulty: 1, tags: ["入门"] },
    { pid: "P2000", title: "新标题", difficulty: 5, tags: ["DP"] }
  ]);
});

test("slimLuoguNdjsonStream 支持分片 gzip 与明文 NDJSON 且不丢失跨块中文字符", async () => {
  const lines = [
    JSON.stringify({ pid: "P1002", title: "过河卒", difficulty: 2, tags: ["动态规划", "递推"] }),
    JSON.stringify({ pid: "P1001", title: "A+B Problem", difficulty: 1, tags: ["模拟"] })
  ].join("\n");
  const rawBytes = new TextEncoder().encode(lines);
  const gzBytes = await gzipBytes(rawBytes);

  const expected = [
    { pid: "P1001", title: "A+B Problem", difficulty: 1, tags: ["模拟"] },
    { pid: "P1002", title: "过河卒", difficulty: 2, tags: ["动态规划", "递推"] }
  ];

  // chunkSize = 1 强制验证 gzip 魔数跨块探测与 UTF-8 跨块解码。
  assert.deepEqual(await slimLuoguNdjsonStream(chunkStream(rawBytes, 1)), expected);
  assert.deepEqual(await slimLuoguNdjsonStream(chunkStream(gzBytes, 1)), expected);
  assert.deepEqual(await slimLuoguNdjsonStream(chunkStream(gzBytes, 7)), expected);
  assert.deepEqual(await slimLuoguNdjsonStream(chunkStream(new Uint8Array(0), 1)), []);
});

test("parseSlimLuoguBank 拒绝非数组或原始 NDJSON 文本", () => {
  assert.throws(() => parseSlimLuoguBank('{"pid":"P1","difficulty":1}\n{"pid":"P2","difficulty":2}'), /JSON|格式/);
  assert.throws(() => parseSlimLuoguBank({ pid: "P1" }), /精简 JSON 数组/);
  assert.deepEqual(
    parseSlimLuoguBank(JSON.stringify([{ pid: "P1001", title: "T", difficulty: 1, tags: ["模拟"], extra: 1 }])),
    [{ pid: "P1001", title: "T", difficulty: 1, tags: ["模拟"] }]
  );
});

test("随附 bank_luogu_slim.json 符合精简格式", () => {
  const raw = JSON.parse(fs.readFileSync(new URL("../bank_luogu_slim.json", import.meta.url), "utf8"));
  assert.ok(Array.isArray(raw) && raw.length > 0);
  const parsed = parseSlimLuoguBank(raw);
  assert.equal(parsed.length, raw.length);
  for (const item of raw) {
    assert.deepEqual(Object.keys(item).sort(), ["difficulty", "pid", "tags", "title"]);
  }
});
