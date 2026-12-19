import assert from "node:assert/strict";
import test from "node:test";
import { drawSlots, resolveTagVote, tagCatalog } from "../src/tagDraw.ts";
import { applyEvent, createInitialState } from "../src/domain.ts";

const bank = [
  { pid: "P1", title: "A", difficulty: 4, tags: ["DP", " dp ", "树"] },
  { pid: "P2", title: "B", difficulty: 4, tags: ["树"] },
  { pid: "P3", title: "C", difficulty: 5, tags: ["DP"] }
];
const slot = (tags = [], difficulty = 4) => ({ tags, difficulty, weight: 1 });

test("按题位难度统计标签，同一道题的同名标签只计一次", () => {
  assert.deepEqual(tagCatalog(bank, 4), [{ tag: "树", count: 2 }, { tag: "DP", count: 1 }]);
});

test("多标签命中任一，稀缺候选留给只有一题可选的题位", () => {
  const slots = [slot(["不存在", "树"]), slot([" dp "]), slot([], 5)];
  for (let i = 0; i < 20; i++) {
    const draw = drawSlots(slots, bank, String(i));
    assert.deepEqual(draw.map(p => p.pid), ["P2", "P1", "P3"]);
  }
});

test("题量不足或标签无匹配时拒绝抽题", () => {
  assert.throws(() => drawSlots([slot(["DP"]), slot(["DP"])], bank, "r"), /没有可分配/);
  assert.throws(() => drawSlots([slot(["图论"])], bank, "r"), /图论/);
});

const teamSlot = (pid, team, score) => ({ pid, score, difficulty: 4, chosenBy: { team, tags: [] } });
test("投票、重放和超时保留命中结果、题位归属与分值", () => {
  const initial = {
    ...createInitialState("r"), phase: "choosing", choosingUntil: 1000,
    problems: [teamSlot("P8", "red", 150), teamSlot("P2", "blue", 200)],
    players: { a: { id: "a", luoguName: "Alice", team: "red" }, b: { id: "b", luoguName: "Bob", team: "blue" } }
  };
  const picks = { P8: ["树"] };
  const drawn = resolveTagVote(initial.problems, "red", picks, bank, "r");
  const event = { type: "tag.chosen", roomId: "r", id: "v", actorId: "a", team: "red", picks, drawn, lamport: 1, issuedAt: 1 };
  const after = applyEvent(initial, event);
  assert.deepEqual(after, applyEvent(initial, JSON.parse(JSON.stringify(event))));
  assert.deepEqual(initial.problems[0].chosenBy.tags, []);
  assert.equal(after.problems[0].pid, "P1");
  assert.equal(after.problems[0].score, 150);
  assert.equal(after.problems[0].chosenBy.team, "red");
  const blue = { ...event, actorId: "b", team: "blue", picks: { P2: [] }, drawn: {}, issuedAt: 2 };
  for (const state of [applyEvent(after, blue), applyEvent(after, { ...blue, type: "player.readyChanged", issuedAt: 1001 })]) {
    assert.equal(state.phase, "arena");
    assert.deepEqual(state.problems.map(p => p.pid), ["P1", "P2"]);
  }
});

test("历史投票事件可重放", () => {
  const state = { ...createInitialState("r"), phase: "choosing", choosingUntil: 10,
    players: { a: { team: "red" } }, problems: [teamSlot("P8", "red", 100)] };
  const next = applyEvent(state, { type: "tag.chosen", actorId: "a", team: "red", picks: { P8: ["树"] }, issuedAt: 1, lamport: 1 });
  assert.equal(next.problems[0].pid, "P8");
  assert.deepEqual(next.problems[0].chosenBy.tags, ["树"]);
});

test("resolveTagVote 拒绝非对象 picks 和原型链键", () => {
  const problems = [teamSlot("toString", "red", 100)];
  assert.throws(() => resolveTagVote(problems, "red", null, bank, "r"), /请为本队/);
  assert.throws(() => resolveTagVote(problems, "red", [], bank, "r"), /请为本队/);
  assert.throws(() => resolveTagVote(problems, "red", { other: [] }, bank, "r"), /请为本队/);
});

test("choosing 阶段整队退出直接判负，且换题投票遇已抢下题目自动取消", () => {
  const choosing = {
    ...createInitialState("r"), phase: "choosing", choosingUntil: 1000,
    hostId: "a",
    problems: [teamSlot("P1", "red", 100), teamSlot("P2", "blue", 100)],
    players: { a: { id: "a", luoguName: "Alice", team: "red" }, b: { id: "b", luoguName: "Bob", team: "blue" } }
  };
  const afterLeave = applyEvent(choosing, { type: "player.left", roomId: "r", id: "l1", actorId: "a", lamport: 1, issuedAt: 10 });
  assert.equal(afterLeave.phase, "finished");
  assert.equal(afterLeave.winner, "blue");

  const arena = {
    ...createInitialState("r"), phase: "arena", hostId: "a",
    problems: [{ pid: "P1", platform: "luogu", title: "A", difficulty: 4, score: 100 }, { pid: "P2", platform: "luogu", title: "B", difficulty: 4, score: 100 }],
    players: { a: { id: "a", luoguName: "Alice", team: "red" }, b: { id: "b", luoguName: "Bob", team: "blue" } }
  };
  const opened = applyEvent(arena, {
    type: "vote.opened", roomId: "r", id: "v-open", actorId: "a", lamport: 1, issuedAt: 1,
    vote: { id: "vote-1", kind: "replace-problem", proposerId: "a", targetPid: "P1", replacement: { pid: "P3", platform: "luogu", title: "C", difficulty: 4, score: 100 } }
  });
  const solved = {
    ...opened,
    problems: opened.problems.map((p, i) => i === 0 ? { ...p, solvedBy: { team: "blue", playerId: "b", luoguName: "Bob", at: 2 } } : p)
  };
  const settled = applyEvent(solved, {
    type: "vote.cast", roomId: "r", id: "v-cast", actorId: "b", lamport: 2, issuedAt: 3, voteId: "vote-1", approve: true
  });
  assert.equal(settled.votes["vote-1"].status, "cancelled");
  assert.equal(settled.problems[0].pid, "P1");
  assert.equal(settled.problems[0].solvedBy?.team, "blue");
});
