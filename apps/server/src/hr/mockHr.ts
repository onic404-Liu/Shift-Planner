import { DatabaseSync } from '../sqlite';
import { demoRoster } from './demoRoster';
import type { HrEmployee, HrProvider } from './provider';

export const MOCK_SOURCE = 'HR 資料庫（模擬）';

/** A separate database standing in for the company HR system. Its tables are never touched by the scheduler. */
export class MockHr implements HrProvider {
  readonly db: DatabaseSync;
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec(`CREATE TABLE IF NOT EXISTS hr_employee(emp_no TEXT PRIMARY KEY, name TEXT NOT NULL, title TEXT NOT NULL,
      crew TEXT, hired_date TEXT, resigned_date TEXT)`);
    if ((this.db.prepare('SELECT COUNT(*) AS n FROM hr_employee').get() as { n: number }).n === 0) this.seed();
  }
  private seed(): void {
    const ins = this.db.prepare('INSERT INTO hr_employee VALUES (?,?,?,?,?,?)');
    demoRoster().forEach((p, i) => ins.run(p.empNo, p.name, p.title, p.crew, `20${15 + (i % 9)}-0${1 + (i % 9)}-15`, null));
    ins.run('M001', '王經理', '經理', null, '2012-03-01', null);
  }
  async fetchEmployees(): Promise<HrEmployee[]> {
    const rows = this.db.prepare('SELECT * FROM hr_employee ORDER BY emp_no').all() as Record<string, string | null>[];
    return rows.map((r) => ({ empNo: r.emp_no!, name: r.name!, title: r.title!, crew: r.crew ?? null, hiredDate: r.hired_date ?? null, resignedDate: r.resigned_date ?? null, source: MOCK_SOURCE }));
  }
  /** Test and demo helpers that mimic edits made inside the HR system. */
  setCrew(empNo: string, crew: string): void { this.db.prepare('UPDATE hr_employee SET crew=? WHERE emp_no=?').run(crew, empNo); }
  resign(empNo: string, date: string): void { this.db.prepare('UPDATE hr_employee SET resigned_date=? WHERE emp_no=?').run(date, empNo); }
  hire(e: { empNo: string; name: string; title: string; crew: string; date: string }): void {
    this.db.prepare('INSERT INTO hr_employee VALUES (?,?,?,?,?,NULL)').run(e.empNo, e.name, e.title, e.crew, e.date);
  }
}
