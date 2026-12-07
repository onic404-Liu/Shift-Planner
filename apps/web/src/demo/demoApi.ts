import {
  LEAVE_TYPES, POSITIONS, applyMove, computeIssues, dayPlan, demoRoster, emptyBoard, fourCrewTwoRotation, range, skillFor,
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

  const move = (date: string, shift: string, m: Move): ScheduleView => {
    const cur = view(date, shift);
    const next = applyMove(cur.board, m, { positions: positions.map((p) => p.id), eligible: new Set(cur.members.map((x) => x.id)), leaveTypes: cur.leaveTypes });
    if (next !== cur.board) saved.set(key(date, shift), { board: next, status: cur.status === 'draft' ? 'draft' : 'changed' });
    return view(date, shift);
  };
  // Starting scenario: Amy is on sick leave on 12/7 day shift, so there is a gap to fill.
  move('2026-12-07', 'D', { type: 'leave', empId: 'E003', leaveType: '病假' });

  const later = <T,>(f: () => T): Promise<T> => new Promise((ok, no) => { try { ok(f()); } catch (e) { no(e); } });
  return {
    schedule: (date: string, shift: string) => later(() => view(date, shift)),
    move: (date: string, shift: string, m: Move) => later(() => move(date, shift, m)),
    publish: (date: string, shift: string) => later(() => {
      const cur = view(date, shift);
      saved.set(key(date, shift), { board: cur.board, status: 'published' });
      return view(date, shift);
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
