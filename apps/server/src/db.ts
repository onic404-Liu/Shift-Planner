import { DatabaseSync } from './sqlite';

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS employee(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, title TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN('operator','mechanic','leader','manager')),
  hired TEXT, resigned TEXT, source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS crew_membership(
  emp_id TEXT NOT NULL REFERENCES employee(id), crew TEXT NOT NULL, effective_from TEXT NOT NULL,
  PRIMARY KEY(emp_id, effective_from));
CREATE TABLE IF NOT EXISTS skill(
  code TEXT PRIMARY KEY, label TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN('operate','repair','lead')));
CREATE TABLE IF NOT EXISTS employee_skill(
  emp_id TEXT NOT NULL REFERENCES employee(id), skill_code TEXT NOT NULL REFERENCES skill(code),
  PRIMARY KEY(emp_id, skill_code));
CREATE TABLE IF NOT EXISTS position(
  id TEXT PRIMARY KEY, label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN('maker','packer','case','leader','mechanic')),
  line INTEGER, model TEXT, skill_code TEXT NOT NULL REFERENCES skill(code), sort INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS template(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, crew TEXT, is_default INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL /* JSON: {assign:{positionId:empId}, down:[positionId]} */);
CREATE TABLE IF NOT EXISTS schedule(
  date TEXT NOT NULL, shift TEXT NOT NULL, crew TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN('draft','published','changed')),
  updated_at TEXT NOT NULL, PRIMARY KEY(date, shift));
CREATE TABLE IF NOT EXISTS assignment(
  date TEXT NOT NULL, shift TEXT NOT NULL, position_id TEXT NOT NULL REFERENCES position(id), emp_id TEXT NOT NULL REFERENCES employee(id),
  PRIMARY KEY(date, shift, position_id), UNIQUE(date, shift, emp_id));
CREATE TABLE IF NOT EXISTS leave(
  date TEXT NOT NULL, shift TEXT NOT NULL, emp_id TEXT NOT NULL REFERENCES employee(id), leave_type TEXT NOT NULL,
  PRIMARY KEY(date, shift, emp_id));
CREATE TABLE IF NOT EXISTS position_down(
  date TEXT NOT NULL, shift TEXT NOT NULL, position_id TEXT NOT NULL REFERENCES position(id), prev_emp_id TEXT,
  PRIMARY KEY(date, shift, position_id));
CREATE TABLE IF NOT EXISTS schedule_ot(
  date TEXT NOT NULL, shift TEXT NOT NULL, emp_id TEXT NOT NULL REFERENCES employee(id), PRIMARY KEY(date, shift, emp_id));
CREATE TABLE IF NOT EXISTS change_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, date TEXT NOT NULL, shift TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL,
  before TEXT /* board JSON before this change, used by undo */, undone INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS shift_system(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, effective_from TEXT NOT NULL, anchor TEXT NOT NULL, body TEXT NOT NULL);
`;

export function openDb(path = ':memory:'): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  for (const col of ['before TEXT', 'undone INTEGER NOT NULL DEFAULT 0']) { try { db.exec(`ALTER TABLE change_log ADD COLUMN ${col}`); } catch { /* column exists */ } }
  return db;
}

export const all = <T>(db: Db, sql: string, ...p: (string | number | null)[]): T[] => db.prepare(sql).all(...p) as T[];
export const one = <T>(db: Db, sql: string, ...p: (string | number | null)[]): T | undefined => db.prepare(sql).get(...p) as T | undefined;

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
