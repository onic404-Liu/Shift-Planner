import { fourCrewTwoRotation } from '@shift/core';
import { tx, type Db, one } from './db';
import { POSITIONS, SKILLS, skillFor } from './domain';
import { demoRoster } from './hr/demoRoster';

/** Plant master data: skills, machines/positions and the default shift system. Idempotent. */
export function seedMaster(db: Db): void {
  tx(db, () => {
    for (const s of SKILLS) db.prepare('INSERT OR IGNORE INTO skill(code,label,kind) VALUES (?,?,?)').run(s.code, s.label, s.kind);
    POSITIONS.forEach((p, i) =>
      db.prepare('INSERT OR IGNORE INTO position(id,label,kind,line,model,skill_code,sort) VALUES (?,?,?,?,?,?,?)').run(p.id, p.label, p.kind, p.line, p.model, skillFor(p.kind, p.model), i));
    if (!one(db, 'SELECT id FROM shift_system LIMIT 1')) saveShiftSystem(db, fourCrewTwoRotation('2026-01-01', '2026-12-07'));
  });
}

export function saveShiftSystem(db: Db, sys: ReturnType<typeof fourCrewTwoRotation>): void {
  db.prepare('INSERT OR REPLACE INTO shift_system(id,name,effective_from,anchor,body) VALUES (?,?,?,?,?)')
    .run(sys.id, sys.name, sys.effectiveFrom, sys.anchor, JSON.stringify(sys));
}

/** Demo only: HR does not know machine skills, so a real plant enters them in the app. Call after the first HR sync. */
export function seedDemoSkills(db: Db): void {
  tx(db, () => {
    for (const p of demoRoster())
      for (const s of p.skills) db.prepare('INSERT OR IGNORE INTO employee_skill(emp_id,skill_code) VALUES (?,?)').run(p.empNo, s);
  });
}
