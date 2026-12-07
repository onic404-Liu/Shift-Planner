import type { ScheduleView } from '@shift/core';
import { useEffect, useState } from 'react';
import { api, type TemplateDay, type TemplateView } from './api';

const RANGES = [{ days: 1, label: '只有這一天' }, { days: 7, label: '未來 7 天' }, { days: 14, label: '未來 14 天' }];

export function TemplateDialog({ s, onClose, onChanged, say }: { s: ScheduleView; onClose: () => void; onChanged: () => void; say: (t: string) => void }) {
  const [list, setList] = useState<TemplateView[]>([]);
  const [sel, setSel] = useState('');
  const [days, setDays] = useState(1);
  const [prev, setPrev] = useState<TemplateDay[] | null>(null);
  const [name, setName] = useState('');
  const err = (e: Error) => say(e.message);
  const reload = (keep?: string) => api.templates(s.crew).then((l) => { setList(l); setSel(keep && l.some((t) => t.id === keep) ? keep : l[0]?.id ?? ''); }).catch(err);
  useEffect(() => { void reload(); }, [s.crew]);
  useEffect(() => { setPrev(null); }, [sel, days]);

  const preview = () => api.previewTemplate(sel, s.date, days).then(setPrev).catch(err);
  const apply = () => api.applyTemplate(sel, s.date, days).then((r) => {
    say(`已套用到 ${r.length} 個班別${r.some((d) => d.conflicts.length) ? '，部分人員因請假或調組沒有排入' : ''}`);
    onChanged(); onClose();
  }).catch(err);
  const save = () => api.saveTemplate(name, s.date, s.shift).then((t) => { say(`已存成模板「${t.name}」`); setName(''); void reload(t.id); }).catch(err);
  const remove = () => api.deleteTemplate(sel).then(() => { say('已刪除模板'); void reload(); }).catch(err);
  const cur = list.find((t) => t.id === sel);

  return (
    <div className="modal" role="dialog" aria-label="模板" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mbox">
        <div className="ph"><h2>{s.crew} 組模板</h2><button className="sm" onClick={onClose}>關閉</button></div>
        <h3>套用模板</h3>
        <div className="top">
          <select value={sel} onChange={(e) => setSel(e.target.value)} aria-label="選擇模板">{list.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? '（預設）' : ''}</option>)}</select>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="套用範圍">{RANGES.map((r) => <option key={r.days} value={r.days}>{r.label}</option>)}</select>
          <button onClick={preview} disabled={!sel}>預覽</button>
          <button className="pri" onClick={apply} disabled={!sel}>套用</button>
          {cur && !cur.isDefault && <button onClick={remove}>刪除</button>}
        </div>
        <p className="note">範圍只會套用到 {s.crew} 組上班的班別。已請假或已調組的人不會排入。</p>
        {prev && (prev.length === 0 ? <p className="note">這段期間 {s.crew} 組沒有班。</p> : (
          <table className="pv"><thead><tr><th>日期</th><th>班別</th><th>缺口</th><th>衝突</th></tr></thead><tbody>
            {prev.map((d) => <tr key={d.date + d.shift}><td>{d.date.slice(5).replace('-', '/')}</td><td>{d.shiftName}</td>
              <td className={d.gaps ? 'bad' : ''}>{d.gaps || '無'}</td><td>{d.conflicts.length ? d.conflicts.join('；') : '無'}</td></tr>)}
          </tbody></table>
        ))}
        <h3 className="mt">把目前的配置存成模板</h3>
        <div className="top"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="模板名稱，例如：3 號線停機配置" aria-label="模板名稱" style={{ width: 260 }} />
          <button onClick={save} disabled={!name.trim()}>儲存</button></div>
        <p className="note">會記下目前每個人的位置和停機的機台。</p>
      </div>
    </div>
  );
}
