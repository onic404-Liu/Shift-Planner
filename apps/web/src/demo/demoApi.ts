import type { TemplateDay, TemplateView } from '../api';
import {
  LEAVE_TYPES, POSITIONS, applyMove, applyTemplate, autoAssign, computeIssues, sameBoard, MoveError, type TemplateBody, dayPlan, demoRoster, emptyBoard, fourCrewTwoRotation, range, skillFor,
  type BoardState, type CalendarDay, type MemberView, type Move, type PositionView, type ScheduleStatus, type ScheduleView,
} from '@shift/core';

/**
 * The real server's behaviour, running inside the page for the hosted demo: same shift engine, same move rules, same issue checks.
 * State lives in memory only; reloading the page restores the starting data.
 */
export function createDemoApi() {
  const systems = [fourCrewTwoRotation('2026-01-01', '2026-12-07')];
  const roster = demoRoster();
  const positions: PositionView[] = POSITIONS.map((p, i) => ({ ...p, skill: skillFor(p.kind, p.model), sort: i }));
  const asMember = (p: (typeof roster)[number]): MemberView => ({
    id: p.empNo, name: p.name, title: p.title, role: p.title === '領班' ? 'leader' : p.title.includes('技師') ? 'mechanic' : 'operator', skills: p.skills, isOt: false,
  });
  const saved = new Map<string, { status: ScheduleStatus; board: BoardState }>();
  const key = (d: string, s: string) => `${d}|${s}`;

  function view(date: string, shift: string): ScheduleView {
    const slot = dayPlan(systems, date).shifts.find((s) => s.code === shift);
    if (!slot || slot.crews.length === 0) throw new Error(`${date} 沒有${shift === 'D' ? '日' : '夜'}班，或該班沒有班組上班`);
    const crew = slot.crews[0]!;
    const row = saved.get(key(date, shift));
    const board = row?.board ?? (() => {
      const b = emptyBoard();
      for (const p of roster) if (p.crew === crew) b.assign[p.homePosition] = p.empNo;
      return b;
    })();
    const members = roster.filter((p) => p.crew === crew).map(asMember);
    return { date, shift, shiftName: slot.name, start: slot.start, end: slot.end, crew, status: row?.status ?? 'draft', saved: !!row,
      board, members, positions, issues: computeIssues(positions, members, board), leaveTypes: [...LEAVE_TYPES] };
  }

  const history = new Map<string, BoardState[]>();
  const commit = (cur: ScheduleView, next: BoardState) => {
    const k = key(cur.date, cur.shift);
    history.set(k, [...(history.get(k) ?? []), cur.board]);
    saved.set(k, { board: next, status: cur.status === 'draft' ? 'draft' : 'changed' });
  };
  const move = (date: string, shift: string, m: Move): ScheduleView => {
    const cur = view(date, shift);
    const next = applyMove(cur.board, m, { positions: positions.map((p) => p.id), eligible: new Set(cur.members.map((x) => x.id)), leaveTypes: cur.leaveTypes });
    if (next !== cur.board) commit(cur, next);
    return view(date, shift);
  };
  const templates: (TemplateView & { body: TemplateBody })[] = ['A', 'B', 'C', 'D'].map((crew) => ({
    id: `std-${crew}`, name: '標準配置', crew, isDefault: true,
    body: { assign: Object.fromEntries(roster.filter((p) => p.crew === crew).map((p) => [p.homePosition, p.empNo])), down: [] },
  }));
  const plan = (id: string, from: string, days: number) => {
    const t = templates.find((x) => x.id === id);
    if (!t) throw new Error('找不到模板');
    return range(from, days).flatMap((date) => dayPlan(systems, date).shifts.filter((s) => s.crews[0] === t.crew).map((s) => {
      const cur = view(date, s.code);
      const names = new Map(cur.members.map((m) => [m.id, m.name])), labels = new Map(positions.map((p) => [p.id, p.label]));
      const r = applyTemplate(t.body, cur.board, { eligible: new Set(names.keys()), nameOf: (e) => names.get(e) ?? e, positionLabel: (p) => labels.get(p) ?? p });
      return { cur, next: r.board, conflicts: r.conflicts };
    }));
  };
  const summary = (p: ReturnType<typeof plan>): TemplateDay[] => p.map(({ cur, next, conflicts }) => ({
    date: cur.date, shift: cur.shift, shiftName: cur.shiftName, conflicts, gaps: computeIssues(positions, cur.members, next).filter((i) => i.type === 'gap').length,
  }));
  // Starting scenario: Amy is on sick leave on 12/7 day shift, so there is a gap to fill.
  move('2026-12-07', 'D', { type: 'leave', empId: 'E003', leaveType: '病假' });
  history.clear(); // the starting scenario is not a step the user can undo

  const later = <T,>(f: () => T): Promise<T> => new Promise((ok, no) => { try { ok(f()); } catch (e) { no(e); } });
  return {
    schedule: (date: string, shift: string) => later(() => view(date, shift)),
    move: (date: string, shift: string, m: Move) => later(() => move(date, shift, m)),
    publish: (date: string, shift: string) => later(() => {
      const cur = view(date, shift);
      saved.set(key(date, shift), { board: cur.board, status: 'published' });
      return view(date, shift);
    }),
    auto: (date: string, shift: string) => later(() => {
      const cur = view(date, shift);
      const { board, unfilled } = autoAssign({ positions, members: cur.members, board: cur.board, home: templates.find((t) => t.crew === cur.crew && t.isDefault)?.body.assign });
      if (!sameBoard(board, cur.board)) commit(cur, board);
      return { schedule: view(date, shift), unfilled };
    }),
    undo: (date: string, shift: string) => later(() => {
      const k = key(date, shift), h = history.get(k) ?? [];
      const prev = h.pop();
      if (!prev) throw new MoveError('沒有可以復原的步驟');
      const cur = view(date, shift);
      saved.set(k, { board: prev, status: cur.status === 'published' ? 'changed' : cur.status });
      return view(date, shift);
    }),
    templates: (crew: string) => later(() => templates.filter((t) => t.crew === crew).map(({ body: _b, ...t }) => t)),
    saveTemplate: (name: string, date: string, shift: string) => later(() => {
      if (!name.trim()) throw new Error('模板需要名稱');
      const cur = view(date, shift);
      const t = { id: `tpl-${templates.length + 1}-${Date.now().toString(36)}`, name: name.trim(), crew: cur.crew, isDefault: false, body: { assign: { ...cur.board.assign }, down: Object.keys(cur.board.down) } };
      templates.push(t);
      return { id: t.id, name: t.name, crew: t.crew, isDefault: false };
    }),
    deleteTemplate: (id: string) => later(() => {
      const i = templates.findIndex((t) => t.id === id);
      if (i < 0) throw new Error('找不到模板');
      if (templates[i]!.isDefault) throw new Error('標準配置不能刪除');
      templates.splice(i, 1);
      return { ok: true };
    }),
    previewTemplate: (id: string, from: string, days: number) => later(() => summary(plan(id, from, days))),
    applyTemplate: (id: string, from: string, days: number) => later(() => {
      const p = plan(id, from, days);
      for (const { cur, next } of p) if (!sameBoard(next, cur.board)) commit(cur, next);
      return summary(p);
    }),
    schedules: (from: string, days: number) => later((): CalendarDay[] => range(from, days).map((date) => ({
      date,
      cells: dayPlan(systems, date).shifts.map((s) => {
        if (s.crews.length === 0) return { shift: s.code, shiftName: s.name, crew: null, status: 'none' as const, gaps: 0 };
        const v = view(date, s.code);
        return { shift: s.code, shiftName: s.name, crew: v.crew, status: v.saved ? v.status : ('none' as const), gaps: v.issues.filter((i) => i.type === 'gap').length };
      }),
    }))),
    dayShifts: (date: string) => later(() => dayPlan(systems, date).shifts),
  };
}
