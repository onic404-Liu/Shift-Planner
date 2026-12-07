import { OP_SKILLS, POSITIONS } from '../domain';

const NAMES: Record<string, string> = {
  A: 'Leo John Amy Mary Tom Ken Sam Bob Ivy Ray Steven Joe Chen Lin Wu',
  B: 'Alex Ben Cindy David Eric Fiona Gary Helen Ian Jack Kevin Linda Huang Tsai Lee',
  C: 'Mike Nancy Oscar Peter Quinn Rose Tony Una Vicky Will Yuki Zoe Kuo Hsu Yang',
  D: 'Allen Betty Carl Daisy Evan Frank Grace Henry Irene Jason Kelly Louis Chang Liu Lai',
};
export const CREW_IDS = ['A', 'B', 'C', 'D'] as const;

export interface DemoPerson { empNo: string; name: string; title: string; crew: string; homePosition: string; skills: string[] }

/** 4 crews x 15 people in position order (L1-M, L1-P, ... CASE, LEAD, R-A, R-B, R-C). Deterministic. */
export function demoRoster(): DemoPerson[] {
  const out: DemoPerson[] = [];
  let n = 0;
  CREW_IDS.forEach((crew, ci) => {
    const names = NAMES[crew]!.split(' ');
    POSITIONS.forEach((pos, i) => {
      const home = pos.kind === 'leader' ? 'LEAD' : pos.kind === 'mechanic' ? `R-${pos.model}` : pos.kind === 'case' ? 'CASE' : `${pos.kind === 'maker' ? 'M' : 'P'}-${pos.model}`;
      const skills = new Set([home]);
      if (pos.kind === 'maker' || pos.kind === 'packer' || pos.kind === 'case') {
        const extra = 1 + ((i + ci) % 2);
        for (let j = 0; j < extra; j++) skills.add(OP_SKILLS[(i * 3 + ci * 2 + j * 2 + 1) % 7]!);
      } else if (pos.kind === 'leader') {
        for (let j = 0; j < 4; j++) skills.add(OP_SKILLS[(ci + j * 2) % 7]!);
      }
      const title = pos.kind === 'leader' ? '領班' : pos.kind === 'mechanic' ? '維修技師' : '作業員';
      out.push({ empNo: `E${String(++n).padStart(3, '0')}`, name: names[i]!, title, crew, homePosition: pos.id, skills: [...skills] });
    });
  });
  return out;
}
