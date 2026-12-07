import { type BoardState, type CalendarDay, type DateStr, type Move, type MoveContext, type ScheduleStatus, type ScheduleView, type PositionView, type MemberView,
  LEAVE_TYPES, MoveError, addDays, sameBoard, applyMove, applyTemplate, autoAssign, checkExtraShift, computeIssues, crewOf, dayPlan, emptyBoard, membersOn, range, shiftHours, type TemplateBody, type Violation, type WorkShift } from '@shift/core';
import { all, one, tx, type Db } from './db';
import { listEmployees, loadMemberships, loadSystems } from './queries';

export class NotFound extends Error {}

const loadPositions = (db: Db): PositionView[] =>
  all<{ id: string; label: string; kind: PositionView['kind']; line: number | null; model: string | null; skill_code: string; sort: number }>(db, 'SELECT * FROM position ORDER BY sort')
    .map((p) => ({ id: p.id, label: p.label, kind: p.kind, line: p.line, model: p.model, skill: p.skill_code, sort: p.sort }));

/** Crew and shift definition for a date, or undefined when no crew works that shift. */
function shiftOn(db: Db, date: DateStr, shift: string) {
  const plan = dayPlan(loadSystems(db), date);
  const slot = plan.shifts.find((s) => s.code === shift);
  if (!slot || slot.crews.length === 0) throw new NotFound(`${date} 沒有 ${shift} 班，或該班沒有班組上班`);
  return { slot, crew: slot.crews[0]! };
}

function defaultBoard(db: Db, crew: string, members: Set<string>): BoardState {
  const t = one<{ body: string }>(db, 'SELECT body FROM template WHERE crew=? AND is_default=1', crew);
  const b = emptyBoard();
  if (!t) return b;
  const body = JSON.parse(t.body) as TemplateBody;
  for (const id of body.down ?? []) b.down[id] = null;
  for (const [pos, emp] of Object.entries(body.assign)) if (members.has(emp) && !(pos in b.down)) b.assign[pos] = emp;
  return b;
}

function loadBoard(db: Db, date: DateStr, shift: string): BoardState {
  const b = emptyBoard();
  for (const r of all<{ position_id: string; emp_id: string }>(db, 'SELECT position_id,emp_id FROM assignment WHERE date=? AND shift=?', date, shift)) b.assign[r.position_id] = r.emp_id;
  for (const r of all<{ emp_id: string; leave_type: string }>(db, 'SELECT emp_id,leave_type FROM leave WHERE date=? AND shift=?', date, shift)) b.leave[r.emp_id] = r.leave_type;
  for (const r of all<{ position_id: string; prev_emp_id: string | null }>(db, 'SELECT position_id,prev_emp_id FROM position_down WHERE date=? AND shift=?', date, shift)) b.down[r.position_id] = r.prev_emp_id;
  b.ot = all<{ emp_id: string }>(db, 'SELECT emp_id FROM schedule_ot WHERE date=? AND shift=? ORDER BY emp_id', date, shift).map((r) => r.emp_id);
  return b;
}

function saveBoard(db: Db, date: DateStr, shift: string, b: BoardState): void {
  for (const t of ['assignment', 'leave', 'position_down', 'schedule_ot']) db.prepare(`DELETE FROM ${t} WHERE date=? AND shift=?`).run(date, shift);
  for (const [pos, emp] of Object.entries(b.assign)) db.prepare('INSERT INTO assignment VALUES (?,?,?,?)').run(date, shift, pos, emp);
  for (const [emp, type] of Object.entries(b.leave)) db.prepare('INSERT INTO leave VALUES (?,?,?,?)').run(date, shift, emp, type);
  for (const [pos, prev] of Object.entries(b.down)) db.prepare('INSERT INTO position_down VALUES (?,?,?,?)').run(date, shift, pos, prev);
  for (const emp of b.ot) db.prepare('INSERT INTO schedule_ot VALUES (?,?,?)').run(date, shift, emp);
}

function membersFor(db: Db, date: DateStr, crew: string, ot: readonly string[]): MemberView[] {
  const inCrew = new Set(membersOn(loadMemberships(db), crew, date));
  return listEmployees(db, date)
    .filter((e) => e.active && e.role !== 'manager' && (inCrew.has(e.id) || ot.includes(e.id)))
    .map((e) => ({ id: e.id, name: e.name, title: e.title, role: e.role as MemberView['role'], skills: e.skills, isOt: !inCrew.has(e.id) }));
}

/** Read-only: returns the saved schedule, or the default arrangement for a day nobody has edited yet. */
export function getSchedule(db: Db, date: DateStr, shift: string): ScheduleView {
  const { slot, crew } = shiftOn(db, date, shift);
  const row = one<{ status: ScheduleStatus }>(db, 'SELECT status FROM schedule WHERE date=? AND shift=?', date, shift);
  const positions = loadPositions(db);
  let board: BoardState;
  if (row) board = loadBoard(db, date, shift);
  else board = defaultBoard(db, crew, new Set(membersOn(loadMemberships(db), crew, date)));
  const members = membersFor(db, date, crew, board.ot);
  return { date, shift, shiftName: slot.name, start: slot.start, end: slot.end, crew, status: row?.status ?? 'draft', saved: !!row,
    board, members, positions, issues: computeIssues(positions, members, board), leaveTypes: [...LEAVE_TYPES] };
}

const stamp = () => new Date().toISOString();

/** Persist a new board for one shift, with the previous board kept in the change log so the step can be undone. */
function commit(db: Db, cur: ScheduleView, next: BoardState, action: string, detail: unknown): void {
  tx(db, () => {
    const status: ScheduleStatus = cur.status === 'draft' ? 'draft' : 'changed';
    db.prepare('INSERT INTO schedule(date,shift,crew,status,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(date,shift) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at')
      .run(cur.date, cur.shift, cur.crew, status, stamp());
    saveBoard(db, cur.date, cur.shift, next);
    db.prepare('INSERT INTO change_log(at,date,shift,action,detail,before) VALUES (?,?,?,?,?,?)').run(stamp(), cur.date, cur.shift, action, JSON.stringify(detail), JSON.stringify(cur.board));
  });
}

const contextOf = (cur: ScheduleView): MoveContext => ({ positions: cur.positions.map((p) => p.id), eligible: new Set(cur.members.map((m) => m.id)), leaveTypes: cur.leaveTypes });

export function moveOnSchedule(db: Db, date: DateStr, shift: string, move: Move): ScheduleView {
  const cur = getSchedule(db, date, shift);
  // Putting a called-in person on leave cancels their overtime instead of recording a leave for someone who was off anyway.
  if (move.type === 'leave' && cur.board.ot.includes(move.empId)) {
    const b = applyMove(cur.board, { type: 'unassign', empId: move.empId }, contextOf(cur));
    commit(db, cur, { ...b, ot: b.ot.filter((e) => e !== move.empId) }, 'ot-cancel', move);
    return getSchedule(db, date, shift);
  }
  const next = applyMove(cur.board, move, contextOf(cur));
  if (next === cur.board) return cur;
  commit(db, cur, next, move.type, move);
  return getSchedule(db, date, shift);
}

/** Put a confirmed overtime person on the schedule, in the seat they were called for if it is still free. */
export function addOvertime(db: Db, date: DateStr, shift: string, empId: string, positionId: string): ScheduleView {
  const cur = getSchedule(db, date, shift);
  if (cur.board.ot.includes(empId)) return cur;
  const next: BoardState = { ...cur.board, assign: { ...cur.board.assign }, ot: [...cur.board.ot, empId] };
  if (!next.assign[positionId] && !(positionId in next.down)) next.assign[positionId] = empId;
  commit(db, cur, next, 'overtime', { empId, positionId });
  return getSchedule(db, date, shift);
}

function defaultAssign(db: Db, crew: string): Record<string, string> {
  const t = one<{ body: string }>(db, 'SELECT body FROM template WHERE crew=? AND is_default=1', crew);
  return t ? (JSON.parse(t.body) as TemplateBody).assign : {};
}

export function autoSchedule(db: Db, date: DateStr, shift: string): { schedule: ScheduleView; unfilled: string[] } {
  const cur = getSchedule(db, date, shift);
  const { board, unfilled } = autoAssign({ positions: cur.positions, members: cur.members, board: cur.board, home: defaultAssign(db, cur.crew) });
  if (!sameBoard(board, cur.board)) commit(db, cur, board, 'auto', { unfilled });
  return { schedule: getSchedule(db, date, shift), unfilled };
}

/** Restore the board as it was before the latest change that has not been undone. Publishing is not undoable. */
export function undoSchedule(db: Db, date: DateStr, shift: string): ScheduleView {
  const row = one<{ id: number; before: string }>(db, "SELECT id,before FROM change_log WHERE date=? AND shift=? AND undone=0 AND before IS NOT NULL ORDER BY id DESC LIMIT 1", date, shift);
  if (!row) throw new MoveError('沒有可以復原的步驟');
  const cur = getSchedule(db, date, shift);
  tx(db, () => {
    saveBoard(db, date, shift, JSON.parse(row.before) as BoardState);
    db.prepare('UPDATE change_log SET undone=1 WHERE id=?').run(row.id);
    if (cur.status === 'published') db.prepare("UPDATE schedule SET status='changed', updated_at=? WHERE date=? AND shift=?").run(stamp(), date, shift);
  });
  return getSchedule(db, date, shift);
}

export function publishSchedule(db: Db, date: DateStr, shift: string): ScheduleView {
  const cur = getSchedule(db, date, shift);
  tx(db, () => {
    db.prepare('INSERT INTO schedule(date,shift,crew,status,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(date,shift) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at')
      .run(date, shift, cur.crew, 'published', stamp());
    if (!cur.saved) saveBoard(db, date, shift, cur.board);
    db.prepare('INSERT INTO change_log(at,date,shift,action,detail) VALUES (?,?,?,?,?)').run(stamp(), date, shift, 'publish', JSON.stringify({ gaps: cur.issues.filter((i) => i.type === 'gap').length }));
  });
  return getSchedule(db, date, shift);
}

/* ---------- templates ---------- */
export interface TemplateView { id: string; name: string; crew: string | null; isDefault: boolean }
export interface TemplatePreviewDay { date: string; shift: string; shiftName: string; gaps: number; conflicts: string[] }

export const listTemplates = (db: Db, crew?: string): TemplateView[] =>
  all<{ id: string; name: string; crew: string | null; is_default: number }>(db, 'SELECT id,name,crew,is_default FROM template WHERE (? IS NULL OR crew=?) ORDER BY is_default DESC, rowid', crew ?? null, crew ?? null)
    .map((t) => ({ id: t.id, name: t.name, crew: t.crew, isDefault: !!t.is_default }));

export function saveTemplate(db: Db, name: string, date: DateStr, shift: string): TemplateView {
  const name_ = name.trim();
  if (!name_) throw Object.assign(new Error('模板需要名稱'), { statusCode: 400 });
  const cur = getSchedule(db, date, shift);
  const id = `tpl-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  const body: TemplateBody = { assign: { ...cur.board.assign }, down: Object.keys(cur.board.down) };
  db.prepare('INSERT INTO template(id,name,crew,is_default,body) VALUES (?,?,?,0,?)').run(id, name_, cur.crew, JSON.stringify(body));
  return { id, name: name_, crew: cur.crew, isDefault: false };
}

export function deleteTemplate(db: Db, id: string): void {
  const t = one<{ is_default: number }>(db, 'SELECT is_default FROM template WHERE id=?', id);
  if (!t) throw new NotFound('找不到模板');
  if (t.is_default) throw new MoveError('標準配置不能刪除');
  db.prepare('DELETE FROM template WHERE id=?').run(id);
}

function planTemplate(db: Db, id: string, from: DateStr, days: number) {
  const t = one<{ crew: string | null; body: string }>(db, 'SELECT crew,body FROM template WHERE id=?', id);
  if (!t) throw new NotFound('找不到模板');
  const body = JSON.parse(t.body) as TemplateBody;
  const systems = loadSystems(db);
  const out: { cur: ScheduleView; next: BoardState; conflicts: string[] }[] = [];
  for (const date of range(from, days))
    for (const slot of dayPlan(systems, date).shifts) {
      if (slot.crews[0] !== t.crew) continue;
      const cur = getSchedule(db, date, slot.code);
      const byId = new Map(cur.members.map((m) => [m.id, m.name]));
      const labels = new Map(cur.positions.map((p) => [p.id, p.label]));
      const { board, conflicts } = applyTemplate(body, cur.board, { eligible: new Set(byId.keys()), nameOf: (e) => byId.get(e) ?? e, positionLabel: (p) => labels.get(p) ?? p });
      out.push({ cur, next: board, conflicts });
    }
  return out;
}

export function previewTemplate(db: Db, id: string, from: DateStr, days: number): TemplatePreviewDay[] {
  return planTemplate(db, id, from, days).map(({ cur, next, conflicts }) => ({
    date: cur.date, shift: cur.shift, shiftName: cur.shiftName, conflicts,
    gaps: computeIssues(cur.positions, cur.members, next).filter((i) => i.type === 'gap').length,
  }));
}

export function applyTemplateRange(db: Db, id: string, from: DateStr, days: number): TemplatePreviewDay[] {
  const plan = planTemplate(db, id, from, days);
  for (const { cur, next } of plan) if (!sameBoard(next, cur.board)) commit(db, cur, next, 'template', { id });
  return plan.map(({ cur, next, conflicts }) => ({ date: cur.date, shift: cur.shift, shiftName: cur.shiftName, conflicts,
    gaps: computeIssues(cur.positions, cur.members, next).filter((i) => i.type === 'gap').length }));
}

/* ---------- labour rules ---------- */
/** Shifts a person works around a date: their crew's rotation (minus days on leave) plus overtime already booked. */
export function workShifts(db: Db, empId: string, from: DateStr, to: DateStr): WorkShift[] {
  const systems = loadSystems(db), hist = loadMemberships(db);
  const leave = new Set(all<{ date: string; shift: string }>(db, 'SELECT date,shift FROM leave WHERE emp_id=? AND date BETWEEN ? AND ?', empId, from, to).map((r) => `${r.date}|${r.shift}`));
  const ot = new Set(all<{ date: string; shift: string }>(db, 'SELECT date,shift FROM schedule_ot WHERE emp_id=? AND date BETWEEN ? AND ?', empId, from, to).map((r) => `${r.date}|${r.shift}`));
  const out: WorkShift[] = [];
  for (const date of range(from, Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1))
    for (const s of dayPlan(systems, date).shifts) {
      const k = `${date}|${s.code}`;
      const regular = crewOf(hist, empId, date) !== undefined && s.crews.includes(crewOf(hist, empId, date)!) && !leave.has(k);
      if (regular || ot.has(k)) out.push({ date, code: s.code, start: s.start, end: s.end });
    }
  return out;
}

export function otHoursInMonth(db: Db, empId: string, date: DateStr): number {
  const month = date.slice(0, 7);
  const systems = loadSystems(db);
  return all<{ date: string; shift: string }>(db, 'SELECT date,shift FROM schedule_ot WHERE emp_id=? AND substr(date,1,7)=?', empId, month).reduce((sum, r) => {
    const s = dayPlan(systems, r.date).shifts.find((x) => x.code === r.shift);
    return sum + (s ? shiftHours({ date: r.date, start: s.start, end: s.end }) : 0);
  }, 0);
}

/** What would be violated if this person were called in for the given shift (they must be off that day). */
export function laborCheck(db: Db, empId: string, date: DateStr, shift: string): Violation[] {
  const slot = dayPlan(loadSystems(db), date).shifts.find((s) => s.code === shift);
  if (!slot) throw new NotFound(`${date} 沒有 ${shift} 班`);
  const existing = workShifts(db, empId, addDays(date, -8), addDays(date, 8));
  return checkExtraShift(existing, { date, code: shift, start: slot.start, end: slot.end }, otHoursInMonth(db, empId, date));
}

export function scheduleCalendar(db: Db, from: DateStr, days: number): CalendarDay[] {
  const systems = loadSystems(db);
  return range(from, days).map((date) => ({
    date,
    cells: dayPlan(systems, date).shifts.map((s) => {
      if (s.crews.length === 0) return { shift: s.code, shiftName: s.name, crew: null, status: 'none' as const, gaps: 0 };
      const v = getSchedule(db, date, s.code);
      return { shift: s.code, shiftName: s.name, crew: v.crew, status: v.saved ? v.status : ('none' as const), gaps: v.issues.filter((i) => i.type === 'gap').length };
    }),
  }));
}

export { MoveError };
