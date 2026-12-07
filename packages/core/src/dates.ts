/** Date-only strings (YYYY-MM-DD) with UTC day arithmetic, so no timezone or DST drift. */
export type DateStr = string;
const DAY_MS = 864e5;

export const toMs = (d: DateStr): number => {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, day);
};
export const fromMs = (ms: number): DateStr => new Date(ms).toISOString().slice(0, 10);
export const addDays = (d: DateStr, n: number): DateStr => fromMs(toMs(d) + n * DAY_MS);
export const diffDays = (from: DateStr, to: DateStr): number => Math.round((toMs(to) - toMs(from)) / DAY_MS);
export const weekday = (d: DateStr): number => new Date(toMs(d)).getUTCDay();
export const isDateStr = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && fromMs(toMs(s)) === s;
export const range = (from: DateStr, days: number): DateStr[] => Array.from({ length: days }, (_, i) => addDays(from, i));
