import { type BoardState, type CalendarDay, type DateStr, type Issue, type Move, type MoveContext, type ScheduleStatus, type ScheduleView, type PositionView, type MemberView,
  MoveError, applyMove, boardIssues, dayPlan, emptyBoard, membersOn, range } from '@shift/core';
import { all, one, tx, type Db } from './db';
import { LEAVE_TYPES } from './domain';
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

interface TemplateBody { assign: Record<string, string>; down?: string[] }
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

export function computeIssues(positions: PositionView[], members: MemberView[], board: BoardState): Issue[] {
  const byId = new Map(members.map((m) => [m.id, m]));
  const leader = members.find((m) => m.role === 'leader' && !m.isOt)?.id;
  return boardIssues(positions, board, (id) => byId.get(id)?.skills ?? [], (id) => byId.get(id)?.name ?? id, leader);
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

export function moveOnSchedule(db: Db, date: DateStr, shift: string, move: Move): ScheduleView {
  const cur = getSchedule(db, date, shift);
  const ctx: MoveContext = { positions: cur.positions.map((p) => p.id), eligible: new Set(cur.members.map((m) => m.id)), leaveTypes: cur.leaveTypes };
  const next = applyMove(cur.board, move, ctx);
  if (next === cur.board) return cur;
  tx(db, () => {
    const status: ScheduleStatus = cur.status === 'draft' ? 'draft' : 'changed';
    db.prepare('INSERT INTO schedule(date,shift,crew,status,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(date,shift) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at')
      .run(date, shift, cur.crew, status, stamp());
    saveBoard(db, date, shift, next);
    db.prepare('INSERT INTO change_log(at,date,shift,action,detail) VALUES (?,?,?,?,?)').run(stamp(), date, shift, move.type, JSON.stringify(move));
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
