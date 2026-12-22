import { useState, useEffect } from 'react';
import { apiRequest, authorizedFetch, getAuthToken } from '../api/client';
import ActivityGraph from '../components/ActivityGraph';
import { labels } from '../components/CompetenceGraph';
import { Experiment } from './MatchAnalysis';
import './Research.css';

const tabs=['Документы','Методы','Эксперименты','Результаты','Протоколы'];
const names={M0:'Вхождение строки',M1:'TF-IDF и косинус',M2:'Поиск по смыслу · E5',M3:'E5 и логическая проверка NLI',
  rules:'Правила деятельности',M4:'Действие, объект, E5 и NLI','M4-RAG':'Проверка переноса с контекстом Qdrant',
  'M5-Struct':'Qwen с выделением признаков требований','M5-Check':'Структурированный запрос и проверка цитаты правилами',
  M5:'Прямой ответ Qwen 2.5 0.5B','M5-RAG':'Qwen 2.5 0.5B и контекст Qdrant'};
const title=(docs,k)=>docs[k]?.split('\n')[k.startsWith('R')?1:0];
const path=(key,kind)=>'/api/research/reports/'+key+'/'+kind;

/** Выводит ровно один фактически полученный ответ на требование. */
function Pair({pair,report}) {
  const {v,r,sources,runs}=pair;
  const requirements=report.docs[v].split('\n').filter(line=>/^[*-] /.test(line));
  const rows=runs[0].rows.map((row,i)=>({...row,
    requirement:{name:requirements[i].slice(2),id:String(i),mandatory:requirements[i].startsWith('*')},
    edges:row.edges || (row.quote?[{state:row.state,reason:'Ссылка модели на предложение',relation:'quote',
      evidence:{source:r,text:row.quote,context:row.quote}}]:[])
  }));
  return <>
    <h2>{title(report.docs,r)} · {title(report.docs,v)}</h2>
    <details><summary>Исходные документы</summary><div className="lab-cols">{[v,r].map(k=><p key={k}>{report.docs[k]}</p>)}</div></details>
    <ActivityGraph data={{rows}} sources={sources}/>
    {!!sources.length && <small>Серые метки — найденный профессиональный контекст. Нажмите на метку для просмотра источника. Это не свидетельство опыта.</small>}
    <table><thead><tr><th>Требование</th><th>Ответ</th><th>Эталон</th></tr></thead><tbody>
      {rows.map(x=><tr key={x.requirement.id}><td>{x.requirement.name}</td>
        <td style={{color:x.expected===x.state?'#16764a':'#b63434'}}>{labels[x.state]}</td><td>{labels[x.expected]}</td></tr>)}
    </tbody></table>
    <details><summary>Записи метода и повторы</summary><pre>{JSON.stringify(pair,null,2)}</pre></details>
  </>;
}

/** Отдельное пространство, не обращающееся к рабочим резюме. */
export default function Research(){
  const [tab,setTab]=useState(0),[catalog,setCatalog]=useState(),[report,setReport]=useState();
  const [doc,setDoc]=useState('V1'),[method,setMethod]=useState('M4-RAG'),[pair,setPair]=useState('');
  const [key,setKey]=useState('published'),[job,setJob]=useState(null),[error,setError]=useState('');
  const [plan,setPlan]=useState({methods:['rules'],vacancies:['V1'],resumes:['R01']});
  const [area,setArea]=useState("");
  const [dataset,setDataset]=useState('Архив'),[history,setHistory]=useState([]);
  useEffect(()=>{if(tab===2)apiRequest('/api/research/runs').then(setHistory).catch(e=>setError(e.message));},[tab]);
  const fail=e=>setError(e.message || 'Ошибка запроса');
  async function load(id){
    const data=await apiRequest(path(id,'json'));
    setArea('');setReport(data);setKey(id);setPair('');setMethod(data.summary['M4-RAG']?'M4-RAG':Object.keys(data.summary)[0]);
  }
  useEffect(()=>{
    apiRequest('/api/research').then(c=>{setCatalog(c);if(c.published)return load('published');}).catch(fail);
  },[]);
  useEffect(()=>{
    if(!job || job.status!=='running')return;
    const timer=setTimeout(async()=>{
      try{
        const result=await apiRequest('/api/research/runs/'+job.key);
        setJob({...job,...result});
        if(result.status==='done'){await load(job.key);setTab(3);}
        if(result.status==='failed')setError('Запуск прерван · '+result.error);
      }catch(e){setJob(null);fail(e);}
    },1400);
    return ()=>clearTimeout(timer);
  },[job]);
  async function start(){
    setError('');
    try{
      const data=await apiRequest('/api/research/runs',{method:'POST',body:JSON.stringify(plan)});
      setJob({...data,status:'running',completed:0});
    }catch(e){fail(e);}
  }
  async function download(kind){
    try{
      const res=await authorizedFetch((import.meta.env.VITE_API_URL||'')+path(key,kind),{headers:{Authorization:'Bearer '+getAuthToken()}});
      if(!res.ok)throw Error('Не удалось получить протокол');
      const a=document.createElement('a');a.href=URL.createObjectURL(await res.blob());a.download='research-'+key+'.'+kind;
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }catch(e){fail(e);}
  }
  if(!catalog)return <p>{error||'Открываем исследование…'}</p>;
  const {docs,cards,models}=catalog;

  const entries=Object.entries(report?.summary||{});
  const keys=Object.keys(report?.pairs||{});
  const group=i=>[...new Set(keys.map(k=>k.split('-')[i]))].sort();
  const selected=report?.pairs[pair]?.[method];
  const change=k=>{setPair(k);window.scrollTo(0,0);};
  const methods=<select aria-label="Метод" value={method} onChange={e=>setMethod(e.target.value)}>
    {entries.map(([m])=><option key={m}>{m}</option>)}</select>;
  return <main className="lab match-page presentation">
    <div className="match-bar"><h1>Исследования</h1><span>Полные документы · синтетический корпус</span></div>
    <div className="lab-tabs">{tabs.map((name,i)=><button key={name} className={tab===i?'primary-button':'secondary-button'}
      onClick={()=>{setTab(i);setPair('');}}>{name}</button>)}</div>
    {error && <p role="alert">{error}</p>}
    {tab===0 && <section className="card lab-cols"><div><h2>Корпус · {Object.keys(docs).length}</h2>
      {Object.keys(docs).sort().reverse().map(k=><button key={k} className="lab-doc" aria-pressed={doc===k} onClick={()=>setDoc(k)}>{k} · {title(docs,k)}</button>)}
      </div><div><p>{docs[doc]}</p></div></section>}
    {tab===0 && <section className="card"><h2>Реальные источники · {cards.length} аналитических карточек</h2>
      {cards.map(c=><details key={c.id}><summary>{c.category} · {c.number} · {c.title}</summary>
        <a href={c.url} target="_blank" rel="noreferrer">Источник от {c.date}</a> · {c.section} · {c.edition} · {c.verification} · проверка {c.checked}
        {c.until && ' · до '+c.until}<p>Авторская интерпретация. {c.comment}</p></details>)}</section>}
    {tab===1 && <><section className="card"><h2>Локальные модели</h2><p>{Object.entries(models).map(([m,ok])=>m+(ok?' · файлы доступны':' · не настроена')).join(' / ')}</p>
      {Object.entries(names).map(([m,t])=><p key={m}><strong>{m}</strong> — {t}</p>)}
      <small>CPU · 384 измерения · пороги 0,25 и 0,8 · один источник на требование · два прохода Qwen</small></section>
      <details><summary>Архив коротких примеров</summary><Experiment/></details></>}
    {tab===2 && <section className="card"><h2>Новый запуск</h2>
      <label>Контрольный набор <select value={dataset} onChange={e=>{
        const name=e.target.value,[vacancies,resumes]=catalog.sets[name];
        setDataset(name);setPlan({...plan,vacancies,resumes});
      }}>{Object.keys(catalog.sets||{}).map(k=><option key={k}>{k}</option>)}</select></label>
      <details><summary>История запусков · {history.length}</summary>
        {history.map(h=><button key={h.key} className="lab-doc" onClick={()=>load(h.key).then(()=>setTab(3)).catch(fail)}>
          {new Date(h.created).toLocaleString('ru-RU')} · {h.methods.join(', ')} · {h.pairs.length} пар</button>)}</details>
      {Object.entries(plan).map(([field,list],i)=><fieldset key={field}><legend>{['Методы','Вакансии','Резюме'][i]}</legend>
        {(i&&catalog.sets?catalog.sets[dataset][i-1]:catalog[field]).map(k=><label key={k} title={names[k]||title(docs,k)}><input type="checkbox" checked={list.includes(k)}
          onChange={()=>setPlan({...plan,[field]:list.includes(k)?list.filter(x=>x!==k):[...list,k]})}/>{k}</label>)}</fieldset>)}
      <button className="primary-button" disabled={job?.status==='running'||Object.values(plan).some(x=>!x.length)} onClick={start}>Запустить исследование</button>
      {job && <p role="status">{job.current} · {job.completed} / {job.total||'…'} пар методов <progress value={job.completed} max={job.total||1}/></p>}</section>}
    {tab>=3 && !report && <p>Пока нет опубликованного протокола.</p>}
    {tab>=3 && key!=='published' && catalog.published && <button className="secondary-button" onClick={()=>load('published').catch(fail)}>Вернуться к полному исследованию</button>}
    {tab===3 && report && selected && <><div className="match-bar"><button className="secondary-button" onClick={()=>change('')}>К матрице</button>{methods}</div>
      <Pair key={method+pair} pair={selected} report={report}/></>}
    {tab===3 && report && !selected && <>
      <div className="lab-stats">{[[group(0).length+group(1).length,'Документы'],[keys.length,'Уникальные пары'],[keys.length*5,'Проверок на метод'],[entries.length,'Методы']].map(([n,t])=>
        <div key={t} className="card"><small>{t}</small><h1>{n}</h1></div>)}</div>
      <section className="card"><h2>Сравнение · Macro-F1</h2><p>Среднее значение F1 по состояниям требований. Результаты относятся к выбранной выборке.</p>
        <div className="lab-bar bar-head"><span>Метод</span><span>Macro-F1</span><span></span><span>Верно</span><span>Ложные подтверждения</span></div>
        {entries.map(([m,s])=><div className="lab-bar" key={m}><strong>{m==='rules'?'Правила':m} <small>{m==='rules'?'':names[m]}</small></strong><div><div style={{width:s.macro*100+'%'}}/></div>
          <span>{s.macro.toFixed(3)}</span><span>{s.correct} из {s.n}</span><span>{s.false_support}</span></div>)}</section>
      <details className="card"><summary>Показатели по всему запуску</summary>
        <table><thead><tr>{['Метод','Точность','Полнота','Доля решений','Основания','Перефразирование','Секунды'].map(t=><th key={t}>{t}</th>)}</tr></thead>
          <tbody>{entries.map(([m,s])=><tr key={m}><td>{m}</td>{['precision','recall','definite','appropriate','paraphrase','seconds'].map(t=><td key={t}>{s[t]?.toFixed(3)??'—'}</td>)}</tr>)}</tbody></table>
      </details>
      <section className="card"><div className="match-bar"><select aria-label="Направление" value={area} onChange={e=>setArea(e.target.value)}>
          <option value="">Все направления</option>{group(0).map(v=><option key={v} value={v}>{title(docs,v)}</option>)}</select>
          <h2>Матрица · число поддержанных требований из пяти</h2>{methods}</div>
        <table><thead><tr><th>Вакансия</th>{group(1).map(r=><th key={r} title={title(report.docs,r)}>{r}</th>)}</tr></thead>
          <tbody>{group(0).filter(v=>!area||v===area).map(v=><tr key={v}><td>{title(report.docs,v)}</td>{group(1).map(r=>{
            const k=v+'-'+r,rows=report.pairs[k][method].runs[0].rows;
            const n=rows.filter(x=>x.state==='supported').length;
            return <td key={k}><button aria-label={v+' '+r} style={{background:n?'#dcecff':'#f3f6fa'}} onClick={()=>change(k)}>{n}</button></td>;
          })}</tr>)}</tbody></table></section>
      <details className="card"><summary>Ошибки выбранного метода</summary>{report.flat.filter(x=>(!area||x.v===area)&&x.method===method&&x.expected!==x.state).map(x=>
        <button key={x.v+x.r+x.index} className="lab-doc" onClick={()=>change(x.v+'-'+x.r)}>{x.v} · {x.r} · {x.requirement} — {labels[x.state]} вместо «{labels[x.expected]}»</button>)}</details>
    </>}
    {tab===4 && report && <section className="card"><h2>Протокол · {new Date(report.created).toLocaleString('ru-RU')}</h2>
      <p>{report.conditions}</p><small>Версия данных · {report.version}</small>
      <div className="lab-tabs">{['pdf','csv','json'].map(kind=><button key={kind} className="secondary-button" onClick={()=>download(kind)}>Скачать {kind.toUpperCase()}</button>)}</div>
      <details><summary>Параметры и найденные фрагменты</summary><pre>{JSON.stringify([report.params,report.search,report.summary],null,2)}</pre></details></section>}
  </main>;
}
