export const shortSkill = (code: string): string =>
  code === 'CASE' ? '裝箱' : code === 'LEAD' ? '領班' : code.startsWith('M-') ? `捲${code.slice(2)}` : code.startsWith('P-') ? `包${code.slice(2)}` : code.startsWith('R-') ? `修${code.slice(2)}` : code;
export const ROLE_LABEL = { operator: '作業員', mechanic: '技師', leader: '領班', manager: '經理' } as const;

export const DEMO_DATE = '2026-12-07';
export const todayLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const CREW_COLOR: Record<string, string> = { A: 'var(--cA)', B: 'var(--cB)', C: 'var(--cC)', D: 'var(--cD)' };
