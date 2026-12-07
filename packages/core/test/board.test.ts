import { describe, expect, it } from 'vitest';
import { applyMove, boardIssues, emptyBoard, sameBoard, MoveError, positionOf, type BoardState, type MoveContext } from '../src';

const positions = [
  { id: 'L1-M', label: '01 線捲菸機', skill: 'M-A' }, { id: 'L1-P', label: '01 線包裝機', skill: 'P-B' },
  { id: 'CASE', label: '裝箱機', skill: 'CASE' }, { id: 'LEAD', label: '領班', skill: 'LEAD' },
];
const ctx: MoveContext = { positions: positions.map((p) => p.id), eligible: new Set(['leo', 'john', 'steve', 'joe', 'out']), leaveTypes: ['病假', '特休'] };
const base = (): BoardState => ({ assign: { 'L1-M': 'leo', 'L1-P': 'john', CASE: 'steve', LEAD: 'joe' }, leave: {}, down: {}, ot: [] });
const skills: Record<string, string[]> = { leo: ['M-A'], john: ['P-B', 'M-A'], steve: ['CASE'], joe: ['LEAD', 'P-B'], out: ['M-A'] };
const issues = (b: BoardState) => boardIssues(positions, b, (id) => skills[id] ?? [], (id) => id, 'joe');

describe('applyMove', () => {
  it('不會修改傳入的狀態', () => {
    const b = base(); const snapshot = JSON.stringify(b);
    applyMove(b, { type: 'leave', empId: 'leo', leaveType: '病假' }, ctx);
    expect(JSON.stringify(b)).toBe(snapshot);
  });
  it('拖到有人的位置：兩人互換', () => {
    const b = applyMove(base(), { type: 'place', empId: 'leo', to: 'L1-P' }, ctx);
    expect([b.assign['L1-M'], b.assign['L1-P']]).toEqual(['john', 'leo']);
  });
  it('待分配的人拖到有人的位置：原本的人回到待分配', () => {
    const b = applyMove(base(), { type: 'place', empId: 'out', to: 'L1-M' }, ctx);
    expect(b.assign['L1-M']).toBe('out');
    expect(positionOf(b, 'leo')).toBeUndefined();
  });
  it('拖到空位：原位置變空', () => {
    const b = applyMove(applyMove(base(), { type: 'unassign', empId: 'leo' }, ctx), { type: 'place', empId: 'john', to: 'L1-M' }, ctx);
    expect(b.assign).toEqual({ 'L1-M': 'john', CASE: 'steve', LEAD: 'joe' });
  });
  it('請假：離開位置並記錄假別；再拖回位置會取消請假', () => {
    const l = applyMove(base(), { type: 'leave', empId: 'leo', leaveType: '病假' }, ctx);
    expect(l.leave).toEqual({ leo: '病假' }); expect(positionOf(l, 'leo')).toBeUndefined();
    const back = applyMove(l, { type: 'place', empId: 'leo', to: 'L1-M' }, ctx);
    expect(back.leave).toEqual({}); expect(back.assign['L1-M']).toBe('leo');
  });
  it('未知假別、不在名單的人、不存在的位置都會被拒絕', () => {
    expect(() => applyMove(base(), { type: 'leave', empId: 'leo', leaveType: '亂寫' }, ctx)).toThrow(MoveError);
    expect(() => applyMove(base(), { type: 'place', empId: 'ghost', to: 'L1-M' }, ctx)).toThrow(MoveError);
    expect(() => applyMove(base(), { type: 'place', empId: 'leo', to: 'NOPE' }, ctx)).toThrow(MoveError);
  });
  it('停機：原本的人移到待分配；不能把人放進停機機台；復機時排回原人', () => {
    const d = applyMove(base(), { type: 'down', positionId: 'CASE' }, ctx);
    expect(d.assign.CASE).toBeUndefined(); expect(d.down).toEqual({ CASE: 'steve' });
    expect(() => applyMove(d, { type: 'place', empId: 'out', to: 'CASE' }, ctx)).toThrow('停機');
    const up = applyMove(d, { type: 'up', positionId: 'CASE' }, ctx);
    expect(up.assign.CASE).toBe('steve'); expect(up.down).toEqual({});
  });
  it('復機時原本的人已請假或已排到別處，就不硬排回去', () => {
    const d = applyMove(base(), { type: 'down', positionId: 'CASE' }, ctx);
    const sick = applyMove(d, { type: 'leave', empId: 'steve', leaveType: '病假' }, ctx);
    expect(applyMove(sick, { type: 'up', positionId: 'CASE' }, ctx).assign.CASE).toBeUndefined();
    const moved = applyMove(d, { type: 'place', empId: 'steve', to: 'L1-M' }, ctx);
    expect(applyMove(moved, { type: 'up', positionId: 'CASE' }, ctx).assign.CASE).toBeUndefined();
  });
  it('停機再停機、復機再復機都不會出錯（冪等）', () => {
    const d = applyMove(base(), { type: 'down', positionId: 'CASE' }, ctx);
    expect(applyMove(d, { type: 'down', positionId: 'CASE' }, ctx)).toBe(d);
    expect(applyMove(base(), { type: 'up', positionId: 'CASE' }, ctx).down).toEqual({});
  });
});

describe('boardIssues', () => {
  it('排滿且技能都對：沒有問題', () => expect(issues(base())).toEqual([]));
  it('缺人與技能不符各自回報（Steve 與 John 互換後，兩人都不會對方的機台）', () => {
    const b = applyMove(applyMove(base(), { type: 'leave', empId: 'leo', leaveType: '病假' }, ctx), { type: 'place', empId: 'steve', to: 'L1-P' }, ctx);
    expect(issues(b).map((i) => [i.type, i.positionId])).toEqual([['gap', 'L1-M'], ['skill', 'L1-P'], ['skill', 'CASE']]);
  });
  it('停機的機台不算缺人', () => expect(issues(applyMove(base(), { type: 'down', positionId: 'CASE' }, ctx))).toEqual([]));
  it('領班頂替其他位置：領班位置不算缺人，另外提示頂替', () => {
    const b = applyMove(applyMove(base(), { type: 'leave', empId: 'john', leaveType: '特休' }, ctx), { type: 'place', empId: 'joe', to: 'L1-P' }, ctx);
    expect(issues(b).map((i) => i.type)).toEqual(['leader-sub']);
  });
  it('空看板：每個位置都缺人', () => expect(issues(emptyBoard())).toHaveLength(4));
});

describe('sameBoard', () => {
  it('內容相同但欄位順序不同：視為相同', () => {
    const a: BoardState = { assign: { x: '1', y: '2' }, leave: { a: '病假', b: '特休' }, down: {}, ot: ['p', 'q'] };
    const b: BoardState = { assign: { y: '2', x: '1' }, leave: { b: '特休', a: '病假' }, down: {}, ot: ['q', 'p'] };
    expect(sameBoard(a, b)).toBe(true);
  });
  it('任何一處不同：視為不同', () => {
    const a: BoardState = { assign: { x: '1' }, leave: {}, down: {}, ot: [] };
    expect(sameBoard(a, { ...a, assign: { x: '2' } })).toBe(false);
    expect(sameBoard(a, { ...a, leave: { z: '病假' } })).toBe(false);
    expect(sameBoard(a, { ...a, down: { x: null } })).toBe(false);
    expect(sameBoard(a, { ...a, ot: ['z'] })).toBe(false);
  });
});
