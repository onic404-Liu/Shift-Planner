import { tx, type Db, all } from '../db';
import type { HrEmployee, HrProvider } from './provider';

export interface SyncResult { created: string[]; updated: string[]; crewChanged: string[]; resigned: string[]; unchanged: number }

const roleOf = (title: string): 'operator' | 'mechanic' | 'leader' | 'manager' =>
  title.includes('經理') ? 'manager' : title.includes('領班') ? 'leader' : title.includes('技師') ? 'mechanic' : 'operator';

/**
 * Pull people from HR. HR owns name, title, status and crew; skills stay local and are never touched here.
 * A crew change is recorded as a new membership row effective `today`, so past schedules keep the old crew.
 * Running it twice in a row changes nothing.
 */
export async function syncFromHr(db: Db, hr: HrProvider, today: string): Promise<SyncResult> {
  const people = await hr.fetchEmployees();
  const res: SyncResult = { created: [], updated: [], crewChanged: [], resigned: [], unchanged: 0 };
  tx(db, () => {
    for (const p of people) {
      const cur = all<{ id: string; name: string; title: string; resigned: string | null; source: string; hired: string | null }>(db, 'SELECT * FROM employee WHERE id=?', p.empNo)[0];
      const role = roleOf(p.title);
      let changed = false;
      if (!cur) {
        db.prepare('INSERT INTO employee(id,name,title,role,hired,resigned,source) VALUES (?,?,?,?,?,?,?)').run(p.empNo, p.name, p.title, role, p.hiredDate, p.resignedDate, p.source);
        res.created.push(p.empNo); changed = true;
      } else if (cur.name !== p.name || cur.title !== p.title || cur.resigned !== p.resignedDate || cur.hired !== p.hiredDate) {
        db.prepare('UPDATE employee SET name=?,title=?,role=?,hired=?,resigned=?,source=? WHERE id=?').run(p.name, p.title, role, p.hiredDate, p.resignedDate, p.source, p.empNo);
        res.updated.push(p.empNo); changed = true;
        if (!cur.resigned && p.resignedDate) res.resigned.push(p.empNo);
      }
      if (p.crew && syncCrew(db, p, today)) { res.crewChanged.push(p.empNo); changed = true; }
      if (!changed) res.unchanged++;
    }
  });
  return res;
}

/** Appends a membership row when HR's crew differs from the latest one. The first row is effective from the hire date. */
function syncCrew(db: Db, p: HrEmployee, today: string): boolean {
  const last = all<{ crew: string; effective_from: string }>(db, 'SELECT crew,effective_from FROM crew_membership WHERE emp_id=? ORDER BY effective_from DESC LIMIT 1', p.empNo)[0];
  if (last?.crew === p.crew) return false;
  const from = last ? today : (p.hiredDate && p.hiredDate < today ? p.hiredDate : today);
  db.prepare('INSERT OR REPLACE INTO crew_membership(emp_id,crew,effective_from) VALUES (?,?,?)').run(p.empNo, p.crew, from);
  return !!last;
}
