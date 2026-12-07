/**
 * Overtime invitation state machine (pure). Several people are invited at once; the first to say yes wins.
 * A yes that breaks a labour rule waits for the manager. Persistence and notification are done by the caller from the returned Step.
 */
export const MANAGER_ID = 'M001';

export type InviteStatus = 'pending' | 'approval' | 'filled' | 'expired' | 'declined' | 'rejected' | 'cancelled';
export type Response = 'wait' | 'yes' | 'no' | 'full' | 'timeout';

export interface Invite {
  id: string; date: string; shift: string; positionId: string; title: string;
  status: InviteStatus; createdAt: number; expiresAt: number; acceptedBy: string | null; violations: string[];
  responses: Record<string, Response>;
}
export interface OutMessage { to: string; kind: 'invite' | 'approval' | 'text'; text?: string }
/** What happened: the new invite, messages to send, and who (if anyone) now has to be put on the schedule. */
export interface Step { invite: Invite; messages: OutMessage[]; fill?: string }

const text = (to: string, t: string): OutMessage => ({ to, kind: 'text', text: t });
const done = (inv: Invite): Step => ({ invite: inv, messages: [] });
const clone = (inv: Invite): Invite => ({ ...inv, violations: [...inv.violations], responses: { ...inv.responses } });
export const isOpen = (inv: Invite): boolean => inv.status === 'pending' || inv.status === 'approval';

export function newInvite(p: { id: string; date: string; shift: string; positionId: string; title: string; empIds: readonly string[]; now: number; minutes: number }): Step {
  if (p.empIds.length === 0) throw new Error('至少要邀請一位');
  if (!(p.minutes > 0)) throw new Error('回覆期限必須大於 0');
  const invite: Invite = { id: p.id, date: p.date, shift: p.shift, positionId: p.positionId, title: p.title, status: 'pending', createdAt: p.now,
    expiresAt: p.now + p.minutes * 6e4, acceptedBy: null, violations: [], responses: Object.fromEntries(p.empIds.map((e) => [e, 'wait' as Response])) };
  return { invite, messages: p.empIds.map((to) => ({ to, kind: 'invite' as const })) };
}

/** A pending invite past its deadline expires; everyone who has not answered is told. */
export function expire(inv: Invite, now: number): Step {
  if (inv.status !== 'pending' || now <= inv.expiresAt) return done(inv);
  const next = clone(inv); next.status = 'expired';
  const messages: OutMessage[] = [];
  for (const [e, r] of Object.entries(next.responses)) if (r === 'wait') { next.responses[e] = 'timeout'; messages.push(text(e, `${inv.title} 的加班邀請已逾時。`)); }
  messages.push(text(MANAGER_ID, `${inv.title} 的加班邀請逾時，沒有人回覆同意。`));
  return { invite: next, messages };
}

/** `violations` are the labour-rule problems of this person working this shift, computed by the caller at answer time. */
export function respond(inv: Invite, empId: string, yes: boolean, violations: readonly string[]): Step {
  if (!(empId in inv.responses)) throw new Error('這個人不在邀請名單內');
  if (inv.status !== 'pending') return { invite: inv, messages: [text(empId, `${inv.title} 的加班已額滿或已結束，謝謝你。`)] };
  if (inv.responses[empId] !== 'wait') return done(inv);
  const next = clone(inv);
  if (!yes) {
    next.responses[empId] = 'no';
    if (Object.values(next.responses).every((r) => r !== 'wait')) {
      next.status = 'declined';
      return { invite: next, messages: [text(MANAGER_ID, `${inv.title}：所有被邀請的人都無法加班，請重新邀請其他人。`)] };
    }
    return done(next);
  }
  next.responses[empId] = 'yes'; next.acceptedBy = empId;
  const messages: OutMessage[] = [];
  for (const [e, r] of Object.entries(next.responses)) if (r === 'wait') { next.responses[e] = 'full'; messages.push(text(e, `${inv.title} 已由其他同仁承接，謝謝你。`)); }
  if (violations.length) {
    next.status = 'approval'; next.violations = [...violations];
    messages.push({ to: MANAGER_ID, kind: 'approval' }, text(empId, `已收到你同意加班（${inv.title}）。這次涉及法規限制，經理核准後才會成立。`));
    return { invite: next, messages };
  }
  next.status = 'filled';
  messages.push(text(empId, `加班成立：${inv.title}。`));
  return { invite: next, messages, fill: empId };
}

export function decide(inv: Invite, approve: boolean): Step {
  if (inv.status !== 'approval' || !inv.acceptedBy) throw new Error('這筆邀請不需要核准，或已經處理過');
  const next = clone(inv);
  if (approve) { next.status = 'filled'; return { invite: next, messages: [text(inv.acceptedBy, `經理已核准，加班成立：${inv.title}。`)], fill: inv.acceptedBy }; }
  next.status = 'rejected';
  return { invite: next, messages: [text(inv.acceptedBy, `經理未核准 ${inv.title} 的加班。`)] };
}

/** `reason` explains why, e.g. the manager cancelled it or the seat was filled another way. */
export function cancel(inv: Invite, reason = '邀請已取消'): Step {
  if (!isOpen(inv)) return done(inv);
  const next = clone(inv); next.status = 'cancelled';
  const messages = Object.entries(next.responses).filter(([, r]) => r === 'wait' || r === 'yes').map(([e]) => text(e, `${inv.title}：${reason}。`));
  return { invite: next, messages };
}
