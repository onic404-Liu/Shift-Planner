import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { all, openDb, type Db } from '../src/db';
import { MockHr } from '../src/hr/mockHr';
import { syncFromHr } from '../src/hr/sync';
import { seedDemoSkills, seedDemoTemplates, seedMaster } from '../src/seed';

const TODAY = '2026-12-07';
let db: Db; let hr: MockHr;
beforeEach(async () => { db = openDb(); hr = new MockHr(); seedMaster(db); await syncFromHr(db, hr, TODAY); seedDemoSkills(db); seedDemoTemplates(db); });
const app = () => buildApp({ db, hr, today: () => TODAY });
const get = async (url: string) => { const r = await app().inject({ url }); return { status: r.statusCode, body: r.json() }; };

describe('HR 同步', () => {
  it('匯入 60 名員工 + 1 名經理，來源標示為模擬 HR', async () => {
    const { body } = await get('/api/employees');
    expect(body).toHaveLength(61);
    expect(body.filter((e: { crew: string | null }) => e.crew === null).map((e: { name: string }) => e.name)).toEqual(['王經理']);
    expect(new Set(body.map((e: { source: string }) => e.source))).toEqual(new Set(['HR 資料庫（模擬）']));
  });
  it('每組 15 人：11 作業員、3 技師、1 領班', async () => {
    const { body } = await get('/api/employees');
    for (const c of ['A', 'B', 'C', 'D']) {
      const m = body.filter((e: { crew: string }) => e.crew === c);
      expect(m).toHaveLength(15);
      expect(m.filter((e: { role: string }) => e.role === 'operator')).toHaveLength(11);
      expect(m.filter((e: { role: string }) => e.role === 'mechanic')).toHaveLength(3);
      expect(m.filter((e: { role: string }) => e.role === 'leader')).toHaveLength(1);
    }
  });
  it('連續同步兩次，第二次沒有任何變動（冪等）', async () => {
    const r = await syncFromHr(db, hr, TODAY);
    expect(r).toMatchObject({ created: [], updated: [], crewChanged: [], resigned: [], unchanged: 61 });
  });
  it('HR 調組：新增生效日紀錄，生效日之前仍是舊班組', async () => {
    hr.setCrew('E001', 'C');
    const r = await syncFromHr(db, hr, '2027-04-01');
    expect(r.crewChanged).toEqual(['E001']);
    const before = (await get('/api/employees?date=2027-03-31')).body.find((e: { id: string }) => e.id === 'E001');
    const after = (await get('/api/employees?date=2027-04-01')).body.find((e: { id: string }) => e.id === 'E001');
    expect([before.crew, after.crew]).toEqual(['A', 'C']);
    expect(all(db, "SELECT * FROM crew_membership WHERE emp_id='E001'")).toHaveLength(2);
  });
  it('離職者在離職日之後不再是在職', async () => {
    hr.resign('E002', '2027-01-10');
    const r = await syncFromHr(db, hr, '2027-01-05');
    expect(r.resigned).toEqual(['E002']);
    const at = async (d: string) => (await get(`/api/employees?date=${d}`)).body.find((e: { id: string }) => e.id === 'E002').active;
    expect([await at('2027-01-09'), await at('2027-01-10')]).toEqual([true, false]);
  });
  it('新進人員：進來時沒有技能（技能由本系統維護），同步不會洗掉既有技能', async () => {
    hr.hire({ empNo: 'E900', name: 'Newbie', title: '作業員', crew: 'B', date: '2027-02-01' });
    await syncFromHr(db, hr, '2027-02-01');
    const { body } = await get('/api/employees?date=2027-02-01');
    expect(body.find((e: { id: string }) => e.id === 'E900').skills).toEqual([]);
    expect(body.find((e: { id: string }) => e.id === 'E001').skills.length).toBeGreaterThan(0);
  });
});

describe('API', () => {
  it('14 天日曆：每天一組日班、一組夜班；12/7 日班 A 組', async () => {
    const { body } = await get('/api/calendar?from=2026-12-07&days=14');
    expect(body).toHaveLength(14);
    for (const d of body) expect(d.shifts.map((s: { crews: string[] }) => s.crews.length)).toEqual([1, 1]);
    expect(body[0].shifts[0].crews).toEqual(['A']);
    expect(body[0].shifts[1].crews).toEqual(['D']);
  });
  it('參數錯誤回 400', async () => {
    expect((await get('/api/calendar?from=2026-13-40')).status).toBe(400);
    expect((await get('/api/calendar?from=2026-12-07&days=500')).status).toBe(400);
  });
  it('技能矩陣：4 組、11 項技能；每個職位的技能每組至少有一人', async () => {
    const { body } = await get('/api/skill-matrix');
    expect(body.crews).toEqual(['A', 'B', 'C', 'D']);
    expect(body.rows).toHaveLength(11);
    for (const r of body.rows) for (const c of body.crews) expect(r.counts[c]).toBeGreaterThanOrEqual(1);
  });
  it('機台共 15 個位置，捲菸機與包裝機的機型 A/B/C 隨機分布', async () => {
    const { body } = await get('/api/positions');
    expect(body).toHaveLength(15);
    expect(body.filter((p: { kind: string }) => p.kind === 'maker').map((p: { model: string }) => p.model)).toEqual(['A', 'B', 'C', 'A', 'B']);
  });
});

describe('排班表 API', () => {
  const post = async (url: string, payload: unknown) => { const r = await app().inject({ method: 'POST', url, payload: payload as object }); return { status: r.statusCode, body: r.json() }; };
  const move = (m: unknown, date = '2026-12-07', shift = 'D') => post('/api/schedule/move', { date, shift, move: m });

  it('沒人編輯過的日子：預設帶入該組的標準配置，且讀取不會寫入資料庫', async () => {
    const { body } = await get('/api/schedule?date=2026-12-07&shift=D');
    expect(body.crew).toBe('A');
    expect(body.saved).toBe(false);
    expect(Object.keys(body.board.assign)).toHaveLength(15);
    expect(body.board.assign['L1-M']).toBe('E001');
    expect(body.issues).toEqual([]);
    expect(all(db, 'SELECT * FROM schedule')).toHaveLength(0);
  });
  it('夜班是 D 組；沒有班組上班的班別回 404', async () => {
    expect((await get('/api/schedule?date=2026-12-07&shift=N')).body.crew).toBe('D');
    expect((await get('/api/schedule?date=2026-12-07&shift=X')).status).toBe(404);
  });
  it('請假：離開位置、出現缺口、資料庫有紀錄；重新讀取結果一致', async () => {
    const r = await move({ type: 'leave', empId: 'E003', leaveType: '病假' });
    expect(r.status).toBe(200);
    expect(r.body.board.leave).toEqual({ E003: '病假' });
    expect(r.body.issues.map((i: { type: string; positionId: string }) => [i.type, i.positionId])).toEqual([['gap', 'L2-M']]);
    expect(r.body.saved).toBe(true);
    const again = (await get('/api/schedule?date=2026-12-07&shift=D')).body;
    expect(again.board).toEqual(r.body.board);
    expect(all(db, 'SELECT * FROM change_log')).toHaveLength(1);
  });
  it('拖到有人的位置會互換；技能不符被標出來但允許', async () => {
    const r = await move({ type: 'place', empId: 'E001', to: 'CASE' });
    expect(r.status).toBe(200);
    expect(r.body.board.assign.CASE).toBe('E001');
    expect(r.body.board.assign['L1-M']).toBe('E011');
    expect(r.body.issues).toContainEqual(expect.objectContaining({ type: 'skill', positionId: 'CASE', empId: 'E001' }));
  });
  it('停機再復機：原本的人排回去', async () => {
    const d = await move({ type: 'down', positionId: 'CASE' });
    expect(d.body.board.assign.CASE).toBeUndefined();
    expect(d.body.issues).toEqual([]);
    const u = await move({ type: 'up', positionId: 'CASE' });
    expect(u.body.board.assign.CASE).toBe('E011');
  });
  it('非法操作回 409 並且不改資料：別組的人、不存在的假別、放進停機機台', async () => {
    expect((await move({ type: 'place', empId: 'E020', to: 'L1-M' })).status).toBe(409);
    expect((await move({ type: 'leave', empId: 'E001', leaveType: '亂寫' })).status).toBe(409);
    await move({ type: 'down', positionId: 'L1-M' });
    expect((await move({ type: 'place', empId: 'E002', to: 'L1-M' })).status).toBe(409);
    expect(all(db, "SELECT * FROM assignment WHERE position_id='L1-M'")).toHaveLength(0);
  });
  it('發布後再修改，狀態變成「已發布・有修改」，再發布回到已發布', async () => {
    expect((await post('/api/schedule/publish', { date: '2026-12-07', shift: 'D' })).body.status).toBe('published');
    expect((await move({ type: 'leave', empId: 'E001', leaveType: '特休' })).body.status).toBe('changed');
    expect((await post('/api/schedule/publish', { date: '2026-12-07', shift: 'D' })).body.status).toBe('published');
  });
  it('同一天日班和夜班各自獨立', async () => {
    await move({ type: 'leave', empId: 'E001', leaveType: '特休' });
    expect((await get('/api/schedule?date=2026-12-07&shift=N')).body.issues).toEqual([]);
  });
  it('班組調動後，預設班表只帶入仍在該組的人', async () => {
    hr.setCrew('E001', 'C');
    await syncFromHr(db, hr, '2027-01-01');
    // 12/7 is before the move: Leo still sits at L1-M. 2027-01-01 onwards he belongs to C.
    expect((await get('/api/schedule?date=2026-12-07&shift=D')).body.board.assign['L1-M']).toBe('E001');
    const later = (await get('/api/schedules?from=2027-01-01&days=8')).body;
    expect(later).toHaveLength(8);
    const aDay = later.flatMap((d: { date: string; cells: { crew: string; shift: string }[] }) => d.cells.filter((c) => c.crew === 'A').map((c) => ({ date: d.date, ...c })))[0];
    const sched = (await get(`/api/schedule?date=${aDay.date}&shift=${aDay.shift}`)).body;
    expect(sched.board.assign['L1-M']).toBeUndefined();
    expect(sched.issues.map((i: { positionId: string }) => i.positionId)).toContain('L1-M');
  });
  it('多日總覽：14 天，每格有班組、狀態、缺口數', async () => {
    await move({ type: 'leave', empId: 'E003', leaveType: '病假' });
    const { body } = await get('/api/schedules?from=2026-12-07&days=14');
    expect(body).toHaveLength(14);
    expect(body[0].cells[0]).toMatchObject({ shift: 'D', crew: 'A', status: 'draft', gaps: 1 });
    expect(body[0].cells[1]).toMatchObject({ shift: 'N', crew: 'D', status: 'none', gaps: 0 });
  });
});
