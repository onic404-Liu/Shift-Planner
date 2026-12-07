import { boardIssues, type BoardState, type Issue } from './board';
import type { MemberView, PositionView } from './api';

/** Issues of a board given the people on that shift. The crew's own leader (not a called-in one) may cover another seat. */
export function computeIssues(positions: readonly PositionView[], members: readonly MemberView[], board: BoardState): Issue[] {
  const byId = new Map(members.map((m) => [m.id, m]));
  const leader = members.find((m) => m.role === 'leader' && !m.isOt)?.id;
  return boardIssues(positions, board, (id) => byId.get(id)?.skills ?? [], (id) => byId.get(id)?.name ?? id, leader);
}
