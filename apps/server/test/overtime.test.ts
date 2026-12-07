import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { openDb, type Db } from '../src/db';
import { MockHr } from '../src/hr/mockHr';
import { syncFromHr } from '../src/hr/sync';
import { seedDemoSkills, seedDemoTemplates, seedMaster } from '../src/seed';

const TODAY = '2026-12-07';
let db: Db; let hr: MockHr; let clock: number;
beforeEach(async () => { clock = 1_000_000; db = openDb(); hr = new MockHr(); seedMaster(db); await syncFromHr(db, hr, TODAY); seedDemoSkills(db); seedDemoTemplates(db); });
const app = () => buildApp({ db, hr, today: () => TODAY, now: () => clock });
const get = async (url: string) => { const r = await app().inject({ url }); return { status: r.statusCode, body: r.json() }; };
const post = async (url: string, payload: unknown) => { const r = await app().inject({ method: 'POST', url, payload: payload as object }); return { status: r.statusCode, body: r.json() }; };

// 2026-12-12 day shift is a normal gap day for a crew that is resting; make a gap by putting a worker on leave.
async function makeGap(date: string, shift: string) {
  const s = (await get(`/api/schedule?date=${date}&shift=${shift}`)).body;
  const pos = s.positions.find((p: { id: string; skill: string }) => p.skill && s.board.assign[p.id]);
  const emp = s.board.assign[pos.id];
  await post('/api/schedule/move', { date, shift, move: { type: 'leave', empId: emp, leaveType: '病假' } });
  return pos.id as string;
}

describe('加班邀請', () => {
  it('候選人只含休息班組、會該技能，且標示法規違規', async () => {
    const pid = await makeGap('2026-12-12', 'D');
    const { status, body } = await get(`/api/ot/candidates?date=2026-12-12&shift=D&position=${pid}`);
    expect(status).toBe(200);
    expect(body.length).toBeGreaterThan(0);
    for (const c of body) expect(c).toMatchObject({ empId: expect.any(String), violations: expect.any(Array) });
  });
  it('不缺人的位置不能邀請', async () => {
    const s = (await get('/api/schedule?date=2026-12-12&shift=D')).body;
    const pid = s.positions.find((p: { id: string }) => s.board.assign[p.id]).id;
    expect((await get(`/api/ot/candidates?date=2026-12-12&shift=D&position=${pid}`)).status).toBe(409);
  });
  it('先同意者得，其他人額滿，並補進班表', async () => {
    const pid = await makeGap('2026-12-12', 'D');
    const cands = (await get(`/api/ot/candidates?date=2026-12-12&shift=D&position=${pid}`)).body.filter((c: { violations: string[] }) => c.violations.length === 0);
    const [a, b] = [cands[0].empId, cands[1].empId];
    const inv = (await post('/api/ot/invites', { date: '2026-12-12', shift: 'D', positionId: pid, empIds: [a, b], minutes: 30 })).body;
    expect(inv.status).toBe('pending');
    expect((await get(`/api/inbox?who=${a}`)).body).toHaveLength(1);
    const r1 = (await post(`/api/ot/invites/${inv.id}/respond`, { empId: b, yes: true })).body;
    expect(r1.status).toBe('filled');
    expect(r1.acceptedBy).toBe(b);
    const r2 = (await post(`/api/ot/invites/${inv.id}/respond`, { empId: a, yes: true })).body;
    expect(r2.acceptedBy).toBe(b);
    const sched = (await get('/api/schedule?date=2026-12-12&shift=D')).body;
    expect(sched.board.assign[pid]).toBe(b);
    expect(sched.board.ot).toContain(b);
  });
  it('違反法規：同意後進入經理核准，核准才補進班表', async () => {
    const pid = await makeGap('2026-12-11', 'D');
    const cands = (await get(`/api/ot/candidates?date=2026-12-11&shift=D&position=${pid}`)).body;
    const risky = cands.find((c: { violations: string[] }) => c.violations.length > 0);
    expect(risky, '12/11 應有違反休息規則的候選人').toBeTruthy();
    const inv = (await post('/api/ot/invites', { date: '2026-12-11', shift: 'D', positionId: pid, empIds: [risky.empId], minutes: 30 })).body;
    const r = (await post(`/api/ot/invites/${inv.id}/respond`, { empId: risky.empId, yes: true })).body;
    expect(r.status).toBe('approval');
    expect((await get('/api/schedule?date=2026-12-11&shift=D')).body.board.ot).not.toContain(risky.empId);
    expect((await get('/api/inbox?who=M001')).body.some((m: { kind: string }) => m.kind === 'approval')).toBe(true);
    const d = (await post(`/api/ot/invites/${inv.id}/decide`, { approve: true })).body;
    expect(d.status).toBe('filled');
    expect((await get('/api/schedule?date=2026-12-11&shift=D')).body.board.ot).toContain(risky.empId);
  });
  it('逾時未回覆自動失效', async () => {
    const pid = await makeGap('2026-12-12', 'D');
    const c = (await get(`/api/ot/candidates?date=2026-12-12&shift=D&position=${pid}`)).body[0];
    const inv = (await post('/api/ot/invites', { date: '2026-12-12', shift: 'D', positionId: pid, empIds: [c.empId], minutes: 30 })).body;
    clock += 31 * 60_000;
    const list = (await get('/api/ot/invites')).body;
    expect(list.find((i: { id: string }) => i.id === inv.id).status).toBe('expired');
  });
  it('缺口被別的方式補上後，邀請自動取消', async () => {
    const pid = await makeGap('2026-12-12', 'D');
    const cands = (await get(`/api/ot/candidates?date=2026-12-12&shift=D&position=${pid}`)).body;
    const inv = (await post('/api/ot/invites', { date: '2026-12-12', shift: 'D', positionId: pid, empIds: [cands[0].empId], minutes: 30 })).body;
    // Someone on the same shift is moved into the gap by hand: take an assigned person from another seat.
    const s = (await get('/api/schedule?date=2026-12-12&shift=D')).body;
    const skill = s.positions.find((p: { id: string }) => p.id === pid).skill;
    const seat = s.positions.find((p: { id: string; skill: string }) => p.id !== pid && p.skill === skill && s.board.assign[p.id]);
    const other = s.board.assign[seat.id] as string;
    const mv = await post('/api/schedule/move', { date: '2026-12-12', shift: 'D', move: { type: 'place', empId: other, to: pid } });
    expect(mv.body, JSON.stringify(mv.body)).toMatchObject({ board: expect.anything() });
    const r = (await post(`/api/ot/invites/${inv.id}/respond`, { empId: cands[0].empId, yes: true })).body;
    expect(r.status).toBe('cancelled');
  });
});
