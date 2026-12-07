import { addDays, diffDays, type DateStr } from './dates';

/** A cell of a rotation cycle: a shift code ("D", "N", ...) or REST. */
export type Cell = string;
export const REST = 'R';

export interface ShiftDef { code: string; name: string; start: string; end: string }

/**
 * One scheduling regime (e.g. four crews, two rotations). `anchor` is the date on which
 * every crew is on day 0 of its cycle. A new regime is a new object with a later
 * `effectiveFrom`; older dates keep resolving to the older regime.
 */
export interface ShiftSystem {
  id: string;
  name: string;
  effectiveFrom: DateStr;
  anchor: DateStr;
  shifts: ShiftDef[];
  crews: string[];
  cycle: Record<string, Cell[]>;
  /** Crews needed per shift code on each day. Defaults to 1. */
  required?: Record<string, number>;
}

export interface ShiftSlot { code: string; name: string; start: string; end: string; crews: string[] }
export interface DayPlan { date: DateStr; systemId: string | null; shifts: ShiftSlot[]; resting: string[] }
export interface SystemIssue { kind: 'unknown-code' | 'missing-cycle' | 'coverage'; message: string; date?: DateStr }

export function systemFor(systems: readonly ShiftSystem[], date: DateStr): ShiftSystem | undefined {
  let best: ShiftSystem | undefined;
  for (const s of systems) if (s.effectiveFrom <= date && (!best || s.effectiveFrom > best.effectiveFrom)) best = s;
  return best;
}

export function cellOf(sys: ShiftSystem, crew: string, date: DateStr): Cell {
  const cyc = sys.cycle[crew];
  if (!cyc || cyc.length === 0) return REST;
  const i = ((diffDays(sys.anchor, date) % cyc.length) + cyc.length) % cyc.length;
  return cyc[i] ?? REST;
}

export function dayPlan(systems: readonly ShiftSystem[], date: DateStr): DayPlan {
  const sys = systemFor(systems, date);
  if (!sys) return { date, systemId: null, shifts: [], resting: [] };
  const shifts = sys.shifts.map((s) => ({ ...s, crews: sys.crews.filter((c) => cellOf(sys, c, date) === s.code) }));
  const resting = sys.crews.filter((c) => cellOf(sys, c, date) === REST);
  return { date, systemId: sys.id, shifts, resting };
}

export const crewsOn = (systems: readonly ShiftSystem[], date: DateStr, code: string): string[] =>
  dayPlan(systems, date).shifts.find((s) => s.code === code)?.crews ?? [];

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Checks cell codes and that every shift is covered by the required number of crews on every day of the cycle. */
export function validateSystem(sys: ShiftSystem): SystemIssue[] {
  const issues: SystemIssue[] = [];
  const codes = new Set(sys.shifts.map((s) => s.code));
  for (const c of sys.crews) {
    const cyc = sys.cycle[c];
    if (!cyc || cyc.length === 0) { issues.push({ kind: 'missing-cycle', message: `${c} 組沒有輪班週期` }); continue; }
    for (const cell of cyc) if (cell !== REST && !codes.has(cell)) issues.push({ kind: 'unknown-code', message: `${c} 組的週期含未定義的班別「${cell}」` });
  }
  if (issues.length) return issues;
  const len = sys.crews.map((c) => sys.cycle[c]!.length).reduce((a, b) => (a * b) / gcd(a, b), 1);
  for (let i = 0; i < Math.min(len, 366); i++) {
    const date = addDays(sys.anchor, i);
    for (const s of sys.shifts) {
      const need = sys.required?.[s.code] ?? 1;
      const have = sys.crews.filter((c) => cellOf(sys, c, date) === s.code).length;
      if (have !== need) issues.push({ kind: 'coverage', date, message: `第 ${i + 1} 天「${s.name}」需要 ${need} 組，目前 ${have} 組` });
    }
  }
  return issues;
}

/** Built-in default: four crews, two rotations, 12-hour day/night, cycle 日日夜夜休休休休, crews staggered by two days. */
export function fourCrewTwoRotation(effectiveFrom: DateStr, anchor: DateStr): ShiftSystem {
  const base = ['D', 'D', 'N', 'N', 'R', 'R', 'R', 'R'];
  const shift = (n: number) => base.map((_, i) => base[(i - n + 8) % 8]!);
  return {
    id: 'four-crew-two-rotation', name: '四班二輪（日夜各 12 小時）', effectiveFrom, anchor,
    shifts: [{ code: 'D', name: '日班', start: '08:00', end: '20:00' }, { code: 'N', name: '夜班', start: '20:00', end: '08:00' }],
    crews: ['A', 'B', 'C', 'D'],
    cycle: { A: shift(0), B: shift(2), C: shift(4), D: shift(6) },
  };
}
