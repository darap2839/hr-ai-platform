import { labels as evidenceLabels } from '../components/CompetenceGraph';
import ActivityGraph from '../components/ActivityGraph';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useOutlet, useParams } from 'react-router-dom';
import { ArrowLeft, ListChecks } from 'lucide-react';
import { hrApi } from '../api/client';
import RecruitmentPage from './RecruitmentFlow';
import CompetenceGraph, { ControlMatrix } from '../components/CompetenceGraph';

/** Список остаётся смонтированным, включая прокрутку отдельных селекторов. */
export function RecruitmentWorkspace() {
  const outlet = useOutlet();
  const navigate = useNavigate();
  const saved = useRef(null);
  const showingDetail = Boolean(outlet);
  const [visited, setVisited] = useState(!showingDetail);
  function open(path) {
    saved.current = { y: window.scrollY, focus: document.activeElement };
    navigate('/recruitment/' + path, { state: { fromList: true } });
  }
  useLayoutEffect(() => {
    if (showingDetail) {
      window.scrollTo(0, 0);
    } else {
      setVisited(true);
      if (saved.current) {
        saved.current.focus?.focus({ preventScroll: true });
        window.scrollTo(0, saved.current.y);
      }
    }
  }, [showingDetail]);
  return <>
    {visited && <div hidden={showingDetail}><RecruitmentPage open={open} /></div>}
    {outlet}
  </>;
}

/** Поддерживает прямое открытие страницы и возврат по истории. */
function Back() {
  const navigate = useNavigate();
  const { state } = useLocation();
  return <button className="secondary-button" onClick={() => state?.fromList
    ? navigate(-1) : navigate('/recruitment', { replace: true })}>
    <ArrowLeft size={17} /> К результатам подбора
  </button>;
}

/** Исследовательское представление сохраняет исходные коды и выбор методов. */
export function Experiment() {
  const [demo, setDemo] = useState('А');
  return <div className="match-page presentation">
    <Back />
    <h1>Экспериментальные данные</h1>
    <div className="card">
      <h2>Граф соответствия компетенций · контрольный набор</h2>
      {['А', 'Б', 'В'].map(letter => <button key={letter}
            className={demo === letter ? 'primary-button' : 'secondary-button'}
            onClick={() => { setDemo(letter); }}>Профиль {letter}</button>)}
          <button className="secondary-button" onClick={() => { setDemo('matrix'); }}>Матрица M4</button>
          {demo === 'matrix' ? <ControlMatrix /> : demo && <CompetenceGraph key={demo} demo={demo} />}
    </div>
  </div>;
}

/** Не переносить ответы между разными парами. */
export function MatchAnalysis() {
  const { candidateId, vacancyId } = useParams();
  return <Pair key={candidateId + '/' + vacancyId} candidateId={candidateId} vacancyId={vacancyId} />;
}

const coverage = data => data.interval ? data.interval.map(n => n.toLocaleString('ru-RU')).join('–') + '%' : 'нет оценки';
const methodName = data => (data.complex ?? data.method === 'M4') ? 'Комплексный анализ' : 'Анализ по правилам';

/** Загружает свежие карточки по идентификаторам из адреса. */
function Pair({ candidateId, vacancyId }) {
  const [pair, setPair] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (![candidateId, vacancyId].every(id => /^[1-9]\d*$/.test(id))) {
      setError('Некорректный адрес пары');
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setError('');
    Promise.all([hrApi.getCandidate(candidateId, signal), hrApi.getVacancy(vacancyId, signal)])
      .then(([candidate, vacancy]) => { if (!signal.aborted) setPair({ candidate, vacancy }); })
      .catch(() => { if (!signal.aborted) setError('Не удалось загрузить кандидата или вакансию'); });
    return () => controller.abort();
  }, [candidateId, vacancyId, retry]);
  return <div className="match-page presentation">
    <Back />

    {error ? <div role="alert">{error} <button className="secondary-button" onClick={() => setRetry(retry + 1)}>Повторить</button></div>
      : pair ? <Analysis {...pair} /> : <p role="status">Загружаем данные…</p>}
  </div>;
}

/** Метод меняется только по действию пользователя. Ответы принадлежат одной паре. */
function Analysis({ candidate, vacancy }) {
  const [response,setResponse]=useState(null);
  useEffect(()=>{let active=true;
    Promise.resolve().then(()=>hrApi.applications()).then(a=>{
      if(active)setResponse((a.data||a).find(x=>x.candidate_id===candidate.id&&x.vacancy_id===vacancy.id));
    }).catch(()=>{});
    return ()=>{active=false};
  },[candidate.id,vacancy.id]);
  const [table,setTable]=useState(false);
  const [data, setData] = useState(null);
  const [request, setRequest] = useState({ method: 'rules', answers: [] });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [answer, setAnswer] = useState('');
  const [previous, setPrevious] = useState(null);
  const [survey, setSurvey] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const input = {
      title: vacancy.title, requirements: vacancy.required_skills || [],
      skills: candidate.skills || [], resume: candidate.resume_text || '',
      answers: request.answers, previous_id: request.previousId,
      candidate_id: candidate.id, candidate_name: candidate.full_name, vacancy_id: vacancy.id,
    };
    async function compare() {
      setBusy(true);
      setError('');
      setNotice('');
      let result;
      try {
        result = await hrApi.compareEngineering({ ...input, use_context: !!request.context, method: request.method }, signal);
      } catch (e) {
        if (signal.aborted || request.method !== 'M4' || e.status !== 503 ||
            !/модел|токенизатор|веса/i.test(e.message)) throw e;
        setNotice('Комплексный анализ недоступен. Использованы правила.');
        result = await hrApi.compareEngineering({ ...input, method: 'rules' }, signal);
      }
      if (signal.aborted) return;
      setData(result);
      if (request.added) setAnswer('');
      setPrevious(request.added && request.method === (result.method || (result.complex?'M4':'rules')) ? request.before : null);
    }
    // StrictMode сразу снимает первый эффект. Не отправляем уже отменённый запрос.
    Promise.resolve().then(() => !signal.aborted && compare()).catch(e => {
      if (!signal.aborted) setError(e.status === 401 ? 'Войдите в систему повторно.' :
        e.status === 403 ? 'Нет прав на просмотр анализа.' : e.status === 422 ? 'Проверьте длину профиля и список требований.' : request.context?'Не удалось получить контекст. Проверьте доступность базы знаний.':'Анализ не завершён. Попробуйте ещё раз.');
    }).finally(() => { if (!signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [candidate, vacancy, request]);

  const rows = data?.rows || [];
  const mandatory = rows.filter(r => r.requirement.mandatory);
  const blocked = mandatory.filter(r => data.blockers.includes(r.requirement.id));
  const pending = rows.filter(r => ['unknown', 'conflict'].includes(r.state));
  const answers = data?.answers?.map(a => a.text) || [];
  const available = data?.available ?? (data?.models?.E5 && data.models.NLI);
  return <>
    <h1><Link to={'/candidates/'+candidate.id}>{candidate.full_name}</Link> · {vacancy.title}</h1>
    {busy && <p role="status">Проверяем требования по профилю…</p>}
    {error && <div role="alert">{error} {data && 'Показан предыдущий результат.'}
      <button className="secondary-button" onClick={() => setRequest({ ...request })}>Повторить анализ</button></div>}
    {data && <>
      <div className="match-bar">
        <span className="skill-tag">{methodName(data)}{rows.some(r=>r.reference)&&' с базой знаний'}</span>
        {data.analysis_id && ['pdf'].map(format =>
          <button key={format} className="secondary-button" disabled={busy}
            onClick={() => hrApi.downloadProtocol(data.analysis_id,format).catch(()=>setError('Не удалось скачать протокол. Повторите анализ.'))}>
            {format==='pdf'?'Скачать протокол':'Данные исследования'}</button>)}
        {rows.length > 0 && !data.complex && data.method !== 'M4' && available &&
          <button className="primary-button" disabled={busy} onClick={() => setRequest({ method: 'M4', answers })}>Запустить комплексный анализ</button>}
        {available && !!rows.length && !rows.some(r=>r.reference) &&
          <button disabled={busy} className="secondary-button" onClick={()=>setRequest({method:'M4',context:true,answers})}>Анализ с базой знаний</button>}
        <small>{notice || (!available && 'Нейронные модели недоступны. Использованы правила.')}</small>
      </div>
      {rows.length ? <>
        <div className="card match-summary">
          <div className="match-bar">
            <h2>Покрытие {coverage(data)}</h2>
            <span>Поддержано {data.counts.supported || 0} из {rows.length}</span>
            <span>Недостаточно сведений · {data.counts.unknown || 0}</span>
            <span>Противоречия · {data.counts.contradicted || 0}</span>
            <span>Конфликты · {data.counts.conflict || 0}</span>
            <strong>Обязательные · {mandatory.length ? mandatory.length-blocked.length+' из '+mandatory.length : 'не заданы'}</strong>
          </div>
          <small>Верхняя граница учитывает неясные и спорные пункты. Недостаток сведений не означает отсутствия навыка. Решение принимает специалист.</small>
          {previous && <p>До уточнения {previous} → после уточнения {coverage(data)}</p>}
        </div>
        <div className="match-bar">
          <button className={table?'secondary-button':'primary-button'} onClick={()=>setTable(false)}>Граф</button>
          <button className={table?'primary-button':'secondary-button'} onClick={()=>setTable(true)}>Таблица оснований</button>
          {response&&<Link to={'/recruitment?response='+response.id}>Открыть отклик</Link>}
          <Link to={'/vacancies/'+vacancy.id}>Открыть вакансию</Link>
          <Link to={'/candidates/'+candidate.id}>Исходный профиль</Link>
        </div>
        {table?<EvidenceTable rows={rows}/>:<ActivityGraph sources={rows.every(r=>r.reference)?rows.map(r=>r.reference):[]} key={data.analysis_id || data.method+answers.length} data={data}/>}
      </> : <p>У вакансии нет требований для сопоставления.</p>}
      {pending.length > 0 && <section className="card match-questions">
        <div className="match-bar">
          <h2>Что уточнить</h2>
          {!!data.questions?.length && <button className="secondary-button" onClick={()=>setSurvey(!survey)}>
            <ListChecks size={17}/>{survey?'Скрыть опросник':'Сформировать опросник'}</button>}
        </div>
        <p>{pending.map(r=>r.requirement.name).join(' · ')}</p>
        {survey && <>
          <ol>{data.questions.map(q => <li key={q}>{q}</li>)}</ol>
          {answers.length < 10 ? <form onSubmit={e => {
            e.preventDefault();
            if (answer.trim() && !busy) setRequest({ context: rows.some(r=>r.reference), method: data.complex ? 'M4' : data.method || 'rules', answers: [...answers, answer.trim()], previousId: data.analysis_id, added: true, before: coverage(data) });
          }}>
            <label>Ответ кандидата<textarea rows={3} maxLength={2000} value={answer} disabled={busy} onChange={e => setAnswer(e.target.value)} /></label>
            <button className="primary-button" disabled={!answer.trim() || busy}>Уточнить результат</button>
          </form> : <p>Получено максимальное число ответов.</p>}
        </>}
        <small>Ответы отражают слова кандидата. Решение принимает специалист.</small>
      </section>}
    </>}
  </>;
}

/** Все состояния и основания берутся из того же снимка, что и граф. */
function EvidenceTable({rows}) {
  return <div className="card evidence-table"><table>
    <thead><tr><th>Требование предприятия</th><th>Свидетельства специалиста</th><th>Результат</th></tr></thead>
    <tbody>{rows.map(({requirement:r,edges,state,reference})=><tr key={r.id}>
      <td>{r.mandatory&&<small>Обязательное · </small>}{r.name}
        {reference&&<p><a href={reference.source} target="_blank" rel="noreferrer">Контекст · {reference.number}</a></p>}</td>
      <td>{!edges.length?'Нет релевантных сведений':edges.map(({evidence:e,reason},i)=>
        <details key={i}><summary>{e.text}</summary><p>{e.source} · {e.context}</p>{reason}</details>)}</td>
      <td data-state={state}>{evidenceLabels[state]}</td></tr>)}</tbody>
  </table></div>;
}
