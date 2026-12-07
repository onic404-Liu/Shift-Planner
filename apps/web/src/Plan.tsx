import type { CalendarDay } from '@shift/core';
import { useEffect, useState } from 'react';
import { api } from './api';
import { CREW_COLOR } from './labels';

const WK = '日一二三四五六';
const STATUS = { none: '未排', draft: '草稿', published: '已發布', changed: '已發布・有修改' } as const;

export function Plan({ from, onOpen }: { from: string; onOpen: (date: string, shift: string) => void }) {
  const [days, setDays] = useState<CalendarDay[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.schedules(from, 14).then(setDays).catch((e: Error) => setErr(e.message)); }, [from]);
  if (err) return <div className="pnl">{err}</div>;
  if (!days) return <div className="pnl">載入中…</div>;
  return (
    <div className="pnl scroll"><table className="cal"><thead><tr><th>日期</th><th>日班</th><th>夜班</th></tr></thead><tbody>
      {days.map((d) => {
        const t = new Date(`${d.date}T00:00:00Z`);
        return <tr key={d.date}><td><b>{t.getUTCMonth() + 1}/{t.getUTCDate()}（{WK[t.getUTCDay()]}）</b></td>
          {d.cells.map((c) => (
            <td key={c.shift}><button onClick={() => onOpen(d.date, c.shift)} data-cell={`${d.date}-${c.shift}`}>
              <span className="crew" style={{ background: c.crew ? CREW_COLOR[c.crew] : '#888' }}>{c.crew ? `${c.crew} 組` : '—'}</span>
              <span className={`chip st-${c.status === 'none' ? 'none' : c.status}`}>{STATUS[c.status]}{c.gaps ? `・缺 ${c.gaps}` : ''}</span>
            </button></td>
          ))}</tr>;
      })}
    </tbody></table></div>
  );
}
