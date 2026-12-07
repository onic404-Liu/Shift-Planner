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
CREATE TABLE IF NOT EXISTS shift_system(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, effective_from TEXT NOT NULL, anchor TEXT NOT NULL, body TEXT NOT NULL);
`;

export function openDb(path = ':memory:'): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

export const all = <T>(db: Db, sql: string, ...p: (string | number | null)[]): T[] => db.prepare(sql).all(...p) as T[];
export const one = <T>(db: Db, sql: string, ...p: (string | number | null)[]): T | undefined => db.prepare(sql).get(...p) as T | undefined;

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
