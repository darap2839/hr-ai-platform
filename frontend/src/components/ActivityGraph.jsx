import { useId, useLayoutEffect, useRef, useState } from 'react';
import { labels } from './CompetenceGraph';

const colors = { supported: '#16804a', unknown: '#b67d00', contradicted: '#c83737', conflict: '#7c3aed', empty: '#858fa0' };
const dash = { unknown: '7 5', conflict: '10 4 2 4', contradicted: '2 3' };
const keyOf = e => JSON.stringify([e.source, e.context, e.text]);
const FILTERS = { all: 'Все требования', supported: 'Поддержаны', unknown: 'Нужно уточнить',
  contradicted: 'Противоречия', conflict: 'Конфликты', required: 'Обязательные' };

/** Упорядочить фрагменты по среднему положению связанных требований. */
export function graphLayout(rows) {
  const sources = new Map();
  const links = [];
  rows.forEach((row, index) => {
    const seen = new Set();
    row.edges.forEach(edge => {
      const key = index + ':' + keyOf(edge.evidence);
      const signature = JSON.stringify([key, edge.relation, edge.state]);
      if (seen.has(signature)) return;
      seen.add(signature);
      if (!sources.has(key)) sources.set(key, { key, evidence: edge.evidence, targets: [] });
      sources.get(key).targets.push(index);
      links.push({ key, index, row, edge });
    });
  });
  const center = node => node.targets.reduce((a,b) => a+b, 0) / node.targets.length;
  return { sources: [...sources.values()].sort((a,b) => center(a)-center(b)), links };
}

/** SVG с группировкой повторяющихся фрагментов внутри одного требования и отдельными изолированными требованиями. */
export default function ActivityGraph({ data, sources: references = [] }) {
  const uid = useId().replace(/:/g, '');
  const viewport = useRef(null);
  const [width, setWidth] = useState(940);
  const [zoom, setZoom] = useState(1);
  const [selected, select] = useState(null);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [group, setGroup] = useState(0);
  useLayoutEffect(() => {
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const filtered = data.rows.filter(r => filter === 'all' || filter === r.state ||
    (filter === 'required' && r.requirement.mandatory));
  const rows = filtered.slice(page*6,page*6+6);
  const [expanded,setExpanded]=useState(false);
  // Соседние строки не делят координату источника. В обзоре видны оба полюса конфликта.
  const overview=rows.map(row=>{
    if(row.state==='unknown') return row;
    const statuses=row.state==='conflict'?['supported','contradicted']:[row.state];
    return {...row,edges:statuses.map(state=>row.edges.find(e=>e.state===state)).filter(Boolean)};
  });
  const { sources, links } = graphLayout(expanded?rows:overview);
  const left = sources.slice(group*8,group*8+8);
  const shown = links.filter(l => left.some(s => s.key === l.key));
  const w = Math.max(750, Math.floor(width));
  const h = Math.max(rows.length,left.length,1)*62+28;
  const nodeWidth = Math.floor(w*.36);
  const y = (i,n) => 26 + (i+.5)*(h-26)/n;
  const chosen = l => !selected || (selected.key == null || selected.key === l.key) &&
    (selected.index == null || selected.index === l.index) && (!selected.edge || selected.edge === l.edge);
  const active = shown.filter(chosen);
  const reset = () => { select(null); setGroup(0); };
  function node(id, x, cy, title, state, highlight, choice, required = false) {
    return <g key={id} opacity={!selected || highlight ? 1 : .4}>
      <rect x={x} y={cy-26} width={nodeWidth} height={52} rx={10}
        fill={selected && highlight ? '#eff6ff' : '#fff'}
        stroke={selected && highlight ? '#0b73ff' : state ? colors[state] : '#cdd8e7'} strokeWidth={selected && highlight ? 2 : 1.3} />
      <foreignObject x={x} y={cy-26} width={nodeWidth} height={52}>
        <button type="button" className="activity-node" aria-pressed={Boolean(selected && highlight)}
          title={title} aria-label={title} onClick={() => select(choice)}>
          {required && <b title="Обязательное требование">★</b>}
          <span>{title}</span>
        </button>
      </foreignObject>
    </g>;
  }
  return <section className="card activity-graph">
    <div className="match-bar">
      <h2>Граф соответствия</h2>
      <div className="graph-tools">
        {rows.some((r,i)=>r.edges.length>overview[i].edges.length)&&
          <button className="secondary-button" onClick={()=>{reset();setExpanded(!expanded);}}>
            {expanded?'Основные связи':'Все связи'}</button>}
        <select aria-label="Фильтр требований" value={filter} onChange={e => { setFilter(e.target.value); setPage(0); reset(); }}>
          {Object.entries(FILTERS).map(([v,t]) => <option key={v} value={v}>{t}</option>)}
        </select>
        {filtered.length>6 && <button className="secondary-button" onClick={() => {setPage((page+1)%Math.ceil(filtered.length/6));reset();}}>
          Требования {page+1}/{Math.ceil(filtered.length/6)} →</button>}
        {sources.length>8 && <button className="secondary-button" onClick={() => {setGroup((group+1)%Math.ceil(sources.length/8));select(null);}}>
          Фрагменты {group+1}/{Math.ceil(sources.length/8)} →</button>}
        <button className="secondary-button" onClick={() => setZoom(zoom===1 ? 1.3 : 1)}>{zoom===1?'Увеличить':'Обычный размер'}</button>
      </div>
    </div>
    <div className="graph-viewport" ref={viewport}>
      {!rows.length ? <p>Нет требований для выбранного фильтра.</p> :
      <svg width={w*zoom} height={h*zoom} viewBox={'0 0 '+w+' '+h} aria-label="Связи сведений профиля с требованиями">
        <defs>{Object.entries(colors).map(([state,color]) => <marker id={uid+state} key={state} markerWidth="8" markerHeight="8"
          refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L8 4L0 8Z" fill={color}/></marker>)}</defs>
        <text x="6" y="17">Сведения кандидата</text><text x={w-nodeWidth-5} y="17">Требования предприятия</text>
        {shown.map((link,i) => {
          const {row,edge,key,index} = link;
          const state = row.state==='conflict' ? 'conflict' : edge.state;
          const incoming = shown.filter(l => l.index===index);
          const offset = (incoming.indexOf(link)-(incoming.length-1)/2)*Math.min(10,40/incoming.length);
          const a = y(left.findIndex(s=>s.key===key),left.length), b = y(index,rows.length)+offset;
          const d = 'M'+(nodeWidth+5)+' '+a+' C'+w*.49+' '+a+' '+w*.51+' '+b+' '+(w-nodeWidth-7)+' '+b;
          return <g key={i} role="button" tabIndex={0} aria-label={'Связь с требованием «'+row.requirement.name+'» — '+labels[edge.state]}
            onClick={()=>select(link)} onKeyDown={e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();select(link);}}}
            opacity={chosen(link)?1:.12} className="activity-link">
            <path d={d} fill="none" stroke="transparent" strokeWidth="15"/>
            <path d={d} fill="none" stroke={colors[state]} strokeWidth={selected && chosen(link)?3.5:2.2}
              strokeDasharray={dash[state]} markerEnd={'url(#'+uid+state+')'}/>
          </g>;
        })}
        {left.map(({key,evidence},i)=>node(key,5,y(i,left.length),evidence.text,null,
          active.some(l=>l.key===key),{key}))}
        {rows.map(({requirement:r,state,edges},i)=>node(r.id,w-nodeWidth-5,y(i,rows.length),r.name,
          edges.length?state:'empty',active.some(l=>l.index===i)||selected?.index===i,{index:i},r.mandatory))}
        {rows.map(({requirement:r},i)=>{
          const source=references[data.rows.findIndex(row=>row.requirement.id===r.id)];
          if(!source) return null;
          const cy=y(i,rows.length);
          return <g key={'ref'+r.id} role="button" aria-label={'Источник '+source.number+' для '+r.name}
            tabIndex={0} style={{cursor:'pointer'}} onClick={()=>select({index:i})}
            onKeyDown={e=>{if(e.key==='Enter')select({index:i});}}>
            <path d={'M'+(w-nodeWidth-130)+' '+(cy+19)+'h124'} stroke="#64748b" strokeDasharray="3 3"/>
            <rect x={w-nodeWidth-138} y={cy+8} width="116" height="22" rx="8" fill="#e2e8f0"/>
            <text x={w-nodeWidth-80} y={cy+23} fontSize="12" textAnchor="middle">{source.number}</text>
          </g>
        })}
      </svg>}
    </div>
    <div className="graph-legend">
      {Object.entries(colors).map(([state,color])=><span key={state}><svg width="26" height="10"><path d="M1 5H25" stroke={color} strokeWidth={3} strokeDasharray={dash[state]}/></svg>
        {state==='empty'?'Нет сведений':labels[state]}</span>)}
      <span>★ Обязательное требование</span>
    </div>
    {selected && <article className="activity-detail" aria-live="polite">
      <button className="secondary-button" onClick={()=>select(null)}>Закрыть</button>
      {selected.index != null && <><h3>{rows[selected.index].requirement.name}</h3>
        <p>{rows[selected.index].requirement.mandatory?'Обязательное':'Дополнительное'} · {labels[rows[selected.index].state]}</p></>}
      {selected.index!=null && references.filter((s,j)=>data.rows[j].requirement.id===rows[selected.index].requirement.id)
        .map(s=><p key={s.fragment}><a target="_blank" rel="noreferrer" href={s.source}>Контекст · {s.number}</a> — {s.text}</p>)}
      {!active.length && <p>{rows[selected.index]?.edges.length?'Сведения находятся в другой группе фрагментов.':'В профиле нет подходящего фрагмента.'}</p>}
      {active.map(({edge,row},i)=><div key={i}>
        {selected.index==null && <strong>{row.requirement.name} · {labels[row.state]}</strong>}
        <blockquote>{edge.evidence.context}</blockquote>
        <p>{edge.evidence.source} · {labels[edge.state]} · {edge.reason}</p>
      </div>)}
    </article>}
  </section>;
}
