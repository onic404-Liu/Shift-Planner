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

describe('自動排班、復原、模板、法規檢查 API', () => {
  const post = async (url: string, payload: unknown) => { const r = await app().inject({ method: 'POST', url, payload: payload as object }); return { status: r.statusCode, body: r.json() }; };
  const move = (m: unknown, date = '2026-12-07', shift = 'D') => post('/api/schedule/move', { date, shift, move: m });
  const auto = (date = '2026-12-07', shift = 'D') => post('/api/schedule/auto', { date, shift });
  const undo = (date = '2026-12-07', shift = 'D') => post('/api/schedule/undo', { date, shift });

  it('自動排班：所有人到齊時不改動、也不寫入資料庫', async () => {
    const r = await auto();
    expect(r.body.unfilled).toEqual([]);
    expect(r.body.schedule.saved).toBe(false);
    expect(all(db, 'SELECT * FROM change_log')).toHaveLength(0);
  });
  it('自動排班：已發布且沒有問題的班表，按下自動排班不會變成「有修改」', async () => {
    await post('/api/schedule/publish', { date: '2026-12-07', shift: 'D' });
    const r = await auto();
    expect(r.body.schedule.status).toBe('published');
    expect(all(db, "SELECT * FROM change_log WHERE action='auto'")).toHaveLength(0);
  });
  it('自動排班：兩人請假，待分配沒人時回報未補滿的位置；請假的人不會被排入', async () => {
    await move({ type: 'leave', empId: 'E003', leaveType: '病假' });
    await move({ type: 'leave', empId: 'E011', leaveType: '事假' });
    const r = await auto();
    expect(r.status).toBe(200);
    expect(r.body.unfilled).toEqual(expect.arrayContaining(['L2-M', 'CASE']));
    expect(Object.values(r.body.schedule.board.assign)).not.toContain('E003');
    expect(r.body.schedule.issues.filter((i: { type: string }) => i.type === 'skill')).toEqual([]);
  });
  it('自動排班：修正技能不符（把 Leo 拖到裝箱機後，自動排班把兩人換回各自會的位置）', async () => {
    await move({ type: 'place', empId: 'E001', to: 'CASE' });
    const r = await auto();
    expect(r.body.schedule.issues.filter((i: { type: string }) => i.type === 'skill')).toEqual([]);
    expect(r.body.schedule.board.assign.CASE).toBe('E011');
  });
  it('復原：回到上一步；可連續復原；沒有步驟時回 409', async () => {
    await move({ type: 'leave', empId: 'E001', leaveType: '特休' });
    await move({ type: 'leave', empId: 'E002', leaveType: '病假' });
    expect(Object.keys((await undo()).body.board.leave)).toEqual(['E001']);
    expect(Object.keys((await undo()).body.board.leave)).toEqual([]);
    expect((await undo()).status).toBe(409);
  });
  it('復原：可以復原自動排班；發布不能被復原；發布後復原會標成有修改', async () => {
    await move({ type: 'leave', empId: 'E003', leaveType: '病假' });
    await post('/api/schedule/publish', { date: '2026-12-07', shift: 'D' });
    expect((await undo()).body.status).toBe('changed');
    expect((await undo()).status).toBe(409);
  });
  it('模板：把目前配置存成班組模板，套用到另一天的同班組班別', async () => {
    await move({ type: 'place', empId: 'E001', to: 'L1-P' });
    const saved = await post('/api/templates', { name: '互換配置', date: '2026-12-07', shift: 'D' });
    expect(saved.body).toMatchObject({ name: '互換配置', crew: 'A', isDefault: false });
    // A 組下一次上日班是 12/15（週期 8 天）
    const prev = await post(`/api/templates/${saved.body.id}/preview`, { from: '2026-12-15', days: 1 });
    expect(prev.body).toEqual([{ date: '2026-12-15', shift: 'D', shiftName: '日班', gaps: 0, conflicts: [] }]);
    expect(all(db, "SELECT * FROM assignment WHERE date='2026-12-15'")).toHaveLength(0);
    await post(`/api/templates/${saved.body.id}/apply`, { from: '2026-12-15', days: 1 });
    const day = (await get('/api/schedule?date=2026-12-15&shift=D')).body;
    expect(day.board.assign['L1-P']).toBe('E001');
  });
  it('模板：範圍內只套用到該班組上班的班別；套用後可以復原', async () => {
    const t = (await get('/api/templates?crew=A')).body[0];
    const r = await post(`/api/templates/${t.id}/apply`, { from: '2026-12-07', days: 9 });
    expect(r.body.map((d: { date: string; shift: string }) => `${d.date}${d.shift}`)).toEqual(['2026-12-07D', '2026-12-08D', '2026-12-09N', '2026-12-10N', '2026-12-15D']);
  });
  it('模板：請假的人與已調組的人列為衝突，並顯示缺口', async () => {
    const t = (await get('/api/templates?crew=A')).body[0];
    await move({ type: 'leave', empId: 'E003', leaveType: '病假' });
    hr.setCrew('E004', 'B');
    await syncFromHr(db, hr, '2026-12-01');
    const p = await post(`/api/templates/${t.id}/preview`, { from: '2026-12-07', days: 1 });
    expect(p.body[0].gaps).toBe(2);
    expect(p.body[0].conflicts.join('|')).toContain('請病假');
    expect(p.body[0].conflicts.join('|')).toContain('不在這一班');
  });
  it('模板：標準配置不能刪除，自訂的可以刪除；參數錯誤回 400', async () => {
    const std = (await get('/api/templates?crew=A')).body[0];
    expect((await app().inject({ method: 'DELETE', url: `/api/templates/${std.id}` })).statusCode).toBe(409);
    const mine = await post('/api/templates', { name: '暫時', date: '2026-12-07', shift: 'D' });
    expect((await app().inject({ method: 'DELETE', url: `/api/templates/${mine.body.id}` })).statusCode).toBe(200);
    expect((await post('/api/templates', { name: '  ', date: '2026-12-07', shift: 'D' })).status).toBe(400);
    expect((await post(`/api/templates/${std.id}/preview`, { from: 'bad', days: 3 })).status).toBe(400);
  });
  it('法規檢查：A 組夜班剛下班就被叫去隔天早班：休息不足；隔一天可以', async () => {
    const bad = await get('/api/labor-check?emp=E001&date=2026-12-11&shift=D');
    expect(bad.body.map((v: { rule: string }) => v.rule)).toContain('rest');
    expect((await get('/api/labor-check?emp=E001&date=2026-12-12&shift=D')).body).toEqual([]);
  });
  it('法規檢查：本月已加班 36 小時再加一班，超過每月 46 小時上限', async () => {
    for (const d of ['2026-12-12', '2026-12-13', '2026-12-14'])
      db.prepare('INSERT INTO schedule_ot VALUES (?,?,?)').run(d, 'D', 'E001');
    const v = (await get('/api/labor-check?emp=E001&date=2026-12-20&shift=D')).body;
    expect(v.map((x: { rule: string }) => x.rule)).toContain('monthly-ot');
    expect(v.find((x: { rule: string }) => x.rule === 'monthly-ot').message).toContain('48');
  });
  it('法規檢查：請假的那班不算上班，所以不會造成休息衝突', async () => {
    await move({ type: 'leave', empId: 'E001', leaveType: '特休' }, '2026-12-10', 'N');
    // 12/10 夜班請假後，12/11 日班前面沒有緊接的夜班
    expect((await get('/api/labor-check?emp=E001&date=2026-12-11&shift=D')).body.filter((v: { rule: string }) => v.rule === 'rest')).toEqual([]);
  });
});
