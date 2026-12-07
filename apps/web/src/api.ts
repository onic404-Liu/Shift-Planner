import type { CalendarDay, Move, ScheduleView, ShiftSlot } from '@shift/core';
export interface TemplateView { id: string; name: string; crew: string | null; isDefault: boolean }
export interface TemplateDay { date: string; shift: string; shiftName: string; gaps: number; conflicts: string[] }
import { createDemoApi } from './demo/demoApi';

async function parse<T>(r: Response): Promise<T> {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `${r.status} ${r.statusText}`);
  return body as T;
}
const post = <T,>(url: string, payload: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }).then((r) => parse<T>(r));

const serverApi = {
  schedule: (date: string, shift: string) => fetch(`/api/schedule?date=${date}&shift=${shift}`).then((r) => parse<ScheduleView>(r)),
  move: (date: string, shift: string, move: Move) => post<ScheduleView>('/api/schedule/move', { date, shift, move }),
  publish: (date: string, shift: string) => post<ScheduleView>('/api/schedule/publish', { date, shift }),
  auto: (date: string, shift: string) => post<{ schedule: ScheduleView; unfilled: string[] }>('/api/schedule/auto', { date, shift }),
  undo: (date: string, shift: string) => post<ScheduleView>('/api/schedule/undo', { date, shift }),
  templates: (crew: string) => fetch(`/api/templates?crew=${crew}`).then((r) => parse<TemplateView[]>(r)),
  saveTemplate: (name: string, date: string, shift: string) => post<TemplateView>('/api/templates', { name, date, shift }),
  deleteTemplate: (id: string) => fetch(`/api/templates/${id}`, { method: 'DELETE' }).then((r) => parse<{ ok: boolean }>(r)),
  previewTemplate: (id: string, from: string, days: number) => post<TemplateDay[]>(`/api/templates/${id}/preview`, { from, days }),
  applyTemplate: (id: string, from: string, days: number) => post<TemplateDay[]>(`/api/templates/${id}/apply`, { from, days }),
  schedules: (from: string, days: number) => fetch(`/api/schedules?from=${from}&days=${days}`).then((r) => parse<CalendarDay[]>(r)),
  dayShifts: (date: string) => fetch(`/api/calendar?from=${date}&days=1`).then((r) => parse<{ shifts: ShiftSlot[] }[]>(r)).then((d) => d[0]?.shifts ?? []),
};

export const isDemo = import.meta.env.MODE === 'demo';
/** Hosted demo: everything runs in the page. Otherwise talk to the server. */
export const api: typeof serverApi = isDemo ? createDemoApi() : serverApi;
