import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { all, openDb, type Db } from '../src/db';
import { MockHr } from '../src/hr/mockHr';
import { syncFromHr } from '../src/hr/sync';
import { seedDemoSkills, seedMaster } from '../src/seed';

const TODAY = '2026-12-07';
let db: Db; let hr: MockHr;
beforeEach(async () => { db = openDb(); hr = new MockHr(); seedMaster(db); await syncFromHr(db, hr, TODAY); seedDemoSkills(db); });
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
