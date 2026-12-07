import Fastify from 'fastify';
import { isDateStr, range, validateSystem, type Move } from '@shift/core';
import { all, type Db } from './db';
import { LEAVE_TYPES } from './domain';
import type { HrProvider } from './hr/provider';
import { syncFromHr } from './hr/sync';
import { MoveError, NotFound, getSchedule, moveOnSchedule, publishSchedule, scheduleCalendar } from './scheduleService';
import { calendar, listEmployees, loadSystems, skillMatrix } from './queries';

export interface AppDeps { db: Db; hr: HrProvider; today: () => string }

export function buildApp({ db, hr, today }: AppDeps) {
  const app = Fastify({ logger: false });
  const dateParam = (q: unknown, key = 'date'): string => {
    const v = (q as Record<string, string | undefined>)[key] ?? today();
    if (!isDateStr(v)) throw Object.assign(new Error(`${key} 必須是 YYYY-MM-DD`), { statusCode: 400 });
    return v;
  };

  app.get('/api/health', async () => ({ ok: true }));
  app.get('/api/positions', async () => all(db, 'SELECT * FROM position ORDER BY sort'));
  app.get('/api/skills', async () => all(db, 'SELECT * FROM skill ORDER BY rowid'));
  app.get('/api/leave-types', async () => LEAVE_TYPES);
  app.get('/api/employees', async (req) => listEmployees(db, dateParam(req.query)));
  app.get('/api/skill-matrix', async (req) => skillMatrix(db, dateParam(req.query)));
  app.get('/api/shift-systems', async () => loadSystems(db).map((s) => ({ ...s, issues: validateSystem(s) })));
  app.get('/api/calendar', async (req) => {
    const days = Number((req.query as { days?: string }).days ?? 14);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw Object.assign(new Error('days 必須是 1–90'), { statusCode: 400 });
    return calendar(db, range(dateParam(req.query, 'from'), days));
  });
  const shiftParam = (q: unknown): string => {
    const v = (q as Record<string, string | undefined>).shift;
    if (!v) throw Object.assign(new Error('缺少 shift'), { statusCode: 400 });
    return v;
  };
  app.get('/api/schedule', async (req) => getSchedule(db, dateParam(req.query), shiftParam(req.query)));
  app.post('/api/schedule/move', async (req) => {
    const { date, shift, move } = req.body as { date: string; shift: string; move: Move };
    if (!isDateStr(date ?? '') || !shift || !move) throw Object.assign(new Error('需要 date、shift、move'), { statusCode: 400 });
    return moveOnSchedule(db, date, shift, move);
  });
  app.post('/api/schedule/publish', async (req) => {
    const { date, shift } = req.body as { date: string; shift: string };
    if (!isDateStr(date ?? '') || !shift) throw Object.assign(new Error('需要 date、shift'), { statusCode: 400 });
    return publishSchedule(db, date, shift);
  });
  app.get('/api/schedules', async (req) => {
    const days = Number((req.query as { days?: string }).days ?? 14);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw Object.assign(new Error('days 必須是 1–90'), { statusCode: 400 });
    return scheduleCalendar(db, dateParam(req.query, 'from'), days);
  });
  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err instanceof NotFound ? 404 : err instanceof MoveError ? 409 : err.statusCode ?? 500;
    void reply.status(status).send({ error: err.message });
  });
  app.post('/api/hr/sync', async () => syncFromHr(db, hr, today()));
  return app;
}
