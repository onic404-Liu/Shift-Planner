import { addDays, toMs, type DateStr } from './dates';

/** Labour rules for an extra shift. A normal rotation shift is never overtime; only a shift worked on a rest day is. */
export interface LaborRules { minRestHours: number; monthlyOtLimit: number; windowDays: number }
export const DEFAULT_RULES: LaborRules = { minRestHours: 11, monthlyOtLimit: 46, windowDays: 7 };

export interface WorkShift { date: DateStr; code: string; start: string; end: string }
export interface Violation { rule: 'rest' | 'weekly-rest' | 'monthly-ot'; message: string }

const HOUR = 36e5;
const minutes = (hhmm: string): number => { const [h, m] = hhmm.split(':').map(Number) as [number, number]; return h * 60 + m; };

/** [start, end) in ms. An end at or before the start means the shift runs past midnight. */
export function shiftSpan(w: Pick<WorkShift, 'date' | 'start' | 'end'>): [number, number] {
  const start = toMs(w.date) + minutes(w.start) * 6e4;
  let end = toMs(w.date) + minutes(w.end) * 6e4;
  if (end <= start) end += 864e5;
  return [start, end];
}
export const shiftHours = (w: Pick<WorkShift, 'date' | 'start' | 'end'>): number => { const [s, e] = shiftSpan(w); return (e - s) / HOUR; };
const label = (w: WorkShift) => `${w.date.slice(5).replace('-', '/')} ${w.code}班`;

/** Calendar days touched by a shift (a night shift touches the next morning, so that day is not a full rest day). */
function daysTouched(w: WorkShift): DateStr[] {
  const [s, e] = shiftSpan(w);
  const out = [w.date];
  if (e > toMs(w.date) + 864e5) out.push(addDays(w.date, 1));
  void s;
  return out;
}

/**
 * Violations caused by adding `extra` to what a person already works.
 * `otHoursThisMonth` is overtime already booked in the extra shift's month.
 */
export function checkExtraShift(existing: readonly WorkShift[], extra: WorkShift, otHoursThisMonth: number, rules: LaborRules = DEFAULT_RULES): Violation[] {
  const out: Violation[] = [];
  const [xs, xe] = shiftSpan(extra);
  for (const e of existing) {
    if (e.date === extra.date && e.code === extra.code) continue;
    const [s, t] = shiftSpan(e);
    const gap = Math.max(xs - t, s - xe) / HOUR;
    if (xs < t && s < xe) out.push({ rule: 'rest', message: `與 ${label(e)} 時間重疊` });
    else if (gap < rules.minRestHours) out.push({ rule: 'rest', message: `與 ${label(e)} 只間隔 ${Math.round(gap * 10) / 10} 小時，少於 ${rules.minRestHours} 小時` });
  }
  const worked = new Set<DateStr>([...existing, extra].flatMap(daysTouched));
  for (let back = rules.windowDays - 1; back >= 0; back--) {
    const from = addDays(extra.date, -back);
    if (Array.from({ length: rules.windowDays }, (_, i) => addDays(from, i)).every((d) => worked.has(d))) {
      out.push({ rule: 'weekly-rest', message: `${from.slice(5).replace('-', '/')} 起連續 ${rules.windowDays} 天都有上班，沒有例假` });
      break;
    }
  }
  const total = otHoursThisMonth + shiftHours(extra);
  if (total > rules.monthlyOtLimit) out.push({ rule: 'monthly-ot', message: `本月加班將達 ${total} 小時，超過 ${rules.monthlyOtLimit} 小時上限` });
  return out;
}
