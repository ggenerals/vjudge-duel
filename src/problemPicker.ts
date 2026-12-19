import slotBankUrl from "../bank_luogu_slim.json?url";
import { LUOGU_BANK_FORMAT, parseSlimLuoguBank, slimLuoguNdjsonToBank } from "./luoguBank";
import { drawSlots, seededSample, tagCatalog } from "./tagDraw";
import { inflate } from "pako";
import type { Problem } from "./types";

export type DifficultyLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type ProblemPlatform = "luogu" | "codeforces" | "atcoder";
export type PlatformRatios = Record<ProblemPlatform, number>;
type BankItem = { pid: string; title: string; difficulty: DifficultyLevel; platform: ProblemPlatform; tags?: string[] };
export type { BankItem };
type Progress = (platform: ProblemPlatform, percent: number, status: string) => void;

/**
 * 单个题位的抽取规格。
 *
 * - difficulty：该题的目标难度（必填，不再有"房间难度区间"这一层）
 * - tags：要求的洛谷 tag；空数组表示**不限标签（全 Tag）**
 * - weight：权重，越高该题分值越高
 * - pinnedPid / pinnedPlatform：钦定题目，填了就完全跳过随机抽取
 *
 * tagMode 已固定为 "any"：
 *   "全部满足"在多人对局里没有意义——每个人各选一个标签，
 *   合起来必然是"命中其中之一"，用 all 会让候选集变成空集。
 */
export type ProblemSlot = {
  difficulty?: DifficultyLevel;
  tags: string[];
  tagMode: "any";
  weight: number;
  /** 钦定的题号，例如 P1001 / CF1234A / abc300_a */
  pinnedPid?: string;
  /** 钦定题目所属平台，缺省按题号推断 */
  pinnedPlatform?: ProblemPlatform;
  /**
   * Choose tag 模式：这道题归哪一队投标签。
   * skipped = true 表示这道题不参与标签投票（照常按难度随机抽）。
   */
  chosenBy?: { team: "red" | "blue"; tags: string[]; skipped?: boolean };
};

/** "Choose tag" 特殊模式：双方各自为一半题目钦定标签。 */
export type ChooseTagVote = {
  /** 难度 → 该难度下每一项要选几个标签 */
  selections: Record<string, string[]>;
  /** 谁选的（玩家 id），用于展示与去重 */
  actorId: string;
};

const cacheAge = 30 * 24 * 60 * 60 * 1000;
const platforms: ProblemPlatform[] = ["luogu", "codeforces", "atcoder"];
const memoryBanks = new Map<ProblemPlatform, BankItem[]>();
const sources: Record<ProblemPlatform, string> = {
  luogu: `/api/problem-bank/luogu?format=${LUOGU_BANK_FORMAT}`,
  codeforces: "/api/problem-bank/codeforces",
  atcoder: "/api/problem-bank/atcoder"
};
const labels: Record<ProblemPlatform, string> = {
  luogu: "洛谷",
  codeforces: "Codeforces",
  atcoder: "AtCoder"
};

export const difficultyMeta: Array<{ value: DifficultyLevel; label: string; short: string; color: string; colorName: string }> = [
  { value: 1, label: "入门", short: "入门", color: "#FE4C61", colorName: "红" },
  { value: 2, label: "普及-", short: "普及-", color: "#F39C11", colorName: "橙" },
  { value: 3, label: "普及", short: "普及", color: "#FFC116", colorName: "黄" },
  { value: 4, label: "普及+/提高-", short: "普及+/提高-", color: "#52C41A", colorName: "绿" },
  { value: 5, label: "提高", short: "提高", color: "#13C2C2", colorName: "青" },
  { value: 6, label: "提高+/省选-", short: "提高+/省选-", color: "#3498DB", colorName: "蓝" },
  { value: 7, label: "省选/NOI-", short: "省选/NOI-", color: "#9D3DCF", colorName: "紫" },
  { value: 8, label: "NOI/NOI+/CTS", short: "NOI/NOI+/CTS", color: "#0E1D69", colorName: "黑" }
];

// 默认只用洛谷。
// CF/AT 的难度是由 rating 折算的，与洛谷官方 1-8 级不是同一标尺，
// 混抽会破坏"按难度出题"的语义，且要多下载两份外站题库。
// 想用 CF/AT，可以手动勾选，或者在题位里"钦定题号"精确指定。
export const defaultRatios: PlatformRatios = { luogu: 2, codeforces: 0, atcoder: 0 };
export const platformLabel = (platform: ProblemPlatform): string => labels[platform];

export const parseCustomProblems = (input: string): Problem[] => {
  const seen = new Set<string>();
  return input.split(/[\s,，]+/).flatMap((raw, index) => {
    const value = decodeCustomToken(raw.trim()).replace(/^https?:\/\/vjudge\.net\/problem\//i, "");
    let platform: ProblemPlatform;
    let pid: string;
    if (/^(?:洛谷|luogu|lg)-/i.test(value)) {
      platform = "luogu";
      pid = value.replace(/^(?:洛谷|luogu|lg)-/i, "");
    } else if (/^(?:codeforces|cf)-/i.test(value)) {
      platform = "codeforces";
      pid = value.replace(/^(?:codeforces|cf)-/i, "");
    } else if (/^(?:atcoder|at)-/i.test(value)) {
      platform = "atcoder";
      pid = value.replace(/^(?:atcoder|at)-/i, "");
    } else if (/^AT_[a-z]+\d+_[a-z0-9]+$/i.test(value)) {
      platform = "atcoder";
      pid = value.slice(3);
    } else if (/^CF\d+[A-Z][A-Z0-9]*$/i.test(value)) {
      platform = "codeforces";
      pid = value.slice(2);
    } else if (/^[BPTU]\d+$/i.test(value)) {
      platform = "luogu";
      pid = value;
    } else {
      return [];
    }
    const key = `${platform}:${pid.toLowerCase()}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ pid, platform, title: pid, score: 100 + index * 50 }];
  });
};

const decodeCustomToken = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const pickProblems = async (
  count: number,
  seed: string,
  low: DifficultyLevel,
  high: DifficultyLevel,
  ratios: PlatformRatios,
  progress: Progress,
  luoguDirectConfirm?: () => Promise<boolean>
): Promise<Problem[]> => {
  const requested = normalizedRatios(ratios);
  if (!platforms.some((platform) => requested[platform] > 0)) throw new Error("请至少启用一个 OJ");

  // 默认只从洛谷抽题。
  //
  // 原因：CF/AT 的难度是从 rating 折算成 1-8 级的（cfDifficulty/atDifficulty），
  // 与洛谷官方难度不是同一套标尺，混在一起按"难度"抽题会抽到名不副实的题；
  // 而且为了按比例抽题还要额外下载两份外站题库，纯属浪费。
  // 若用户显式关掉洛谷、只开 CF/AT，则尊重其选择。
  const luoguEnabled = requested.luogu > 0;
  const activePlatforms: ProblemPlatform[] = luoguEnabled
    ? ["luogu"]
    : platforms.filter((platform) => requested[platform] > 0);

  // 只加载实际会用到的题库，省掉另外两份的下载
  const banks = await Promise.all(
    platforms.map((platform) => activePlatforms.includes(platform)
      ? loadBank(platform, progress, luoguDirectConfirm)
      : Promise.resolve<BankItem[]>([]))
  );

  const activeRatios = Object.fromEntries(
    platforms.map((platform) => [platform, activePlatforms.includes(platform) ? requested[platform] : 0])
  ) as PlatformRatios;
  const quotas = distribute(count, activeRatios);
  const minimum = Math.min(low, high) as DifficultyLevel;
  const maximum = Math.max(low, high) as DifficultyLevel;
  const all: BankItem[] = [];

  for (let index = 0; index < platforms.length; index += 1) {
    const platform = platforms[index];
    if (!activePlatforms.includes(platform)) continue;
    const bank = banks[index].filter((item) => item.difficulty >= minimum && item.difficulty <= maximum);
    all.push(...balancedDifficultySample(bank, Math.min(quotas[platform], bank.length), minimum, maximum, `${seed}:${platform}`));
  }

  if (all.length < count) {
    const used = new Set(all.map((item) => `${item.platform}:${item.pid}`));
    const fallback = banks.flatMap((bank) => bank)
      .filter((item) => item.difficulty >= minimum && item.difficulty <= maximum && !used.has(`${item.platform}:${item.pid}`));
    all.push(...balancedDifficultySample(fallback, count - all.length, minimum, maximum, `${seed}:fill`));
  }

  if (all.length < count) throw new Error(`所选难度范围内只有 ${all.length} 道可用题目（需要 ${count} 道）`);
  return seededSample(all, count, `${seed}:order`).map((item, index) => ({ ...item, score: 100 + index * 50 }));
};

// ── 按题位抽取（支持每个位置的 tag / 难度 / 权重）──────────────────────────────

/** 给题目分数：位置越靠后分值越高，名次即基础分 100 + 50*i。 */
export const scoreForSlotIndex = (index: number): number => 100 + index * 50;

/**
 * 「Choose tag」特殊模式的题位生成。
 *
 * 规则：
 *   1. 每个难度下，双方各负责一半题目；
 *   2. 标签固定「任一」模式，开局后由双方在 60 秒内投票决定；
 *   3. **只有当总题数为奇数时，第 1 题才不参与投票**（凑成偶数以便均分）。
 *      总题数是偶数时，所有题都参与——「青青青蓝蓝紫」6 题全部参与；
 *      「青青青蓝蓝紫紫」7 题则第一个青不参与，剩下 6 题红蓝各 3。
 *
 * 所以红蓝负责的题目数量**永远相等**，不会出现一队比另一队多一题的情况。
 */
export const buildChooseTagSlots = (
  difficulties: DifficultyLevel[]
): ProblemSlot[] => {
  const counter = new Map<DifficultyLevel, number>();
  for (const level of difficulties) counter.set(level, (counter.get(level) ?? 0) + 1);

  const levels = [...counter.keys()].sort((a, b) => a - b);
  const slots: ProblemSlot[] = [];
  let weight = 1;
  let emitted = 0;
  // 只有总数为奇数时才跳过第一题
  const needSkip = difficulties.length % 2 === 1;

  for (const level of levels) {
    const count = counter.get(level) ?? 0;
    for (let i = 0; i < count; i += 1) {
      const skipped = needSkip && emitted === 0;
      // 参与投票的题目按红蓝交替分配；被跳过的那一题保留红方名义但不参与
      const participatingIndex = needSkip ? emitted - 1 : emitted;
      const team: "red" | "blue" = participatingIndex % 2 === 0 ? "red" : "blue";
      slots.push({
        difficulty: level,
        tags: [],
        tagMode: "any" as const,
        weight,
        chosenBy: { team, tags: [], skipped }
      });
      emitted += 1;
    }
    weight += 1;
  }
  return slots;
};

/**
 * 校验 Choose tag 模式的题目配置。
 *
 * 现在只要求至少一道题：
 *   - 总数为偶数 → 全部参与，红蓝各半
 *   - 总数为奇数 → 第 1 题不参与，剩下偶数题红蓝各半
 * 两种情况下红蓝负责的题数都严格相等，所以不再限制"每难度必须偶数"。
 */
export const validateChooseTagConfig = (difficulties: DifficultyLevel[]): string | null => {
  if (!difficulties.length) return "请至少选择一种难度（每种难度填 2 题起）";
  if (difficulties.length < 2) return "Choose tag 模式至少需要 2 道题";
  if (difficulties.length > 21) return `题目数量不能超过 21 道（当前 ${difficulties.length} 道）`;
  return null;
};

/**
 * 推荐模式的题位生成。
 *
 * 只给定一串难度（如「青青青蓝蓝紫紫」），其余全自动：
 *  - 权重按 RECOMMENDED_WEIGHTS 查表（1.5 / 1.5 / 1.5 / 2.5 / 2.5 / 4 / 4）
 *  - 标签全部留空 = 全 Tag（不限制标签）
 *  - 不钦定任何题目
 *
 * 相比手动模式，用户只需要回答"我想要什么难度的题"，不用逐题配权重和标签。
 */
export const buildRecommendedSlots = (levels: DifficultyLevel[]): ProblemSlot[] =>
  levels.map((level) => ({
    difficulty: level,
    tags: [],
    tagMode: "any" as const,
    weight: RECOMMENDED_WEIGHTS[level] ?? 1
  }));

/**
 * 推荐模式的难度 → 权重对照表。
 *
 * 公式：weight = 1.5 × 1.6^(难度-5)，再取整到 0.5。
 * 含义是"难度每升一级，分值重要度约 ×1.6"，符合 OI 题目难度的常见体感。
 *
 *   红(1) 0.5   橙(2) 0.5   黄(3) 0.5   绿(4) 1
 *   青(5) 1.5   蓝(6) 2.5   紫(7) 4     黑(8) 6
 *
 * 例：青青青蓝蓝紫紫 → 1.5 1.5 1.5 2.5 2.5 4 4
 */
export const RECOMMENDED_WEIGHTS: Record<DifficultyLevel, number> = {
  1: 0.5,
  2: 0.5,
  3: 0.5,
  4: 1,
  5: 1.5,
  6: 2.5,
  7: 4,
  8: 6
};

/** 难度单字 → 等级，用于快速输入（青 = 5）。 */
const DIFFICULTY_BY_CHAR: Record<string, DifficultyLevel> = {
  红: 1, 橙: 2, 黄: 3, 绿: 4, 青: 5, 蓝: 6, 紫: 7, 黑: 8
};

/**
 * 解析推荐模式的难度输入。
 *
 * 支持三种写法，可混用：
 *   - 中文单字连写：「青青青蓝蓝紫紫」
 *   - 数字（逗号/空格分隔）：「5,5,5,6,6,7,7」或「5 5 5 6 6 7 7」
 *   - 难度名：「提高 提高 提高 提高+ ...」（可选，不常用）
 *
 * 解析失败时返回错误说明，由调用方提示用户。
 */
export const parseDifficultySequence = (input: string): { levels: DifficultyLevel[]; error?: string } => {
  const text = input.trim();
  if (!text) return { levels: [], error: "请填写难度序列" };

  const levels: DifficultyLevel[] = [];
  const invalid: string[] = [];

  // 先按空白/逗号切分成 token，再逐个解析
  const tokens = text.split(/[\s,，、]+/).filter(Boolean);
  for (const token of tokens) {
    // 纯数字
    if (/^\d+$/.test(token)) {
      const n = Number(token);
      if (n >= 1 && n <= 8) {
        levels.push(n as DifficultyLevel);
      } else {
        invalid.push(token);
      }
      continue;
    }
    // 中文单字连写，如「青青青蓝蓝紫紫」
    let matched = true;
    for (const ch of token) {
      const level = DIFFICULTY_BY_CHAR[ch];
      if (!level) { matched = false; break; }
      levels.push(level);
    }
    if (!matched) invalid.push(token);
  }

  if (invalid.length) {
    return {
      levels: [],
      error: `无法识别的写法：${invalid.join("、")}（可用「青青青蓝蓝紫紫」或「5,5,5,6,6,7」）`
    };
  }
  if (!levels.length) return { levels: [], error: "请填写难度序列" };
  return { levels };
};

/** 把难度序列转成推荐模式的分值序列（供预览展示）。 */
export const recommendedScoresOf = (levels: DifficultyLevel[]): number[] =>
  weightedScores(levels.map((level) => RECOMMENDED_WEIGHTS[level] ?? 1));

/**
 * 按题位抽取题目。
 *
 * 每个题位独立设置难度和标签，候选最少的题位优先分配。
 *
 * 不再有"房间难度区间"参数：难度完全由各题位自己决定。
 * 标签为空 = 不限标签（全 Tag）。
 */
export const pickProblemsBySlots = async (
  slots: ProblemSlot[],
  seed: string,
  progress: Progress,
  luoguDirectConfirm?: () => Promise<boolean>
): Promise<Problem[]> => {
  if (!slots.length) throw new Error("至少需要 1 个题位");

  const bank = await loadSlotBank();
  progress("luogu", 100, `${bank.length.toLocaleString()} 题 · 随附题库`);
  const picked = new Map<number, BankItem>();
  const reserved = new Set<string>();
  for (const [index, slot] of slots.entries()) {
    const pid = slot.pinnedPid?.trim();
    if (!pid) continue;
    const platform = slot.pinnedPlatform ?? inferPlatformFromPid(pid);
    const hit = (platform === "luogu" && bank.find(p => p.pid.toLowerCase() === pid.toLowerCase()))
      || await findBankProblem(pid, platform, progress, luoguDirectConfirm);
    if (!hit) throw new Error(`题库中找不到钦定题目 ${pid}`);
    const key = `${platform}:${hit.pid.toLowerCase()}`;
    if (reserved.has(key)) throw new Error(`题目 ${pid} 被重复钦定，请调整第 ${index + 1} 个题位。`);
    reserved.add(key);
    picked.set(index, hit);
  }
  const open = slots.map((slot, index) => ({ slot, index })).filter(({ index }) => !picked.has(index));
  const matches = drawSlots(open.map(({ slot }) => slot), bank.filter(p => !reserved.has(`luogu:${p.pid.toLowerCase()}`)), seed);
  open.forEach(({ index }, i) => picked.set(index, matches[i]));

  // 按题位顺序落位，分数递增
  return slots.map((slot, index) => {
    const item = picked.get(index)!;
    return {
      pid: item.pid,
      platform: item.platform,
      title: item.title,
      difficulty: item.difficulty,
      score: scoreForSlotIndex(index),
      ...(!slot.pinnedPid?.trim() && slot.tags.length ? { requiredTags: [...slot.tags] } : {}),
      ...(item.tags && item.tags.length ? { tags: item.tags } : {}),
      // Choose tag：把归属信息带到题目上，供开局后的投票阶段使用
      ...(slot.chosenBy ? { chosenBy: { ...slot.chosenBy, tags: [...slot.chosenBy.tags] } } : {})
    } as Problem;
  });
};

/**
 * 按题位权重分配分值。
 *
 * 规则：
 *  - 权重全等 → 所有题目**同分**（不再按位置递增）。
 *    因为权重就是"这题有多重要"的唯一表达，权重相同就意味着分值应当相同。
 *    像 Choose tag 模式里同一难度的红蓝两题，权重都是 1，必须同分才公平。
 *  - 权重有差异 → 按权重的名次给分：相同权重并列同一分值，权重越高分越高。
 */
export const weightedScores = (weights: number[], base = 100, step = 50): number[] => {
  const clean = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
  const distinct = [...new Set(clean)].sort((a, b) => a - b);
  return clean.map((w) => base + distinct.indexOf(w) * step);
};

const difficultyNameOf = (level: number): string =>
  difficultyMeta.find((item) => item.value === Number(level))?.short ?? String(level);

/** 从题号推断平台：P/B/T/U 开头是洛谷，CF 前缀或 数字+字母 是 Codeforces，其余按洛谷处理。 */
export const inferPlatformFromPid = (pid: string): ProblemPlatform => {
  const value = pid.trim();
  if (/^CF\d+[A-Za-z]\d*$/i.test(value)) return "codeforces";
  if (/^(?:AT_)?[a-z]+[0-9]+_[a-z0-9]+$/i.test(value)) return "atcoder";
  if (/^[BPTU]\d+$/i.test(value)) return "luogu";
  if (/^\d+[A-Z]\d*$/.test(value)) return "codeforces";
  return "luogu";
};

/**
 * 在题库里按题号/标题搜索题目，供 UI 的"钦定题目"选择器使用。
 * 支持题号精确匹配、题号前缀匹配，也支持标题关键词（不区分大小写）。
 */
export const searchBankProblems = async (
  keyword: string,
  platform: ProblemPlatform = "luogu",
  limit = 30,
  progress: Progress = () => undefined,
  luoguDirectConfirm?: () => Promise<boolean>
): Promise<BankItem[]> => {
  const bank = await loadBank(platform, progress, luoguDirectConfirm);
  const query = keyword.trim().toLowerCase();
  if (!query) {
    return [...bank]
      .sort((a, b) => a.pid.localeCompare(b.pid, undefined, { numeric: true }))
      .slice(0, limit);
  }
  const exact: BankItem[] = [];
  const prefix: BankItem[] = [];
  const byTitle: BankItem[] = [];
  for (const item of bank) {
    const pid = item.pid.toLowerCase();
    if (pid === query) exact.push(item);
    else if (pid.startsWith(query)) prefix.push(item);
    else if (item.title.toLowerCase().includes(query)) byTitle.push(item);
    if (exact.length + prefix.length + byTitle.length > limit * 6) break;
  }
  // 标题命中优先按难度升序，避免一搜关键词全是难题
  byTitle.sort((a, b) => a.difficulty - b.difficulty || a.pid.localeCompare(b.pid, undefined, { numeric: true }));
  return [...exact, ...prefix, ...byTitle].slice(0, limit);
};

/**
 * 跨平台搜索：先按关键词推断可能的目标平台，再在所有已启用平台里找。
 * 用于"钦定题目"搜索框——用户输入 CF1234A 时应去 Codeforces 库找，而不是洛谷库。
 */
export const searchAllPlatformProblems = async (
  keyword: string,
  enabledPlatforms: ProblemPlatform[],
  limit = 30,
  progress: Progress = () => undefined,
  luoguDirectConfirm?: () => Promise<boolean>
): Promise<BankItem[]> => {
  const query = keyword.trim().toLowerCase();
  const guessed = query ? inferPlatformFromPid(keyword) : "luogu";
  // 猜测的平台优先，其余按顺序补齐
  const order: ProblemPlatform[] = [
    ...(enabledPlatforms.includes(guessed) ? [guessed] : []),
    ...enabledPlatforms.filter((platform) => platform !== guessed)
  ];
  const merged: BankItem[] = [];
  const seen = new Set<string>();
  for (const platform of order) {
    if (merged.length >= limit) break;
    let items: BankItem[] = [];
    try {
      items = await searchBankProblems(keyword, platform, limit, progress, luoguDirectConfirm);
    } catch {
      continue; // 某个平台题库不可用时跳过，不影响其它平台
    }
    for (const item of items) {
      const key = `${item.platform}:${item.pid}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= limit) break;
    }
  }
  return merged;
};

/** 按题号精确定位一道题（用于"钦定"校验）。 */
export const findBankProblem = async (
  pid: string,
  platform?: ProblemPlatform,
  progress: Progress = () => undefined,
  luoguDirectConfirm?: () => Promise<boolean>
): Promise<BankItem | undefined> => {
  const target = pid.trim().toLowerCase();
  if (!target) return undefined;
  const resolved = platform ?? inferPlatformFromPid(pid);
  const bank = await loadBank(resolved, progress, luoguDirectConfirm);
  return bank.find((item) => item.pid.toLowerCase() === target);
};

let slotBank: Promise<BankItem[]> | undefined;
export function loadSlotBank(): Promise<BankItem[]> {
  return slotBank ??= fetch(slotBankUrl).then(async response => {
    if (!response.ok) throw new Error("随附题库加载失败，请重试");
    const rows = parseSlimLuoguBank(await response.json());
    return rows.map(row => ({ ...row, platform: "luogu" as const }));
  }).catch(error => {
    slotBank = undefined;
    throw error;
  });
}

export const bankTagCatalog = async (difficulty?: number) => tagCatalog(await loadSlotBank(), difficulty);

export const pickReplacementProblem = async (
  current: Problem,
  usedProblems: Problem[],
  seed: string,
  minimumDifficulty?: DifficultyLevel,
  progress: Progress = () => undefined,
  luoguDirectConfirm?: () => Promise<boolean>
): Promise<Problem> => {
  const platform = current.platform ?? "luogu";
  const requiredTags = current.requiredTags ?? current.chosenBy?.tags ?? [];
  const bank = platform === "luogu" && requiredTags.length
    ? await loadSlotBank()
    : await loadBank(platform, progress, luoguDirectConfirm);
  const source = typeof current.difficulty === "number"
    ? current
    : bank.find((item) => item.pid.toLowerCase() === current.pid.toLowerCase());
  if (!source?.difficulty) throw new Error(`题库中没有 ${current.pid} 的难度数据`);

  // 换题必须【同难度替换】。
  //
  // 旧实现会选 source.difficulty - 1（低一级），理由是"这题被换掉说明太难"。
  // 但比赛看板上的分数是按难度位置排定的：换入一道更简单的题会让整场难度分布下移，
  // 配合当年 sortProblemsByDifficulty 的重新计分，导致分数与胜利线整体漂移。
  // 现在分数已锚定，再把难度也钉死，换题就只是"换一道等价难度的题"。
  const targetDifficulty = Math.max(1, Math.min(8, source.difficulty)) as DifficultyLevel;
  const used = new Set(usedProblems.map((item) => `${item.platform ?? "luogu"}:${item.pid}`.toLowerCase()));
  const excludeKey = `${platform}:${current.pid}`.toLowerCase();
  const matches = (item: BankItem): boolean =>
    item.difficulty === targetDifficulty
    && (!requiredTags.length || item.tags?.some(tag => requiredTags.some(t => t.trim().toLowerCase() === tag.toLowerCase())) === true)
    && !used.has(`${item.platform}:${item.pid}`.toLowerCase())
    && `${item.platform}:${item.pid}`.toLowerCase() !== excludeKey;

  const candidates = bank.filter(matches);
  const replacement = seededSample(candidates, 1, `${seed}:${current.pid}:${targetDifficulty}`)[0];
  if (!replacement) throw new Error(`${platformLabel(platform)} 没有可用的同难度题目（难度 ${targetDifficulty}${requiredTags.length ? "，标签 " + requiredTags.join(" / ") : ""}）`);
  // 分数沿用被替换题目的分数（锚定），保持看板一致。
  return { ...replacement, score: current.score, ...(requiredTags.length ? { requiredTags } : {}) };
};

export const cachedProblemCount = (): number =>
  platforms.reduce((sum, platform) => sum + (memoryBanks.get(platform)?.length ?? readCache(platform)?.items.length ?? 0), 0);

// 洛谷开放平台题库直链（绕过 Cloudflare 代理）：Cloudflare 下载失败或超时时的备选来源。
const LUOGU_DIRECT_URL = "https://cdn.luogu.com.cn/problemset-open/latest.ndjson.gz";

const loadBank = async (
  platform: ProblemPlatform,
  progress: Progress,
  luoguDirectConfirm?: () => Promise<boolean>
): Promise<BankItem[]> => {
  const memory = memoryBanks.get(platform);
  if (memory) {
    progress(platform, 100, `${memory.length.toLocaleString()} 题 · 内存缓存`);
    return memory;
  }
  const cached = readCache(platform);
  if (cached && Date.now() - cached.savedAt < cacheAge) {
    memoryBanks.set(platform, cached.items);
    progress(platform, 100, `${cached.items.length.toLocaleString()} 题 · 本地缓存`);
    return cached.items;
  }

  // 洛谷题库较大：默认走 Cloudflare 代理；若下载失败或超过 60s，询问用户是否直接从
  // 洛谷开放平台下载（绕过 Cloudflare）。其余平台仍用 5 分钟兜底超时。
  const timeoutMs = platform === "luogu" ? 60_000 : 300_000;
  const fetchRaw = async (url: string, label: string, requireSlimHeader = false): Promise<Uint8Array | null> => {
    try {
      progress(platform, 3, `正在连接 ${label}`);
      let response = await fetch(url, { cache: "default", signal: AbortSignal.timeout(timeoutMs) });
      if (requireSlimHeader && response.ok && response.headers.get("x-duel-bank-format") !== LUOGU_BANK_FORMAT) {
        response = await fetch(url, { cache: "reload", signal: AbortSignal.timeout(timeoutMs) });
      }
      if (!response.ok) {
        progress(platform, 0, `${label} 下载失败 (${response.status})`);
        return null;
      }
      if (requireSlimHeader && response.headers.get("x-duel-bank-format") !== LUOGU_BANK_FORMAT) {
        progress(platform, 0, `${label} 题库格式不匹配`);
        return null;
      }
      return await readWithProgress(response, (percent) => progress(platform, percent, `${label} 下载 ${percent}%`));
    } catch {
      progress(platform, 0, `${label} 下载失败或超时`);
      return null;
    }
  };

  let usedDirectLuogu = false;
  let raw = await fetchRaw(sources[platform], `${labels[platform]}（Cloudflare）`, platform === "luogu");
  if (!raw && platform === "luogu" && luoguDirectConfirm) {
    const useDirect = await luoguDirectConfirm();
    if (useDirect) {
      raw = await fetchRaw(LUOGU_DIRECT_URL, "洛谷开放平台", false);
      usedDirectLuogu = Boolean(raw);
    }
  }
  if (!raw) {
    throw new Error(
      platform === "luogu"
        ? "洛谷题库下载失败，可检查网络后重试，或在弹窗中选择从洛谷开放平台直接下载"
        : `${labels[platform]} 题库下载失败`
    );
  }

  progress(platform, 86, "正在解压与解析");
  const text = raw[0] === 0x1f && raw[1] === 0x8b ? inflate(raw, { toText: true }) : new TextDecoder().decode(raw);
  const items = platform === "luogu"
    ? (usedDirectLuogu ? slimLuoguNdjsonToBank(text) : parseSlimLuoguBank(text)).map((row) => ({ ...row, platform }))
    : parseBank(platform, text);
  if (!items.length) throw new Error(`${labels[platform]} 题库没有可用难度数据`);
  memoryBanks.set(platform, items);
  writeCache(platform, items);
  progress(platform, 100, `${items.length.toLocaleString()} 题 · 已就绪`);
  return items;
};

const readWithProgress = async (response: Response, update: (percent: number) => void): Promise<Uint8Array> => {
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const total = Number(response.headers.get("content-length") || 0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    update(total ? Math.min(82, 5 + Math.round(loaded / total * 77)) : Math.min(82, 5 + chunks.length));
  }
  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
};

const parseBank = (platform: ProblemPlatform, text: string): BankItem[] => {
  if (platform === "luogu") {
    return parseSlimLuoguBank(text).map((row) => ({ ...row, platform }));
  }

  const data = JSON.parse(text) as { result?: { problems?: Array<{ contestId?: number; index?: string; name?: string; rating?: number }> }; [key: string]: unknown };
  if (platform === "codeforces") {
    return (data.result?.problems ?? []).flatMap((problem) =>
      problem.contestId && problem.index && problem.name && typeof problem.rating === "number"
        ? [{ pid: `${problem.contestId}${problem.index}`, title: problem.name, difficulty: cfDifficulty(problem.rating), platform }]
        : []
    );
  }
  return Object.entries(data).flatMap(([pid, model]) => {
    const difficulty = (model as { difficulty?: unknown } | null)?.difficulty;
    return typeof difficulty === "number" ? [{ pid, title: pid, difficulty: atDifficulty(difficulty), platform }] : [];
  });
};

const cfDifficulty = (rating: number): DifficultyLevel => rating <= 800 ? 1 : rating <= 1200 ? 2 : rating <= 1600 ? 3 : rating <= 1900 ? 4 : rating <= 2200 ? 5 : rating <= 2500 ? 6 : rating <= 2800 ? 7 : 8;
const atDifficulty = (rating: number): DifficultyLevel => rating <= 400 ? 1 : rating <= 800 ? 2 : rating <= 1200 ? 3 : rating <= 1700 ? 4 : rating <= 2100 ? 5 : rating <= 2400 ? 6 : rating <= 2800 ? 7 : 8;
const normalizedRatios = (ratios: PlatformRatios): PlatformRatios => Object.fromEntries(platforms.map((platform) => [platform, Math.max(0, Math.floor(ratios[platform] || 0))])) as PlatformRatios;
const distribute = (count: number, ratios: PlatformRatios): PlatformRatios => {
  const total = platforms.reduce((sum, platform) => sum + ratios[platform], 0);
  const result = Object.fromEntries(platforms.map((platform) => [platform, total ? Math.floor(count * ratios[platform] / total) : 0])) as PlatformRatios;
  let remaining = count - platforms.reduce((sum, platform) => sum + result[platform], 0);
  for (const platform of [...platforms].sort((a, b) => ratios[b] - ratios[a])) {
    if (!remaining) break;
    if (ratios[platform] > 0) {
      result[platform] += 1;
      remaining -= 1;
    }
  }
  return result;
};

const cacheKey = (platform: ProblemPlatform): string =>
  platform === "luogu" ? `vjudge-duel.problem-bank.luogu.${LUOGU_BANK_FORMAT}` : `vjudge-duel.problem-bank.${platform}`;
const readCache = (platform: ProblemPlatform): { savedAt: number; items: BankItem[] } | null => {
  try {
    const data = JSON.parse(localStorage.getItem(cacheKey(platform)) || "null") as { savedAt?: number; items?: BankItem[] } | null;
    return data?.savedAt && Array.isArray(data.items) ? { savedAt: data.savedAt, items: data.items } : null;
  } catch {
    return null;
  }
};
const writeCache = (platform: ProblemPlatform, items: BankItem[]): void => {
  try {
    localStorage.setItem(cacheKey(platform), JSON.stringify({ savedAt: Date.now(), items }));
  } catch {
    // Browser storage quotas vary; memory caching still works if persistence fails.
  }
};
const balancedDifficultySample = <T extends { difficulty: DifficultyLevel }>(
  items: T[],
  count: number,
  low: DifficultyLevel,
  high: DifficultyLevel,
  seed: string
): T[] => {
  if (count <= 0 || !items.length) return [];
  const groups = new Map<DifficultyLevel, T[]>();
  for (let level = low; level <= high; level += 1) {
    const candidates = items.filter((item) => item.difficulty === level);
    if (candidates.length) groups.set(level as DifficultyLevel, seededSample(candidates, candidates.length, `${seed}:difficulty:${level}`));
  }
  const levels = seededSample([...groups.keys()], groups.size, `${seed}:difficulty-order`);
  const offsets = new Map(levels.map((level) => [level, 0]));
  const selected: T[] = [];
  while (selected.length < count) {
    let added = false;
    for (const level of levels) {
      if (selected.length >= count) break;
      const offset = offsets.get(level) ?? 0;
      const candidate = groups.get(level)?.[offset];
      if (!candidate) continue;
      selected.push(candidate);
      offsets.set(level, offset + 1);
      added = true;
    }
    if (!added) break;
  }
  return selected;
};
