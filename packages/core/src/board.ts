/** Pure rules for one shift's board: who sits where, who is on leave, which machines are stopped. */

export interface BoardState {
  /** positionId -> empId */
  assign: Record<string, string>;
  /** empId -> leave type (whole shift) */
  leave: Record<string, string>;
  /** stopped positionId -> who sat there when it was stopped (restored on resume) */
  down: Record<string, string | null>;
  /** empIds called in from other crews for this shift */
  ot: string[];
}

export type Move =
  | { type: 'place'; empId: string; to: string }
  | { type: 'unassign'; empId: string }
  | { type: 'leave'; empId: string; leaveType: string }
  | { type: 'down'; positionId: string }
  | { type: 'up'; positionId: string };

export interface MoveContext { positions: readonly string[]; eligible: ReadonlySet<string>; leaveTypes: readonly string[] }

export class MoveError extends Error {}

const sortedEntries = (o: Record<string, unknown>) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
/** Same people in the same places, ignoring the order keys happen to be stored in. */
export const sameBoard = (a: BoardState, b: BoardState): boolean =>
  JSON.stringify([sortedEntries(a.assign), sortedEntries(a.leave), sortedEntries(a.down), [...a.ot].sort()]) ===
  JSON.stringify([sortedEntries(b.assign), sortedEntries(b.leave), sortedEntries(b.down), [...b.ot].sort()]);

export const emptyBoard = (): BoardState => ({ assign: {}, leave: {}, down: {}, ot: [] });
export const positionOf = (b: BoardState, empId: string): string | undefined => Object.keys(b.assign).find((p) => b.assign[p] === empId);

export function applyMove(prev: BoardState, move: Move, ctx: MoveContext): BoardState {
  const b: BoardState = { assign: { ...prev.assign }, leave: { ...prev.leave }, down: { ...prev.down }, ot: [...prev.ot] };
  const needEmp = (id: string) => { if (!ctx.eligible.has(id)) throw new MoveError(`${id} 不在這一班的人員名單內`); };
  const needPos = (id: string) => { if (!ctx.positions.includes(id)) throw new MoveError(`找不到位置 ${id}`); };

  switch (move.type) {
    case 'place': {
      needEmp(move.empId); needPos(move.to);
      if (move.to in b.down) throw new MoveError('這台機台停機中');
      const from = positionOf(b, move.empId);
      if (from === move.to) return prev;
      const occupant = b.assign[move.to];
      if (from) { if (occupant) b.assign[from] = occupant; else delete b.assign[from]; }
      b.assign[move.to] = move.empId;
      delete b.leave[move.empId];
      return b;
    }
    case 'unassign': {
      needEmp(move.empId);
      const from = positionOf(b, move.empId);
      if (from) delete b.assign[from];
      delete b.leave[move.empId];
      return b;
    }
    case 'leave': {
      needEmp(move.empId);
      if (!ctx.leaveTypes.includes(move.leaveType)) throw new MoveError(`未知的假別：${move.leaveType}`);
      const from = positionOf(b, move.empId);
      if (from) delete b.assign[from];
      b.leave[move.empId] = move.leaveType;
      return b;
    }
    case 'down': {
      needPos(move.positionId);
      if (move.positionId in b.down) return prev;
      b.down[move.positionId] = b.assign[move.positionId] ?? null;
      delete b.assign[move.positionId];
      return b;
    }
    case 'up': {
      needPos(move.positionId);
      if (!(move.positionId in b.down)) return prev;
      const back = b.down[move.positionId];
      delete b.down[move.positionId];
      if (back && !positionOf(b, back) && !b.leave[back] && !b.assign[move.positionId] && ctx.eligible.has(back)) b.assign[move.positionId] = back;
      return b;
    }
  }
}

export interface PositionInfo { id: string; label: string; skill: string }
export type Issue =
  | { type: 'gap'; positionId: string; message: string }
  | { type: 'skill'; positionId: string; empId: string; message: string }
  | { type: 'leader-sub'; empId: string; positionId: string; message: string };

/** `leaderId` is the crew leader. When the leader works another position, the LEAD seat is not reported as a gap. */
export function boardIssues(
  positions: readonly PositionInfo[], b: BoardState, skillsOf: (empId: string) => readonly string[], nameOf: (empId: string) => string, leaderId?: string,
): Issue[] {
  const out: Issue[] = [];
  const leaderAt = leaderId ? positionOf(b, leaderId) : undefined;
  const leaderSub = leaderAt !== undefined && leaderAt !== 'LEAD';
  for (const p of positions) {
    if (p.id in b.down) continue;
    const emp = b.assign[p.id];
    if (!emp) {
      if (p.id === 'LEAD' && leaderSub) continue;
      out.push({ type: 'gap', positionId: p.id, message: `${p.label} 缺人` });
    } else if (!skillsOf(emp).includes(p.skill)) {
      out.push({ type: 'skill', positionId: p.id, empId: emp, message: `${nameOf(emp)} 不會 ${p.label}` });
    }
  }
  if (leaderSub && leaderId && leaderAt) out.push({ type: 'leader-sub', empId: leaderId, positionId: leaderAt, message: `領班 ${nameOf(leaderId)} 頂替 ${positions.find((p) => p.id === leaderAt)?.label ?? leaderAt}` });
  return out;
}
