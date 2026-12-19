export type Team = "red" | "blue";
export type Seat = Team | "spectator";
export type Phase = "home" | "lobby" | "choosing" | "arena" | "finished";
export type JudgeStatus = "OK" | "WA" | "TL" | "RE" | "CE" | "MLE" | "OLE" | "UKE" | "PD";
export type VoteKind = "replace-problem" | "delete-problem" | "draw" | "surrender";
export type VoteStatus = "open" | "passed" | "rejected" | "cancelled";

export type Player = {
  id: string;
  luoguName: string;
  team: Seat;
  ready: boolean;
  online: boolean;
};

export type ModerationRecord = {
  reason: string;
  by: string;
  at: number;
};

export type Problem = {
  pid: string;
  platform?: "luogu" | "codeforces" | "atcoder";
  score: number;
  title?: string;
  difficulty?: number;
  /** 洛谷官方算法标签，用于按 tag 筛选题目 */
  tags?: string[];
  /** 手动抽题时选择的任一标签，供换题沿用。 */
  requiredTags?: string[];
  /**
   * Choose tag 模式的题目归属：
   *   team  = 哪一队投出了这道题的标签（null 表示不参与投票/全 Tag）
   *   tags  = 该队选择的标签（空数组表示该队放弃 → 视为全集）
   *   skipped = 这道题不参与 Choose tag（例如「青青青蓝蓝紫」里第一个青）
   */
  chosenBy?: {
    team: Team;
    tags: string[];
    skipped?: boolean;
  };
  solvedBy?: {
    team: Team;
    playerId: string;
    luoguName: string;
    recordId: string;
    at: number;
  };
};

export type ChatMessage = {
  id: string;
  actorId: string;
  luoguName: string;
  team: Seat;
  visibility: "all" | "team";
  text: string;
  at: number;
};

export type FeedRecord = {
  id: string;
  luoguName: string;
  pid: string;
  at: number;
  status: JudgeStatus;
  recordId: string;
};

export type SystemMessage = {
  id: string;
  text: string;
  at: number;
};

export type Vote = {
  id: string;
  kind: VoteKind;
  proposerId: string;
  team?: Team;
  targetPid?: string;
  replacement?: Problem;
  approvals: Record<string, true>;
  rejections: Record<string, true>;
  status: VoteStatus;
  createdAt: number;
};

export type DuelState = {
  roomId: string;
  phase: Phase;
  rated: boolean;
  minimumDifficulty?: number;
  hostId?: string;
  startedAt?: number;
  endedAt?: number;
  closed?: {
    reason: string;
    at: number;
    by?: string;
  };
  muted: Record<string, true>;
  kicked: Record<string, ModerationRecord>;
  banned: Record<string, ModerationRecord>;
  players: Record<string, Player>;
  problems: Problem[];
  chats: ChatMessage[];
  feed: FeedRecord[];
  votes: Record<string, Vote>;
  system: SystemMessage[];
  winner?: Team | "draw";
  /** Choose tag 阶段：本阶段截止时间戳（毫秒）。超时后未提交的队视为全集。 */
  choosingUntil?: number;
  /** 已提交标签的队伍（red/blue），用于判断双方是否都投完 */
  tagChosenTeams?: Team[];
  lamport: number;
};

export type DuelEvent =
  | {
      type: "room.configured";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      problems: Problem[];
      rated?: boolean;
      hostName?: string;
      minimumDifficulty?: number;
    }
  | {
      type: "player.joined";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      luoguName: string;
      team: Seat;
    }
  | {
      type: "player.teamChanged";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      team: Seat;
    }
  | {
      type: "player.left";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
    }
  | {
      type: "player.readyChanged";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      ready: boolean;
    }
  | {
      type: "game.started";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
    }
  | {
      /**
       * Choose tag 模式：一队为"分给本队的那一半题目"提交标签。
       *
       * 时机：所有人准备好、进入 choosing 阶段后，60 秒内提交。
       * 若某队超时未提交，则该队负责的题目视为"全集"（不限制标签）。
       */
      type: "tag.chosen";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      /** 提交者所在队 */
      team: Team;
      /** 每道题（按 pid）该队指定的标签；空数组表示放弃 → 全集 */
      picks: Record<string, string[]>;
      /** Signed draw results allow historical matches to replay across bank updates. */
      drawn?: import("./tagDraw").TagDraw;
    }
  | {
      type: "chat.sent";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      text: string;
      visibility: "all" | "team";
    }
  | {
      type: "vote.opened";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      vote: Omit<Vote, "approvals" | "rejections" | "status" | "createdAt">;
    }
  | {
      type: "vote.cast";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      voteId: string;
      approve: boolean;
    }
  | {
      type: "vote.cancelled";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      voteId: string;
    }
  | {
      type: "judge.recordSeen";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      record: FeedRecord;
      cheatExempt?: boolean;
    }
  | {
      type: "room.closed";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      reason: string;
      actorName: string;
      system?: boolean;
    }
  | {
      type: "player.kicked";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      targetId: string;
      targetName?: string;
      reason: string;
      system?: boolean;
      by?: string;
    }
  | {
      type: "player.unkicked";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      targetName: string;
      system?: boolean;
    }
  | {
      type: "player.muted";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      targetId: string;
      targetName?: string;
      system?: boolean;
    }
  | {
      type: "player.unmuted";
      roomId: string;
      actorId: string;
      id: string;
      lamport: number;
      issuedAt: number;
      targetId: string;
      targetName?: string;
      system?: boolean;
    }
  | {
      type: "room.muted" | "room.unmuted";
      roomId: string; actorId: string; id: string; lamport: number; issuedAt: number;
    };

export type SignedEnvelope = {
  publicKey: JsonWebKey;
  event: DuelEvent;
  signature: string;
};
