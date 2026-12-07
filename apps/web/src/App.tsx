import type { Move, ScheduleView, ShiftSlot } from '@shift/core';
import { useCallback, useEffect, useState } from 'react';
import { api, isDemo } from './api';
import { Board } from './Board';
import { CREW_COLOR, DEMO_DATE, todayLocal } from './labels';
import { Plan } from './Plan';
import { TemplateDialog } from './TemplateDialog';

const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const STATUS = { draft: ['草稿', 'draft'], published: ['已發布', 'published'], changed: ['已發布・有修改', 'changed'] } as const;

export function App() {
  const [view, setView] = useState<'board' | 'plan'>('board');
  const [date, setDate] = useState(isDemo ? DEMO_DATE : todayLocal());
  const [shift, setShift] = useState('D');
  const [shifts, setShifts] = useState<ShiftSlot[]>([]);
  const [s, setS] = useState<ScheduleView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [toast, setToast] = useState('');
  const [tplOpen, setTplOpen] = useState(false);

  const say = useCallback((t: string) => { setToast(t); window.setTimeout(() => setToast(''), 2800); }, []);

  useEffect(() => { api.dayShifts(date).then(setShifts).catch((e: Error) => setMsg(e.message)); }, [date]);
  useEffect(() => {
    if (view !== 'board') return;
    setMsg(''); setSelected(null);
    api.schedule(date, shift).then(setS).catch((e: Error) => { setS(null); setMsg(e.message); });
  }, [date, shift, view]);

  const move = (m: Move) => { api.move(date, shift, m).then(setS).catch((e: Error) => say(e.message)); };
  const reload = () => api.schedule(date, shift).then(setS).catch((e: Error) => say(e.message));
  const undo = () => api.undo(date, shift).then((v) => { setS(v); say('已復原上一步'); }).catch((e: Error) => say(e.message));
  const auto = () => api.auto(date, shift).then(({ schedule, unfilled }) => {
    setS(schedule); setSelected(null);
    const names = unfilled.map((id) => schedule.positions.find((p) => p.id === id)?.label ?? id);
    say(unfilled.length ? `自動排班完成，還有 ${unfilled.length} 個位置沒人可排：${names.join('、')}` : '自動排班完成，全部位置已排滿');
  }).catch((e: Error) => say(e.message));
  const publish = () => api.publish(date, shift).then((v) => { setS(v); say('已發布'); }).catch((e: Error) => say(e.message));
  const st = s ? STATUS[s.status] : null;

  return (
    <div className="app">
      <nav>
        <div className="brand">輪班排班系統</div>
        <a className={view === 'board' ? 'on' : ''} href="#board" onClick={() => setView('board')}>排班看板</a>
        <a className={view === 'plan' ? 'on' : ''} href="#plan" onClick={() => setView('plan')}>多日預排</a>
        <div className="me">王經理（經理）<br />{isDemo ? '展示版：資料只存在這個頁面，重新整理會恢復' : '員工與 HR 為模擬資料'}</div>
      </nav>
      <main>
        <div className="top">
          {view === 'board' && s && <><span className="crew" style={{ background: CREW_COLOR[s.crew] }}>{s.crew} 組</span><b className="nw">{s.shiftName} {s.start}–{s.end}</b>{st && <span className={`chip st-${st[1]}`}>{st[0]}</span>}</>}
          <h1 className="vh">{view === 'board' ? '排班看板' : '多日預排'}</h1>
          <button onClick={() => setDate(addDays(date, -1))} aria-label="前一天">◀</button>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="日期" />
          <button onClick={() => setDate(addDays(date, 1))} aria-label="後一天">▶</button>
          {view === 'board' && <div className="seg">{(shifts.length ? shifts : [{ code: 'D', name: '日班' }, { code: 'N', name: '夜班' }]).map((x) =>
            <button key={x.code} className={shift === x.code ? 'on' : ''} onClick={() => setShift(x.code)}>{x.name}</button>)}</div>}
          <span className="sp" />
          {view === 'board' && s && <>
            <button onClick={() => setTplOpen(true)}>模板</button><button onClick={undo}>復原</button><button onClick={auto}>自動排班</button>
            <button className="pri" onClick={publish}>發布</button></>}
        </div>
        {view === 'plan' ? <Plan from={date} onOpen={(d, sh) => { setDate(d); setShift(sh); setView('board'); }} />
          : s ? <Board s={s} onMove={move} selected={selected} onSelect={setSelected} />
          : <div className="pnl">{msg || '載入中…'}</div>}
      </main>
      {tplOpen && s && <TemplateDialog s={s} onClose={() => setTplOpen(false)} onChanged={reload} say={say} />}
      <div className={`toast${toast ? ' on' : ''}`} role="status">{toast}</div>
    </div>
  );
}
