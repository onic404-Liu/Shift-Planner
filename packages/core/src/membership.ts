import type { DateStr } from './dates';

export interface Membership { empId: string; crew: string; from: DateStr }

/** Crew of an employee on a date: the latest membership starting on or before that date. */
export function crewOf(history: readonly Membership[], empId: string, date: DateStr): string | undefined {
  let best: Membership | undefined;
  for (const m of history) if (m.empId === empId && m.from <= date && (!best || m.from > best.from)) best = m;
  return best?.crew;
}

export function membersOn(history: readonly Membership[], crew: string, date: DateStr): string[] {
  const latest = new Map<string, Membership>();
  for (const m of history) {
    if (m.from > date) continue;
    const cur = latest.get(m.empId);
    if (!cur || m.from > cur.from) latest.set(m.empId, m);
  }
  return [...latest.values()].filter((m) => m.crew === crew).map((m) => m.empId).sort();
}
