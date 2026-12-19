import type { Problem, Team } from "./types";

export type TaggedProblem = { pid: string; title: string; difficulty: number; tags?: string[] };
export type TagDraw = Record<string, TaggedProblem>;
type Slot = { difficulty?: number; tags: string[]; weight: number };

const tagKey = (tag: string) => tag.trim().toLowerCase();

export function tagCatalog(bank: TaggedProblem[], difficulty?: number) {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const problem of bank) {
    if (difficulty && problem.difficulty !== difficulty) continue;
    const seen = new Set<string>();
    for (const tag of problem.tags ?? []) {
      const key = tagKey(tag);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const entry = counts.get(key) ?? { tag: tag.trim(), count: 0 };
      entry.count++;
      counts.set(key, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

// Each slot has a seeded preference list. Reassign earlier matches when several
// slots compete for a rare problem, keeping one distinct PID per slot.
export function drawSlots<T extends TaggedProblem>(slots: Slot[], bank: T[], seed: string, reserved: ReadonlySet<string> = new Set()): T[] {
  const options = slots.map((slot, index) => {
    const tags = new Set(slot.tags.map(tagKey).filter(Boolean));
    const pool = bank.filter(item => (!slot.difficulty || item.difficulty === slot.difficulty)
      && (!tags.size || item.tags?.some(tag => tags.has(tagKey(tag)))));
    return seededSample(pool, pool.length, `${seed}:slot:${index}`).filter(p => !reserved.has(p.pid));
  });
  const owners = new Map<string, number>();
  const result: T[] = [];
  const assign = (index: number, visited: Set<string>): boolean => {
    for (const item of options[index]) {
      if (visited.has(item.pid)) continue;
      visited.add(item.pid);
      const owner = owners.get(item.pid);
      if (owner !== undefined && !assign(owner, visited)) continue;
      owners.set(item.pid, index);
      result[index] = item;
      return true;
    }
    return false;
  };
  const order = slots.map((_, i) => i).sort((a, b) =>
    options[a].length - options[b].length || slots[b].weight - slots[a].weight || a - b);
  for (const index of order) {
    if (assign(index, new Set())) continue;
    const slot = slots[index];
    throw new Error(`第 ${index + 1} 个随机题位没有可分配的题目（${slot.difficulty ? "难度 " + slot.difficulty : "任意难度"}，${slot.tags.join(" / ") || "全 Tag"}）。请更换标签或减少同类题位。`);
  }
  return result;
}

export function resolveTagVote(problems: Problem[], team: Team, picks: Record<string, string[]>, bank: TaggedProblem[], roomId: string): TagDraw {
  const selected = problems.filter(p => p.chosenBy?.team === team && !p.chosenBy.skipped);
  if (!picks || typeof picks !== "object" || Array.isArray(picks)
      || !selected.length || Object.keys(picks).length !== selected.length
      || selected.some(p => !Object.prototype.hasOwnProperty.call(picks, p.pid)
        || !Array.isArray(picks[p.pid]) || !picks[p.pid].every(t => typeof t === "string" && t.trim()))) {
    throw new Error("请为本队的每个题位提交标签，可留空。");
  }
  const redraw = selected.filter(p => picks[p.pid].length);
  const fixed = new Set(problems.filter(p => !redraw.includes(p) && (p.platform ?? "luogu") === "luogu").map(p => p.pid));
  const matches = drawSlots(redraw.map(p => ({ difficulty: p.difficulty, tags: picks[p.pid], weight: p.score })),
    bank, `${roomId}:${team}`, fixed);
  return Object.fromEntries(redraw.map((p, i) => {
    const { pid, title, difficulty, tags } = matches[i];
    return [p.pid, { pid, title, difficulty, tags: tags ?? [] }];
  }));
}

export const seededSample = <T>(items: T[], count: number, seed: string): T[] => {
  const rng = seeded(seed);
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy.slice(0, count);
};
const seeded = (seed: string) => {
  let hash = 2166136261;
  for (const char of seed) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return () => {
    hash += 0x6d2b79f5;
    let value = hash;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};
