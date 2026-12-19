export type SlimDifficultyLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type SlimLuoguProblem = {
  pid: string;
  title: string;
  difficulty: SlimDifficultyLevel;
  tags: string[];
};

export const LUOGU_BANK_FORMAT = "slim-v1";
export const LUOGU_BANK_MAX_TITLE_LEN = 200;
export const LUOGU_BANK_MAX_TAGS = 6;
export const LUOGU_BANK_MAX_TAG_LEN = 40;

export function normalizeSlimLuoguProblem(raw: unknown): SlimLuoguProblem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as {
    pid?: unknown;
    title?: unknown;
    name?: unknown;
    difficulty?: unknown;
    tags?: unknown;
  };
  const pid = typeof item.pid === "string" ? item.pid.trim() : "";
  const difficulty = Number(item.difficulty);
  if (!pid || !Number.isInteger(difficulty) || difficulty < 1 || difficulty > 8) return null;

  const titleSource = typeof item.title === "string" && item.title.trim()
    ? item.title
    : typeof item.name === "string" && item.name.trim()
      ? item.name
      : pid;
  const title = titleSource.trim().slice(0, LUOGU_BANK_MAX_TITLE_LEN);

  const tags: string[] = [];
  if (Array.isArray(item.tags)) {
    const seen = new Set<string>();
    for (const rawTag of item.tags) {
      if (typeof rawTag !== "string") continue;
      const tag = rawTag.trim().slice(0, LUOGU_BANK_MAX_TAG_LEN);
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
      if (tags.length >= LUOGU_BANK_MAX_TAGS) break;
    }
  }

  return {
    pid,
    title,
    difficulty: difficulty as SlimDifficultyLevel,
    tags
  };
}

function finalizeSlimLuoguBank(rows: SlimLuoguProblem[]): SlimLuoguProblem[] {
  const byPid = new Map<string, SlimLuoguProblem>();
  for (const row of rows) {
    byPid.set(row.pid, row);
  }
  return [...byPid.values()].sort((a, b) => a.difficulty - b.difficulty || a.pid.localeCompare(b.pid));
}

function pushNdjsonLine(line: string, out: SlimLuoguProblem[]): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const normalized = normalizeSlimLuoguProblem(JSON.parse(trimmed));
    if (normalized) out.push(normalized);
  } catch {
    // 跳过损坏的单行，避免影响其余题库数据。
  }
}

export function slimLuoguNdjsonToBank(ndjsonText: string): SlimLuoguProblem[] {
  const rows: SlimLuoguProblem[] = [];
  let start = 0;
  while (start <= ndjsonText.length) {
    const end = ndjsonText.indexOf("\n", start);
    if (end === -1) {
      pushNdjsonLine(ndjsonText.slice(start), rows);
      break;
    }
    pushNdjsonLine(ndjsonText.slice(start, end), rows);
    start = end + 1;
  }
  return finalizeSlimLuoguBank(rows);
}

export function parseSlimLuoguBank(input: unknown): SlimLuoguProblem[] {
  const data = typeof input === "string" ? JSON.parse(input) : input;
  if (!Array.isArray(data)) throw new Error("洛谷题库格式无效：应为精简 JSON 数组");
  const rows: SlimLuoguProblem[] = [];
  for (const item of data) {
    const normalized = normalizeSlimLuoguProblem(item);
    if (normalized) rows.push(normalized);
  }
  return finalizeSlimLuoguBank(rows);
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export async function slimLuoguNdjsonStream(stream: ReadableStream<Uint8Array>): Promise<SlimLuoguProblem[]> {
  const rawReader = stream.getReader();
  const prefixChunks: Uint8Array[] = [];
  let prefixLength = 0;
  let reachedEnd = false;

  while (prefixLength < 2) {
    const { done, value } = await rawReader.read();
    if (done) {
      reachedEnd = true;
      break;
    }
    if (value.byteLength > 0) {
      prefixChunks.push(value);
      prefixLength += value.byteLength;
    }
  }

  const prefix = concatUint8Arrays(prefixChunks);
  if (prefix.byteLength === 0) return [];
  const isGzip = prefix.byteLength >= 2 && prefix[0] === 0x1f && prefix[1] === 0x8b;

  const replayStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(prefix);
      if (reachedEnd) controller.close();
    },
    async pull(controller) {
      try {
        while (true) {
          const { done, value } = await rawReader.read();
          if (done) {
            controller.close();
            return;
          }
          if (value.byteLength > 0) {
            controller.enqueue(value);
            return;
          }
        }
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      return rawReader.cancel(reason);
    }
  });

  const decodedStream = (isGzip
    ? replayStream.pipeThrough(new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>)
    : replayStream).pipeThrough(new TextDecoderStream("utf-8") as unknown as TransformStream<Uint8Array, string>);

  const textReader = decodedStream.getReader();
  const rows: SlimLuoguProblem[] = [];
  let carry = "";

  while (true) {
    const { done, value } = await textReader.read();
    if (done) break;
    carry += value;
    let newlineIndex = carry.indexOf("\n");
    while (newlineIndex !== -1) {
      pushNdjsonLine(carry.slice(0, newlineIndex), rows);
      carry = carry.slice(newlineIndex + 1);
      newlineIndex = carry.indexOf("\n");
    }
  }
  pushNdjsonLine(carry, rows);
  return finalizeSlimLuoguBank(rows);
}
