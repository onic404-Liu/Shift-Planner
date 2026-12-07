/** Fixed vocabulary of the plant. Machine models live in the position table and can be edited there. */
export const OP_SKILLS = ['M-A', 'M-B', 'M-C', 'P-A', 'P-B', 'P-C', 'CASE'] as const;
export const SKILLS: { code: string; label: string; kind: 'operate' | 'repair' | 'lead' }[] = [
  { code: 'M-A', label: '捲菸機-A', kind: 'operate' }, { code: 'M-B', label: '捲菸機-B', kind: 'operate' }, { code: 'M-C', label: '捲菸機-C', kind: 'operate' },
  { code: 'P-A', label: '包裝機-A', kind: 'operate' }, { code: 'P-B', label: '包裝機-B', kind: 'operate' }, { code: 'P-C', label: '包裝機-C', kind: 'operate' },
  { code: 'CASE', label: '裝箱', kind: 'operate' },
  { code: 'R-A', label: '維修-A', kind: 'repair' }, { code: 'R-B', label: '維修-B', kind: 'repair' }, { code: 'R-C', label: '維修-C', kind: 'repair' },
  { code: 'LEAD', label: '領班', kind: 'lead' },
];
export const LEAVE_TYPES = ['特休', '事假', '病假', '公假', '婚假', '喪假', '產假', '陪產假', '公傷假', '補休', '曠職'] as const;

export type PositionKind = 'maker' | 'packer' | 'case' | 'leader' | 'mechanic';
export const skillFor = (kind: PositionKind, model: string | null): string =>
  kind === 'maker' ? `M-${model}` : kind === 'packer' ? `P-${model}` : kind === 'case' ? 'CASE' : kind === 'leader' ? 'LEAD' : `R-${model}`;

export interface PositionSeed { id: string; label: string; kind: PositionKind; line: number | null; model: string | null }
const MAKER_MODELS = ['A', 'B', 'C', 'A', 'B'];
const PACKER_MODELS = ['B', 'C', 'A', 'C', 'A'];
export const POSITIONS: PositionSeed[] = [
  ...[1, 2, 3, 4, 5].flatMap((i): PositionSeed[] => [
    { id: `L${i}-M`, label: `${String(i).padStart(2, '0')} 線捲菸機`, kind: 'maker', line: i, model: MAKER_MODELS[i - 1]! },
    { id: `L${i}-P`, label: `${String(i).padStart(2, '0')} 線包裝機`, kind: 'packer', line: i, model: PACKER_MODELS[i - 1]! },
  ]),
  { id: 'CASE', label: '裝箱機', kind: 'case', line: null, model: null },
  { id: 'LEAD', label: '領班', kind: 'leader', line: null, model: null },
  ...(['A', 'B', 'C'] as const).map((m): PositionSeed => ({ id: `R-${m}`, label: `${m} 型技師`, kind: 'mechanic', line: null, model: m })),
];
