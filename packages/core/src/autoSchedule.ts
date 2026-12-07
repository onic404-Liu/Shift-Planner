import type { BoardState } from './board';

export interface AutoPosition { id: string; skill: string }
export interface AutoMember { id: string; role: 'operator' | 'mechanic' | 'leader' | 'manager'; skills: readonly string[]; isOt?: boolean }
export interface AutoInput {
  positions: readonly AutoPosition[]; members: readonly AutoMember[]; board: BoardState;
  /** Where each person normally sits (positionId -> empId), from the crew's default template. */
  home?: Readonly<Record<string, string>>;
}
export interface AutoResult { board: BoardState; unfilled: string[] }

const BIG = 1000;

/** Minimum-cost assignment (Hungarian algorithm), rows <= cols. Returns the column chosen for each row. */
function hungarian(cost: number[][], n: number, m: number): number[] {
  const u = new Array<number>(n + 1).fill(0), v = new Array<number>(m + 1).fill(0), p = new Array<number>(m + 1).fill(0), way = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0;
    const minv = new Array<number>(m + 1).fill(Infinity), used = new Array<boolean>(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0]!; let delta = Infinity, j1 = 0;
      for (let j = 1; j <= m; j++) if (!used[j]) {
        const cur = cost[i0 - 1]![j - 1]! - u[i0]! - v[j]!;
        if (cur < minv[j]!) { minv[j] = cur; way[j] = j0; }
        if (minv[j]! < delta) { delta = minv[j]!; j1 = j; }
      }
      for (let j = 0; j <= m; j++) if (used[j]) { u[p[j]!]! += delta; v[j]! -= delta; } else minv[j]! -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]!; p[j0] = p[j1]!; j0 = j1; } while (j0);
  }
  const res = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j]) res[p[j]! - 1] = j - 1;
  return res;
}

/**
 * Fills as many seats as possible with people who have the skill, then prefers (in order):
 * keep people where they are, put them at their usual seat, use the least versatile person so versatile ones stay free.
 * Leaves leave/down/overtime untouched. The crew leader only ever goes to the leader seat; covering a machine is a suggestion for a human.
 */
export function autoAssign({ positions, members, board, home = {} }: AutoInput): AutoResult {
  const next: BoardState = { assign: {}, leave: { ...board.leave }, down: { ...board.down }, ot: [...board.ot] };
  const leader = members.find((m) => m.role === 'leader' && !m.isOt && !board.leave[m.id]);
  if (leader && positions.some((p) => p.id === 'LEAD') && !('LEAD' in board.down)) next.assign.LEAD = leader.id;

  const seats = positions.filter((p) => p.id !== 'LEAD' && !(p.id in board.down));
  const people = members.filter((m) => m.role !== 'leader' && m.role !== 'manager' && !board.leave[m.id]);
  const cols = Math.max(seats.length, people.length);
  const cost = seats.map((s) => Array.from({ length: cols }, (_, j) => {
    const p = people[j];
    if (!p || !p.skills.includes(s.skill)) return BIG;
    return board.assign[s.id] === p.id ? 0 : home[s.id] === p.id ? 1 : 2 + 0.01 * p.skills.length;
  }));
  const chosen = seats.length ? hungarian(cost, seats.length, cols) : [];
  const unfilled: string[] = [];
  seats.forEach((s, i) => {
    const j = chosen[i] ?? -1;
    if (j >= 0 && cost[i]![j]! < BIG) next.assign[s.id] = people[j]!.id;
    else unfilled.push(s.id);
  });
  if (!next.assign.LEAD && positions.some((p) => p.id === 'LEAD') && !('LEAD' in board.down)) unfilled.push('LEAD');
  return { board: next, unfilled };
}
