import { type BoardState, positionOf } from './board';

export interface TemplateBody { assign: Record<string, string>; down: string[] }
export interface TemplateContext { eligible: ReadonlySet<string>; nameOf: (empId: string) => string; positionLabel: (posId: string) => string }

/**
 * Lay a crew template over one day's board. People who are no longer in the crew or are on leave are left out and reported.
 * Leave, called-in overtime staff and already stopped machines are kept as they are.
 */
export function applyTemplate(tpl: TemplateBody, current: BoardState, ctx: TemplateContext): { board: BoardState; conflicts: string[] } {
  const board: BoardState = { assign: {}, leave: { ...current.leave }, down: { ...current.down }, ot: [...current.ot] };
  const conflicts: string[] = [];
  for (const pos of tpl.down) if (!(pos in board.down)) board.down[pos] = null;
  for (const [pos, emp] of Object.entries(tpl.assign)) {
    if (pos in board.down) { if (!tpl.down.includes(pos)) conflicts.push(`${ctx.positionLabel(pos)} 停機，${ctx.nameOf(emp)} 沒有排入`); continue; }
    if (!ctx.eligible.has(emp)) conflicts.push(`${ctx.nameOf(emp)} 不在這一班（已調組或離職），${ctx.positionLabel(pos)} 缺人`);
    else if (board.leave[emp]) conflicts.push(`${ctx.nameOf(emp)} 請${board.leave[emp]}，${ctx.positionLabel(pos)} 缺人`);
    else board.assign[pos] = emp;
  }
  for (const emp of current.ot) {
    const at = positionOf(current, emp);
    if (at && !board.assign[at] && !(at in board.down) && !positionOf(board, emp)) board.assign[at] = emp;
  }
  return { board, conflicts };
}
