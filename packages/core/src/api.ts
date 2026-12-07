import type { BoardState, Issue } from './board';

/** Wire types shared by the server and the web app. */
export interface PositionView { id: string; label: string; kind: 'maker' | 'packer' | 'case' | 'leader' | 'mechanic'; line: number | null; model: string | null; skill: string; sort: number }
export interface MemberView { id: string; name: string; title: string; role: 'operator' | 'mechanic' | 'leader' | 'manager'; skills: string[]; isOt: boolean }
export type ScheduleStatus = 'draft' | 'published' | 'changed';
export interface ScheduleView {
  date: string; shift: string; shiftName: string; start: string; end: string; crew: string;
  status: ScheduleStatus; saved: boolean;
  board: BoardState; members: MemberView[]; positions: PositionView[]; issues: Issue[]; leaveTypes: string[];
}
export interface SkillLabel { code: string; label: string }
export interface CalendarCell { shift: string; shiftName: string; crew: string | null; status: ScheduleStatus | 'none'; gaps: number }
export interface CalendarDay { date: string; cells: CalendarCell[] }
