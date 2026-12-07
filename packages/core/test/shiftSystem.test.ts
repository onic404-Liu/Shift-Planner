import { describe, expect, it } from 'vitest';
import { addDays, cellOf, crewOf, crewsOn, dayPlan, fourCrewTwoRotation, membersOn, range, systemFor, validateSystem, type ShiftSystem } from '../src';

const four = fourCrewTwoRotation('2026-01-01', '2026-12-07');

describe('四班二輪', () => {
  it('A 組：日日夜夜休休休休，四組依序錯開 2 天', () => {
    const seq = (c: string) => range('2026-12-07', 8).map((d) => cellOf(four, c, d)).join('');
    expect(seq('A')).toBe('DDNNRRRR');
    expect(seq('B')).toBe('RRDDNNRR');
    expect(seq('C')).toBe('RRRRDDNN');
    expect(seq('D')).toBe('NNRRRRDD');
  });
  it('每天剛好一組日班、一組夜班、兩組休息（從生效日起連續 400 天，含錨點之前的日期）', () => {
    for (const d of range('2026-01-01', 400)) {
      const p = dayPlan([four], d);
      expect(p.shifts.map((s) => s.crews.length)).toEqual([1, 1]);
      expect(p.resting).toHaveLength(2);
    }
  });
  it('12/7 日班是 A 組，夜班是 D 組', () => {
    expect(crewsOn([four], '2026-12-07', 'D')).toEqual(['A']);
    expect(crewsOn([four], '2026-12-07', 'N')).toEqual(['D']);
  });
  it('預設制度通過驗證', () => expect(validateSystem(four)).toEqual([]));
});

describe('驗證', () => {
  it('兩組同時上日班、夜班沒人時回報缺口', () => {
    const bad: ShiftSystem = { ...four, cycle: { ...four.cycle, B: four.cycle.A! } };
    const issues = validateSystem(bad);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => i.kind === 'coverage')).toBe(true);
  });
  it('週期含未定義班別時回報', () => {
    const bad: ShiftSystem = { ...four, cycle: { ...four.cycle, A: ['X', 'R'] } };
    expect(validateSystem(bad)[0]?.kind).toBe('unknown-code');
  });
});

describe('制度切換（生效日）', () => {
  const three: ShiftSystem = {
    id: 'three-shift', name: '三班制', effectiveFrom: '2027-03-01', anchor: '2027-03-01',
    shifts: [{ code: 'E', name: '早班', start: '07:00', end: '15:00' }, { code: 'M', name: '中班', start: '15:00', end: '23:00' }, { code: 'N', name: '夜班', start: '23:00', end: '07:00' }],
    crews: ['A', 'B', 'C', 'D'],
    cycle: { A: ['E', 'E', 'E', 'E'], B: ['M', 'M', 'M', 'M'], C: ['N', 'N', 'N', 'N'], D: ['R', 'R', 'R', 'R'] },
  };
  const all = [four, three];
  it('生效日之前沿用舊制度，之後用新制度', () => {
    expect(systemFor(all, '2027-02-28')?.id).toBe('four-crew-two-rotation');
    expect(systemFor(all, '2027-03-01')?.id).toBe('three-shift');
    expect(dayPlan(all, '2027-02-28').shifts.map((s) => s.code)).toEqual(['D', 'N']);
    expect(dayPlan(all, '2027-03-01').shifts.map((s) => s.code)).toEqual(['E', 'M', 'N']);
  });
  it('舊日期的結果不受新制度影響', () => {
    expect(dayPlan(all, '2026-12-07')).toEqual(dayPlan([four], '2026-12-07'));
  });
  it('沒有任何制度生效的日期回傳空班表', () => expect(dayPlan([three], '2027-01-01').shifts).toEqual([]));
});

describe('班組成員歷史', () => {
  const h = [
    { empId: 'E1', crew: 'A', from: '2026-01-01' },
    { empId: 'E1', crew: 'C', from: '2027-04-01' },
    { empId: 'E2', crew: 'A', from: '2026-01-01' },
  ];
  it('4/1 起調到 C 組，3 月班表不受影響', () => {
    expect(crewOf(h, 'E1', '2027-03-31')).toBe('A');
    expect(crewOf(h, 'E1', '2027-04-01')).toBe('C');
    expect(membersOn(h, 'A', '2027-03-31')).toEqual(['E1', 'E2']);
    expect(membersOn(h, 'A', addDays('2027-04-01', 5))).toEqual(['E2']);
    expect(membersOn(h, 'C', '2027-04-01')).toEqual(['E1']);
  });
  it('入組日之前沒有班組', () => expect(crewOf(h, 'E1', '2025-12-31')).toBeUndefined());
});
