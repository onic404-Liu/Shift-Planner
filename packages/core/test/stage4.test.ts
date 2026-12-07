import { describe, expect, it } from 'vitest';
import { applyTemplate, autoAssign, checkExtraShift, emptyBoard, shiftHours, type AutoMember, type AutoPosition, type BoardState, type WorkShift } from '../src';

const D = { code: 'D', start: '08:00', end: '20:00' }, N = { code: 'N', start: '20:00', end: '08:00' };
const w = (date: string, s: typeof D): WorkShift => ({ date, ...s });

describe('法規檢查：加班（休息日被叫來上班）', () => {
  // A 組 12/7、12/8 日班；12/9、12/10 夜班；12/11–12/14 休息
  const a = [w('2026-12-07', D), w('2026-12-08', D), w('2026-12-09', N), w('2026-12-10', N)];
  it('夜班 12/10 20:00→12/11 08:00，隔天 12/11 日班緊接著上：間隔 0 小時，違反 11 小時', () => {
    const v = checkExtraShift(a, w('2026-12-11', D), 0);
    expect(v.map((x) => x.rule)).toContain('rest');
    expect(v.find((x) => x.rule === 'rest')!.message).toContain('少於 11 小時');
  });
  it('休息第二天 12/12 日班：間隔 24 小時，沒有休息違規', () => expect(checkExtraShift(a, w('2026-12-12', D), 0).filter((x) => x.rule === 'rest')).toEqual([]));
  it('日班 12/8 結束 20:00，同天夜班 20:00 開始：間隔 0，違規；隔天 12/9 日班 08:00：間隔 12 小時，通過', () => {
    expect(checkExtraShift([w('2026-12-08', D)], w('2026-12-08', N), 0).some((x) => x.rule === 'rest')).toBe(true);
    expect(checkExtraShift([w('2026-12-08', D)], w('2026-12-09', D), 0)).toEqual([]);
  });
  it('剛好 11 小時：通過；差一分鐘：違規', () => {
    expect(checkExtraShift([w('2026-12-01', N)], { date: '2026-12-02', ...{ code: 'X', start: '19:00', end: '23:00' } }, 0).some((x) => x.rule === 'rest')).toBe(false);
    expect(checkExtraShift([w('2026-12-01', N)], { date: '2026-12-02', code: 'X', start: '18:59', end: '23:00' }, 0).some((x) => x.rule === 'rest')).toBe(true);
  });
  it('時間重疊直接違規', () => expect(checkExtraShift([w('2026-12-08', D)], { date: '2026-12-08', code: 'X', start: '10:00', end: '14:00' }, 0)[0]!.message).toContain('重疊'));
  it('連續 7 天都有上班：違反例假規定', () => {
    const six = ['02', '03', '04', '05', '06', '07'].map((d) => w(`2026-12-${d}`, D));
    expect(checkExtraShift(six, w('2026-12-08', D), 0).some((x) => x.rule === 'weekly-rest')).toBe(true);
    expect(checkExtraShift(six.slice(1), w('2026-12-08', D), 0).some((x) => x.rule === 'weekly-rest')).toBe(false);
  });
  it('夜班跨到隔天早上，那一天不算完整休息日', () => {
    const days = ['01', '02', '03', '04', '05', '06'].map((d) => w(`2026-12-${d}`, N));
    expect(checkExtraShift(days, w('2026-12-07', D), 0).some((x) => x.rule === 'weekly-rest')).toBe(true);
  });
  it('每月上限 46 小時：已 36 小時再加 12 小時 = 48，超過；已 24 再加 12 = 36，通過', () => {
    expect(checkExtraShift([], w('2026-12-20', D), 36).map((x) => x.rule)).toEqual(['monthly-ot']);
    expect(checkExtraShift([], w('2026-12-20', D), 24)).toEqual([]);
  });
  it('跨午夜班別的工時是 12 小時', () => { expect(shiftHours(w('2026-12-07', N))).toBe(12); expect(shiftHours(w('2026-12-07', D))).toBe(12); });
});

const seat = (id: string, skill: string): AutoPosition => ({ id, skill });
const P: AutoPosition[] = [seat('M1', 'M-A'), seat('M2', 'M-B'), seat('P1', 'P-C'), seat('CASE', 'CASE'), seat('LEAD', 'LEAD')];
const mem = (id: string, skills: string[], role: AutoMember['role'] = 'operator'): AutoMember => ({ id, role, skills });
const board = (assign: Record<string, string>, extra: Partial<BoardState> = {}): BoardState => ({ ...emptyBoard(), assign, ...extra });

describe('自動排班', () => {
  const all = [mem('a', ['M-A']), mem('b', ['M-B']), mem('c', ['P-C']), mem('d', ['CASE']), mem('joe', ['LEAD', 'M-A'], 'leader')];
  it('全部到齊且技能正確：維持原樣（領班在領班位置）', () => {
    const r = autoAssign({ positions: P, members: all, board: board({ M1: 'a', M2: 'b', P1: 'c', CASE: 'd', LEAD: 'joe' }) });
    expect(r.board.assign).toEqual({ M1: 'a', M2: 'b', P1: 'c', CASE: 'd', LEAD: 'joe' }); expect(r.unfilled).toEqual([]);
  });
  it('有人請假：待分配中有技能的人補上', () => {
    const members = [...all, mem('e', ['M-B'])];
    const r = autoAssign({ positions: P, members, board: board({ M1: 'a', P1: 'c', CASE: 'd' }, { leave: { b: '病假' } }) });
    expect(r.board.assign.M2).toBe('e'); expect(r.unfilled).toEqual([]);
  });
  it('需要連鎖調動才能補滿：x 會 A 和 B，原本在 A 位置；B 位置缺人，只有 x 能補，A 位置由 y 接手', () => {
    const members = [mem('x', ['M-A', 'M-B']), mem('y', ['M-A']), mem('c', ['P-C']), mem('d', ['CASE'])];
    const r = autoAssign({ positions: P.filter((p) => p.id !== 'LEAD'), members, board: board({ M1: 'x', P1: 'c', CASE: 'd' }) });
    expect(r.board.assign).toMatchObject({ M1: 'y', M2: 'x' }); expect(r.unfilled).toEqual([]);
  });
  it('沒人有技能：該位置列為未補滿，不會硬排不會的人', () => {
    const r = autoAssign({ positions: P, members: all.filter((m) => m.id !== 'd'), board: board({}) });
    expect(r.unfilled).toEqual(['CASE']); expect(r.board.assign.CASE).toBeUndefined();
  });
  it('修正技能不符：不會的人被換掉', () => {
    const r = autoAssign({ positions: P, members: all, board: board({ M1: 'b', M2: 'a', P1: 'c', CASE: 'd', LEAD: 'joe' }) });
    expect(r.board.assign).toMatchObject({ M1: 'a', M2: 'b' });
  });
  it('停機的機台不排人；請假的人不排', () => {
    const r = autoAssign({ positions: P, members: all, board: board({}, { down: { CASE: null }, leave: { a: '特休' } }) });
    expect(r.board.assign.CASE).toBeUndefined(); expect(Object.values(r.board.assign)).not.toContain('a'); expect(r.unfilled).toEqual(['M1']);
  });
  it('領班只排領班位置，即使他會捲菸機；請假時領班位置缺人', () => {
    expect(autoAssign({ positions: P, members: all, board: board({}, { leave: { a: '特休' } }) }).board.assign.M1).toBeUndefined();
    expect(autoAssign({ positions: P, members: all, board: board({}, { leave: { joe: '特休' } }) }).unfilled).toEqual(['LEAD']);
  });
  it('技能單一的人優先上場，會比較多技能的人留在待分配', () => {
    const members = [mem('flex', ['M-A', 'P-C']), mem('only', ['M-A'])];
    expect(autoAssign({ positions: [seat('M1', 'M-A')], members, board: board({}) }).board.assign.M1).toBe('only');
  });
  it('原本就在的人優先留在原位；其次是原本的標準位置', () => {
    const members = [mem('p', ['M-A']), mem('q', ['M-A'])];
    expect(autoAssign({ positions: [seat('M1', 'M-A')], members, board: board({ M1: 'q' }), home: { M1: 'p' } }).board.assign.M1).toBe('q');
    expect(autoAssign({ positions: [seat('M1', 'M-A')], members, board: board({}), home: { M1: 'p' } }).board.assign.M1).toBe('p');
  });
  it('請假、停機、加班名單原封不動；不修改傳入的看板', () => {
    const b = board({ M1: 'a' }, { leave: { b: '病假' }, down: { CASE: 'd' }, ot: ['z'] }); const snap = JSON.stringify(b);
    const r = autoAssign({ positions: P, members: all, board: b });
    expect(JSON.stringify(b)).toBe(snap); expect(r.board.leave).toEqual({ b: '病假' }); expect(r.board.down).toEqual({ CASE: 'd' }); expect(r.board.ot).toEqual(['z']);
  });
  it('15 個位置、18 個人也能立刻算完', () => {
    const pos = Array.from({ length: 15 }, (_, i) => seat(`S${i}`, `K${i % 5}`));
    const people = Array.from({ length: 18 }, (_, i) => mem(`p${i}`, [`K${i % 5}`, `K${(i + 1) % 5}`]));
    const t = performance.now(); const r = autoAssign({ positions: pos, members: people, board: board({}) });
    expect(performance.now() - t).toBeLessThan(100); expect(r.unfilled).toEqual([]);
  });
});

describe('套用模板', () => {
  const tpl = { assign: { M1: 'a', M2: 'b', CASE: 'd' }, down: [] as string[] };
  const ctx = { eligible: new Set(['a', 'b', 'd']), nameOf: (id: string) => id.toUpperCase(), positionLabel: (id: string) => id };
  it('全部人都在：照模板排', () => expect(applyTemplate(tpl, emptyBoard(), ctx)).toEqual({ board: { ...emptyBoard(), assign: tpl.assign }, conflicts: [] }));
  it('已調組的人與請假的人不排入，並說明原因', () => {
    const r = applyTemplate(tpl, board({}, { leave: { b: '病假' } }), { ...ctx, eligible: new Set(['b', 'd']) });
    expect(r.board.assign).toEqual({ CASE: 'd' });
    expect(r.conflicts).toEqual(['A 不在這一班（已調組或離職），M1 缺人', 'B 請病假，M2 缺人']);
  });
  it('模板停機的機台套用後停機且不算衝突；現有的加班人員保留原位', () => {
    const r = applyTemplate({ assign: { M1: 'a', CASE: 'd' }, down: ['CASE'] }, board({ M2: 'z' }, { ot: ['z'] }), ctx);
    expect(r.board.down).toEqual({ CASE: null }); expect(r.conflicts).toEqual([]); expect(r.board.assign).toEqual({ M1: 'a', M2: 'z' });
  });
});
