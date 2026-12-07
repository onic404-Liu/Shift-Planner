import { describe, expect, it } from 'vitest';
import { MANAGER_ID, cancel, decide, expire, newInvite, respond, type Invite } from '../src';

const T0 = 1_000_000;
const make = (emps = ['a', 'b', 'c'], minutes = 30): Invite => newInvite({ id: 'OT-1', date: '2026-12-11', shift: 'D', positionId: 'L2-M', title: '12/11 日班 02 線捲菸機', empIds: emps, now: T0, minutes }).invite;

describe('加班邀請', () => {
  it('同時邀請多人：每人收到邀請，期限依分鐘計算', () => {
    const s = newInvite({ id: 'x', date: 'd', shift: 'D', positionId: 'p', title: 't', empIds: ['a', 'b'], now: T0, minutes: 30 });
    expect(s.messages).toEqual([{ to: 'a', kind: 'invite' }, { to: 'b', kind: 'invite' }]);
    expect(s.invite.expiresAt - s.invite.createdAt).toBe(30 * 60_000);
    expect(s.invite.status).toBe('pending');
  });
  it('沒有邀請對象、期限無效：拒絕建立', () => {
    expect(() => make([])).toThrow();
    expect(() => make(['a'], 0)).toThrow();
  });
  it('第一位同意且沒有違規：成立；其他人收到「已額滿」', () => {
    const s = respond(make(), 'b', true, []);
    expect(s.invite.status).toBe('filled'); expect(s.fill).toBe('b'); expect(s.invite.acceptedBy).toBe('b');
    expect(s.invite.responses).toEqual({ a: 'full', b: 'yes', c: 'full' });
    expect(s.messages.filter((m) => m.to !== 'b').map((m) => m.to)).toEqual(['a', 'c']);
  });
  it('先同意的人得；之後才回覆的人只會收到「已額滿」，不會改變結果', () => {
    const first = respond(make(), 'b', true, []);
    const late = respond(first.invite, 'a', true, []);
    expect(late.invite).toBe(first.invite); expect(late.fill).toBeUndefined();
    expect(late.messages).toHaveLength(1); expect(late.messages[0]!.to).toBe('a');
  });
  it('同意但違反法規：進入待核准，通知經理；員工被告知需要核准；不會先排進班表', () => {
    const s = respond(make(), 'a', true, ['休息不足 11 小時']);
    expect(s.invite.status).toBe('approval'); expect(s.fill).toBeUndefined(); expect(s.invite.violations).toEqual(['休息不足 11 小時']);
    expect(s.messages).toContainEqual({ to: MANAGER_ID, kind: 'approval' });
    expect(s.messages.some((m) => m.to === 'a' && m.text?.includes('經理核准'))).toBe(true);
  });
  it('經理核准：成立並排入；駁回：結束並通知員工', () => {
    const ap = respond(make(), 'a', true, ['x']).invite;
    const ok = decide(ap, true); expect(ok.invite.status).toBe('filled'); expect(ok.fill).toBe('a');
    const no = decide(ap, false); expect(no.invite.status).toBe('rejected'); expect(no.fill).toBeUndefined(); expect(no.messages[0]!.to).toBe('a');
  });
  it('不是待核准的邀請不能核准；核准過的不能再核准', () => {
    expect(() => decide(make(), true)).toThrow();
    expect(() => decide(decide(respond(make(), 'a', true, ['x']).invite, true).invite, true)).toThrow();
  });
  it('有人拒絕：繼續等其他人；全部拒絕：結束並通知經理', () => {
    const one = respond(make(), 'a', false, []); expect(one.invite.status).toBe('pending');
    const all = respond(respond(one.invite, 'b', false, []).invite, 'c', false, []);
    expect(all.invite.status).toBe('declined'); expect(all.messages).toEqual([expect.objectContaining({ to: MANAGER_ID })]);
  });
  it('重複回覆同一封邀請：忽略', () => {
    const s = respond(make(), 'a', false, []);
    expect(respond(s.invite, 'a', true, []).invite).toBe(s.invite);
  });
  it('不在名單內的人回覆：拒絕', () => expect(() => respond(make(), 'zzz', true, [])).toThrow());
  it('逾時：未回覆的人標記逾時並通知；剛好到期那一刻還沒逾時', () => {
    const inv = make();
    expect(expire(inv, inv.expiresAt).invite.status).toBe('pending');
    const s = expire(inv, inv.expiresAt + 1);
    expect(s.invite.status).toBe('expired'); expect(Object.values(s.invite.responses)).toEqual(['timeout', 'timeout', 'timeout']);
    expect(s.messages.map((m) => m.to)).toEqual(['a', 'b', 'c', MANAGER_ID]);
  });
  it('逾時後才回覆：收到「已結束」，不會成立', () => {
    const e = expire(make(), T0 + 31 * 60_000).invite;
    const s = respond(e, 'a', true, []);
    expect(s.invite.status).toBe('expired'); expect(s.fill).toBeUndefined(); expect(s.messages[0]!.text).toContain('已額滿或已結束');
  });
  it('待核准的邀請不會逾時（等經理處理）', () => {
    const ap = respond(make(), 'a', true, ['x']).invite;
    expect(expire(ap, ap.expiresAt + 10 * 60_000).invite.status).toBe('approval');
  });
  it('取消：通知還在等的人；已結束的邀請取消沒有效果', () => {
    const c = cancel(make(['a', 'b']), '缺口已補上');
    expect(c.invite.status).toBe('cancelled'); expect(c.messages.map((m) => m.to)).toEqual(['a', 'b']);
    expect(cancel(c.invite).messages).toEqual([]);
  });
  it('不會修改傳入的邀請物件', () => {
    const inv = make(); const snap = JSON.stringify(inv);
    respond(inv, 'a', true, ['x']); expire(inv, inv.expiresAt + 1); cancel(inv);
    expect(JSON.stringify(inv)).toBe(snap);
  });
});
