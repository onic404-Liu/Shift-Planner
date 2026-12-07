import Fastify from 'fastify';
import { LEAVE_TYPES, isDateStr, range, validateSystem, type Move } from '@shift/core';
import { all, type Db } from './db';
import type { HrProvider } from './hr/provider';
import { syncFromHr } from './hr/sync';
import { MoveError, NotFound, applyTemplateRange, autoSchedule, deleteTemplate, getSchedule, laborCheck, listTemplates, moveOnSchedule, previewTemplate, publishSchedule, saveTemplate, scheduleCalendar, undoSchedule } from './scheduleService';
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
  const body = (req: { body: unknown }) => (req.body ?? {}) as Record<string, string | number>;
  const dateShift = (req: { body: unknown }) => {
    const { date, shift } = body(req) as { date: string; shift: string };
    if (!isDateStr(date ?? '') || !shift) throw Object.assign(new Error('需要 date、shift'), { statusCode: 400 });
    return { date, shift };
  };
  const rangeOf = (req: { body: unknown }) => {
    const { from, days } = body(req) as { from: string; days: number };
    if (!isDateStr(from ?? '') || !Number.isInteger(days) || days < 1 || days > 90) throw Object.assign(new Error('需要 from 與 days（1–90）'), { statusCode: 400 });
    return { from, days };
  };
  app.post('/api/schedule/auto', async (req) => { const { date, shift } = dateShift(req); return autoSchedule(db, date, shift); });
  app.post('/api/schedule/undo', async (req) => { const { date, shift } = dateShift(req); return undoSchedule(db, date, shift); });
  app.get('/api/templates', async (req) => listTemplates(db, (req.query as { crew?: string }).crew));
  app.post('/api/templates', async (req) => { const { date, shift } = dateShift(req); return saveTemplate(db, String(body(req).name ?? ''), date, shift); });
  app.delete('/api/templates/:id', async (req) => { deleteTemplate(db, (req.params as { id: string }).id); return { ok: true }; });
  app.post('/api/templates/:id/preview', async (req) => { const r = rangeOf(req); return previewTemplate(db, (req.params as { id: string }).id, r.from, r.days); });
  app.post('/api/templates/:id/apply', async (req) => { const r = rangeOf(req); return applyTemplateRange(db, (req.params as { id: string }).id, r.from, r.days); });
  app.get('/api/labor-check', async (req) => {
    const q = req.query as { emp?: string; shift?: string };
    if (!q.emp || !q.shift) throw Object.assign(new Error('需要 emp、shift'), { statusCode: 400 });
    return laborCheck(db, q.emp, dateParam(req.query), q.shift);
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
