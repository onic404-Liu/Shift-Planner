import { type Invite, type InviteStatus, type OutMessage, type Response, type Step, MANAGER_ID, cancel, decide, dayPlan, expire, isOpen, newInvite, respond } from '@shift/core';
import { all, one, tx, type Db } from './db';
import { listEmployees, loadSystems } from './queries';
import { NotFound, addOvertime, getSchedule, laborCheck, otHoursInMonth } from './scheduleService';
import { MoveError } from '@shift/core';

export interface Candidate { empId: string; name: string; crew: string; otHours: number; violations: string[] }
export interface InviteView extends Invite { names: Record<string, string>; positionLabel: string }
export interface InboxItem { id: number; at: number; kind: 'invite' | 'approval' | 'text'; text: string | null; invite: InviteView | null }

const isGap = (db: Db, date: string, shift: string, positionId: string): boolean => {
  const s = getSchedule(db, date, shift);
  return s.positions.some((p) => p.id === positionId) && !s.board.assign[positionId] && !(positionId in s.board.down);
};

function load(db: Db, id: string): Invite | undefined {
  const r = one<{ id: string; date: string; shift: string; position_id: string; title: string; status: InviteStatus; created_at: number; expires_at: number; accepted_by: string | null; violations: string }>(db, 'SELECT * FROM ot_invite WHERE id=?', id);
  if (!r) return undefined;
  const responses = Object.fromEntries(all<{ emp_id: string; response: Response }>(db, 'SELECT emp_id,response FROM ot_response WHERE invite_id=? ORDER BY emp_id', id).map((x) => [x.emp_id, x.response]));
  return { id: r.id, date: r.date, shift: r.shift, positionId: r.position_id, title: r.title, status: r.status, createdAt: r.created_at, expiresAt: r.expires_at,
    acceptedBy: r.accepted_by, violations: JSON.parse(r.violations) as string[], responses };
}

function save(db: Db, inv: Invite): void {
  db.prepare(`INSERT INTO ot_invite(id,date,shift,position_id,title,status,created_at,expires_at,accepted_by,violations) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status, accepted_by=excluded.accepted_by, violations=excluded.violations`)
    .run(inv.id, inv.date, inv.shift, inv.positionId, inv.title, inv.status, inv.createdAt, inv.expiresAt, inv.acceptedBy, JSON.stringify(inv.violations));
  for (const [e, r] of Object.entries(inv.responses)) db.prepare('INSERT INTO ot_response VALUES (?,?,?) ON CONFLICT(invite_id,emp_id) DO UPDATE SET response=excluded.response').run(inv.id, e, r);
}

/** Persist a step: the invite, the messages (mock LINE), and the schedule change if someone was confirmed. */
function apply(db: Db, step: Step, now: number): Invite {
  tx(db, () => {
    save(db, step.invite);
    for (const m of step.messages) db.prepare('INSERT INTO message(to_id,kind,invite_id,text,at) VALUES (?,?,?,?,?)').run(m.to, m.kind, step.invite.id, m.text ?? null, now);
    if (step.fill) addOvertime(db, step.invite.date, step.invite.shift, step.fill, step.invite.positionId);
  });
  return step.invite;
}

/** Deadlines are checked when someone looks, so no timer is needed. */
function sweep(db: Db, now: number): void {
  for (const r of all<{ id: string }>(db, "SELECT id FROM ot_invite WHERE status='pending' AND expires_at < ?", now)) apply(db, expire(load(db, r.id)!, now), now);
}

export function candidates(db: Db, date: string, shift: string, positionId: string): Candidate[] {
  const sched = getSchedule(db, date, shift);
  const pos = sched.positions.find((p) => p.id === positionId);
  if (!pos) throw new NotFound(`找不到位置 ${positionId}`);
  if (!isGap(db, date, shift, positionId)) throw new MoveError('這個位置目前不缺人');
  const resting = new Set(dayPlan(loadSystems(db), date).resting);
  const taken = new Set([...sched.board.ot, ...all<{ emp_id: string }>(db,
    "SELECT r.emp_id FROM ot_response r JOIN ot_invite i ON i.id=r.invite_id WHERE i.date=? AND i.shift=? AND i.status IN('pending','approval') AND r.response IN('wait','yes')", date, shift).map((r) => r.emp_id)]);
  return listEmployees(db, date)
    .filter((e) => e.active && e.crew && resting.has(e.crew) && e.role !== 'manager' && e.skills.includes(pos.skill) && !taken.has(e.id))
    .map((e) => ({ empId: e.id, name: e.name, crew: e.crew!, otHours: otHoursInMonth(db, e.id, date), violations: laborCheck(db, e.id, date, shift).map((v) => v.message) }))
    .sort((a, b) => a.violations.length - b.violations.length || a.otHours - b.otHours || a.empId.localeCompare(b.empId));
}

const label = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export function createInvite(db: Db, p: { date: string; shift: string; positionId: string; empIds: string[]; minutes: number }, now: number): InviteView {
  const ok = new Set(candidates(db, p.date, p.shift, p.positionId).map((c) => c.empId));
  const bad = p.empIds.filter((e) => !ok.has(e));
  if (bad.length) throw new MoveError(`${bad.join('、')} 不是這個缺口可以邀請的人選`);
  const sched = getSchedule(db, p.date, p.shift);
  const title = `${label(p.date)} ${sched.shiftName} ${sched.positions.find((x) => x.id === p.positionId)!.label}`;
  const n = (one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM ot_invite')?.n ?? 0) + 1;
  const step = newInvite({ id: `OT-${String(n).padStart(3, '0')}`, ...p, title, now });
  return view(db, apply(db, step, now));
}

export function respondToInvite(db: Db, id: string, empId: string, yes: boolean, now: number): InviteView {
  sweep(db, now);
  let inv = need(db, id);
  if (isOpen(inv) && !isGap(db, inv.date, inv.shift, inv.positionId)) inv = apply(db, cancel(inv, '這個缺口已經補上了'), now);
  const violations = yes && inv.status === 'pending' && empId in inv.responses ? laborCheck(db, empId, inv.date, inv.shift).map((v) => v.message) : [];
  return view(db, apply(db, respond(inv, empId, yes, violations), now));
}

export function decideInvite(db: Db, id: string, approve: boolean, now: number): InviteView {
  return view(db, apply(db, decide(need(db, id), approve), now));
}

export function cancelInvite(db: Db, id: string, now: number): InviteView {
  return view(db, apply(db, cancel(need(db, id), '邀請已取消'), now));
}

function need(db: Db, id: string): Invite {
  const inv = load(db, id);
  if (!inv) throw new NotFound(`找不到邀請 ${id}`);
  return inv;
}

function view(db: Db, inv: Invite): InviteView {
  const names = Object.fromEntries(all<{ id: string; name: string }>(db, 'SELECT id,name FROM employee').map((e) => [e.id, e.name]));
  const sched = getSchedule(db, inv.date, inv.shift);
  return { ...inv, names, positionLabel: sched.positions.find((p) => p.id === inv.positionId)?.label ?? inv.positionId };
}

export function listInvites(db: Db, now: number, filter: { date?: string; shift?: string } = {}): InviteView[] {
  sweep(db, now);
  return all<{ id: string }>(db, 'SELECT id FROM ot_invite WHERE (? IS NULL OR date=?) AND (? IS NULL OR shift=?) ORDER BY created_at DESC, id DESC',
    filter.date ?? null, filter.date ?? null, filter.shift ?? null, filter.shift ?? null).map((r) => view(db, load(db, r.id)!));
}

export function inbox(db: Db, who: string, now: number): InboxItem[] {
  sweep(db, now);
  return all<{ id: number; at: number; kind: InboxItem['kind']; text: string | null; invite_id: string | null }>(db, 'SELECT * FROM message WHERE to_id=? ORDER BY id', who)
    .map((m) => ({ id: m.id, at: m.at, kind: m.kind, text: m.text, invite: m.invite_id ? view(db, load(db, m.invite_id)!) : null }));
}

export function inboxPeople(db: Db): { id: string; name: string; count: number }[] {
  return all<{ id: string; name: string; count: number }>(db, 'SELECT m.to_id AS id, e.name AS name, COUNT(*) AS count FROM message m JOIN employee e ON e.id=m.to_id GROUP BY m.to_id ORDER BY (m.to_id=?) DESC, e.name', MANAGER_ID);
}

export type { OutMessage };
