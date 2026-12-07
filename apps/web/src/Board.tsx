import { DndContext, DragOverlay, PointerSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import { positionOf, type MemberView, type Move, type PositionView, type ScheduleView } from '@shift/core';
import { useMemo, useState } from 'react';
import { ROLE_LABEL, shortSkill } from './labels';

/** The drop target is the cell under the pointer, not the cell the (wider) dragged card overlaps most. */
const underPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

interface Props { s: ScheduleView; onMove: (m: Move) => void; selected: string | null; onSelect: (id: string | null) => void }

function Card({ m, need, mini }: { m: MemberView; need?: string; mini?: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: m.id });
  const bad = need !== undefined && !m.skills.includes(need);
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} data-emp={m.id}
      className={`card${mini ? ' mini' : ''}${bad ? ' bad' : ''}${isDragging ? ' lift' : ''}`}>
      <div className="nm"><span>{m.name} <small>{m.role === 'operator' ? '' : `・${ROLE_LABEL[m.role]}`}</small></span>{m.isOt && <span className="ot">加班</span>}</div>
      {!mini && <div className="tg">{m.skills.filter((k) => k !== 'LEAD').map((k) => <i key={k} className={k === need ? 'hit' : ''}>{shortSkill(k)}</i>)}</div>}
    </div>
  );
}

function Slot({ p, s, byId, dragging, selected, onSelect, onMove, poolFit }: {
  p: PositionView; s: ScheduleView; byId: Map<string, MemberView>; dragging: MemberView | null; selected: boolean; onSelect: () => void; onMove: (m: Move) => void; poolFit: number;
}) {
  const down = p.id in s.board.down;
  const { setNodeRef, isOver } = useDroppable({ id: `pos:${p.id}`, disabled: down });
  const emp = s.board.assign[p.id];
  const hint = dragging && !down ? (dragging.skills.includes(p.skill) ? ' ok' : ' no') : '';
  const tag = p.kind === 'case' ? '裝箱 Case Packer' : p.kind === 'leader' ? '領班 Leader' : p.kind === 'mechanic' ? `技師 ${p.model} 型` : `${p.model} 型`;
  return (
    <div ref={setNodeRef} data-pos={p.id} className={`slot${down ? ' down' : ''}${hint}${isOver ? ' over' : ''}${selected ? ' focus' : ''}`}>
      <div className="sh"><span>{tag}</span>
        {(p.kind === 'maker' || p.kind === 'packer' || p.kind === 'case') &&
          <button className="mini-btn" onClick={() => onMove({ type: down ? 'up' : 'down', positionId: p.id })}>{down ? '復機' : '停機'}</button>}
      </div>
      {down ? <div className="downtxt">停機中</div>
        : emp && byId.get(emp) ? <Card m={byId.get(emp)!} need={p.skill} />
        : <button className={`empty${selected ? ' sel' : ''}`} onClick={onSelect}>{poolFit ? `缺人・待分配 ${poolFit} 人可補` : '缺人'}</button>}
    </div>
  );
}

function Zone({ id, title, count, children, className }: { id: string; title: string; count?: number; children?: React.ReactNode; className?: string }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return <div ref={setNodeRef} data-zone={id} className={`zone ${className ?? ''}${isOver ? ' over' : ''}`}><div className="zl"><span>{title}</span><span>{count || ''}</span></div>{children}</div>;
}

export function Board({ s, onMove, selected, onSelect }: Props) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [dragId, setDragId] = useState<string | null>(null);
  const byId = useMemo(() => new Map(s.members.map((m) => [m.id, m])), [s.members]);
  const dragging = dragId ? byId.get(dragId) ?? null : null;
  const pool = s.members.filter((m) => !positionOf(s.board, m.id) && !s.board.leave[m.id]);
  const fit = (skill: string) => pool.filter((m) => m.role !== 'leader' && m.skills.includes(skill));
  const pos = (id: string) => s.positions.find((p) => p.id === id)!;
  const lines = [1, 2, 3, 4, 5];

  const end = (e: DragEndEvent) => {
    setDragId(null);
    if (!e.over) return;
    const empId = String(e.active.id), to = String(e.over.id);
    if (to.startsWith('pos:')) onMove({ type: 'place', empId, to: to.slice(4) });
    else if (to.startsWith('leave:')) onMove({ type: 'leave', empId, leaveType: to.slice(6) });
    else if (to === 'pool') onMove({ type: 'unassign', empId });
  };
  const slot = (id: string) => <Slot key={id} p={pos(id)} s={s} byId={byId} dragging={dragging} selected={selected === id} onSelect={() => onSelect(selected === id ? null : id)} onMove={onMove} poolFit={fit(pos(id).skill).length} />;
  const sel = selected ? s.positions.find((p) => p.id === selected) : undefined;

  return (
    <DndContext sensors={sensors} collisionDetection={underPointer} onDragStart={(e: DragStartEvent) => setDragId(String(e.active.id))} onDragEnd={end} onDragCancel={() => setDragId(null)}>
      <div className="wrap">
        <div className="col">
          <div className="pnl">
            <div className="scroll"><div className="bd5">
              <span />{lines.map((i) => <div className="chd" key={i}><b>{String(i).padStart(2, '0')}</b><span>捲{pos(`L${i}-M`).model}・包{pos(`L${i}-P`).model}</span></div>)}
              <div className="rl">捲菸<br />Maker</div>{lines.map((i) => slot(`L${i}-M`))}
              <div className="rl">包裝<br />Packer</div>{lines.map((i) => slot(`L${i}-P`))}
              <div className="rl">支援</div>{['CASE', 'LEAD', 'R-A', 'R-B', 'R-C'].map(slot)}
            </div></div>
            <div className="iss">
              {s.issues.length === 0 ? <span className="okk">✓ 全部位置已排滿，沒有違規</span>
                : s.issues.map((i, k) => <span key={k} className={`it${i.type === 'leader-sub' ? ' info' : ''}`}>{i.message}</span>)}
            </div>
          </div>
          {sel && !s.board.assign[sel.id] && (
            <div className="pnl fixp">
              <div className="ph"><h3>補人：{sel.label}（需要 {shortSkill(sel.skill)}）</h3><button className="sm" onClick={() => onSelect(null)}>關閉</button></div>
              <div className="sub">① 待分配（優先）</div>
              {fit(sel.skill).length ? fit(sel.skill).map((m) => (
                <div className="crow" key={m.id}><span><b>{m.name}</b></span><button className="sm pri" onClick={() => { onMove({ type: 'place', empId: m.id, to: sel.id }); onSelect(null); }}>直接補上</button></div>
              )) : <p className="note">待分配中沒有會這項技能的人。</p>}
              <div className="sub" style={{ marginTop: 10 }}>② 加班（其他班組）</div>
              <p className="note">加班邀請與法規檢查將在第 5 階段加入。</p>
            </div>
          )}
        </div>
        <div className="side">
          <div className="pnl"><div className="ph"><h3>待分配</h3><span className="note">{pool.length} 人・拖進來＝移出位置</span></div>
            <Zone id="pool" title="" className="pool">{pool.map((m) => <Card key={m.id} m={m} mini />)}</Zone></div>
          <div className="pnl"><div className="ph"><h3>請假區</h3><span className="note">拖進假別＝請整班</span></div>
            <div className="leaves">{s.leaveTypes.map((l) => {
              const ids = Object.keys(s.board.leave).filter((id) => s.board.leave[id] === l);
              return <Zone key={l} id={`leave:${l}`} title={l} count={ids.length}>{ids.map((id) => byId.get(id) && <Card key={id} m={byId.get(id)!} mini />)}</Zone>;
            })}</div></div>
        </div>
      </div>
      <DragOverlay>{dragging ? <div className="card ghost"><div className="nm"><span>{dragging.name}</span></div></div> : null}</DragOverlay>
    </DndContext>
  );
}
