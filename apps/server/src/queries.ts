import { type DateStr, type Membership, type ShiftSystem, crewOf, dayPlan } from '@shift/core';
import { all, type Db } from './db';

export const loadSystems = (db: Db): ShiftSystem[] => all<{ body: string }>(db, 'SELECT body FROM shift_system').map((r) => JSON.parse(r.body) as ShiftSystem);
export const loadMemberships = (db: Db): Membership[] =>
  all<{ emp_id: string; crew: string; effective_from: string }>(db, 'SELECT * FROM crew_membership').map((r) => ({ empId: r.emp_id, crew: r.crew, from: r.effective_from }));

export interface EmployeeView { id: string; name: string; title: string; role: string; crew: string | null; skills: string[]; active: boolean; source: string }

export function listEmployees(db: Db, date: DateStr): EmployeeView[] {
  const hist = loadMemberships(db);
  const skills = new Map<string, string[]>();
  for (const r of all<{ emp_id: string; skill_code: string }>(db, 'SELECT * FROM employee_skill ORDER BY skill_code')) skills.set(r.emp_id, [...(skills.get(r.emp_id) ?? []), r.skill_code]);
  return all<{ id: string; name: string; title: string; role: string; hired: string | null; resigned: string | null; source: string }>(db, 'SELECT * FROM employee ORDER BY id').map((e) => ({
    id: e.id, name: e.name, title: e.title, role: e.role, crew: crewOf(hist, e.id, date) ?? null, skills: skills.get(e.id) ?? [],
    active: (!e.hired || e.hired <= date) && (!e.resigned || e.resigned > date), source: e.source,
  }));
}

export function skillMatrix(db: Db, date: DateStr): { crews: string[]; rows: { skill: string; label: string; counts: Record<string, number> }[] } {
  const emps = listEmployees(db, date).filter((e) => e.active && e.crew);
  const crews = [...new Set(emps.map((e) => e.crew!))].sort();
  const rows = all<{ code: string; label: string }>(db, 'SELECT code,label FROM skill ORDER BY rowid').map((s) => ({
    skill: s.code, label: s.label, counts: Object.fromEntries(crews.map((c) => [c, emps.filter((e) => e.crew === c && e.skills.includes(s.code)).length])),
  }));
  return { crews, rows };
}

export const calendar = (db: Db, dates: DateStr[]) => { const systems = loadSystems(db); return dates.map((d) => dayPlan(systems, d)); };
