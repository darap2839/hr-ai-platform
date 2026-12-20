import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useOutlet, useParams } from 'react-router-dom';
import { ArrowLeft, Briefcase, UserRound, ListChecks } from 'lucide-react';
import { hrApi } from '../api/client';
import RecruitmentPage from './RecruitmentFlow';
import CompetenceGraph, { ControlMatrix, EvidenceGraph, labels } from '../components/CompetenceGraph';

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
  return <div className="match-page">
    <Back />
    <h1>Экспериментальные данные</h1>
    <div className="card">
      <h2>Граф соответствия компетенций · контрольный набор</h2>
      {['А', 'Б', 'В'].map(letter => <button key={letter}
            className={demo === letter ? 'primary-button' : 'secondary-button'}
            onClick={() => { setDemo(letter); }}>Профиль {letter}</button>)}
          <button className="secondary-button" onClick={() => { setDemo('matrix'); }}>Матрица M4</button>
          <button className="secondary-button" onClick={() => { setDemo('chart'); }}>Показатели эксперимента</button>
          {demo === 'matrix' ? <ControlMatrix /> : demo === 'chart' ?
            <section className="card" style={{marginTop: 16}}>
              <h3>Первичный эксперимент · M0–M4 и правила</h3>
              <img src="/engineering-initial.svg" style={{width: '100%', maxWidth: 1100}} alt="Метрики первичного эксперимента" />
              <p>Результаты до уточнения M4. Доля ложных подтверждений рассчитана по 32 неподдержанным парам.</p>
            </section> : demo && <CompetenceGraph key={demo} demo={demo} />}
    </div>
  </div>;
}

/** Не переносить ответы между разными парами. */
export function MatchAnalysis() {
  const { candidateId, vacancyId } = useParams();
  return <Pair key={candidateId + '/' + vacancyId} candidateId={candidateId} vacancyId={vacancyId} />;
}

const coverage = data => data.interval ? data.interval.map(n => n.toLocaleString('ru-RU')).join('–') + '%' : 'нет оценки';
const methodName = data => data.method === 'M4' ? 'Комплексный анализ' : 'Анализ по правилам';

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
  return <div className="match-page">
    <Back />
    <h1>Обоснование соответствия</h1>
    {error ? <div role="alert">{error} <button className="secondary-button" onClick={() => setRetry(retry + 1)}>Повторить</button></div>
      : pair ? <Analysis {...pair} /> : <p role="status">Загружаем данные…</p>}
  </div>;
}

/** Метод меняется только по действию пользователя. Ответы принадлежат одной паре. */
function Analysis({ candidate, vacancy }) {
  const [data, setData] = useState(null);
  const [request, setRequest] = useState({ method: 'rules', answers: [] });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [answer, setAnswer] = useState('');
  const [previous, setPrevious] = useState(null);
  const [diagnostics, setDiagnostics] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const input = {
      title: vacancy.title, requirements: vacancy.required_skills || [],
      skills: candidate.skills || [], resume: candidate.resume_text || '',
      answers: request.answers,
    };
    async function compare() {
      setBusy(true);
      setError('');
      setNotice('');
      let result;
      try {
        result = await hrApi.compareEngineering({ ...input, method: request.method }, signal);
      } catch (e) {
        if (signal.aborted || request.method !== 'M4' || e.status !== 503 ||
            !/модел|токенизатор|веса/i.test(e.message)) throw e;
        setNotice('Комплексный анализ недоступен. Использованы правила.');
        result = await hrApi.compareEngineering({ ...input, method: 'rules' }, signal);
      }
      if (signal.aborted) return;
      setData(result);
      if (request.added) setAnswer('');
      setPrevious(request.added && request.method === result.method ? request.before : null);
    }
    // StrictMode сразу снимает первый эффект. Не отправляем уже отменённый запрос.
    Promise.resolve().then(() => !signal.aborted && compare()).catch(e => {
      if (!signal.aborted) setError(e.status === 401 ? 'Войдите в систему повторно.' :
        e.status === 422 ? 'Проверьте длину профиля и список требований.' : 'Анализ не завершён. Попробуйте ещё раз.');
    }).finally(() => { if (!signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [candidate, vacancy, request]);

  const rows = data?.rows || [];
  const mandatory = rows.filter(r => r.requirement.mandatory);
  const blocked = mandatory.filter(r => data.blockers.includes(r.requirement.id));
  const pending = rows.filter(r => ['unknown', 'conflict'].includes(r.state));
  const answers = data?.answers?.map(a => a.text) || [];
  const available = data?.models?.E5 && data.models.NLI;
  return <>
    <div className="match-pair">
      <section className="card">
        <span><UserRound size={18} /> Кандидат</span>
        <h2><Link to={'/candidates/' + candidate.id}>{candidate.full_name}</Link></h2>
        <p>Стаж, лет — {candidate.experience_years ?? 'не указан'}</p>
        <details><summary>Посмотреть резюме</summary><p>{candidate.resume_text || 'Текст отсутствует'}</p></details>
      </section>
      <section className="card">
        <span><Briefcase size={18} /> Вакансия</span>
        <h2><Link to={'/vacancies/' + vacancy.id}>{vacancy.title}</Link></h2>
        <p>{vacancy.department}</p>
        <details><summary>Описание вакансии</summary><p>{vacancy.description}</p></details>
      </section>
    </div>
    {busy && <p role="status">Проверяем требования по профилю…</p>}
    {error && <div role="alert">{error} {data && 'Показан предыдущий результат.'}
      <button className="secondary-button" onClick={() => setRequest({ ...request })}>Повторить анализ</button></div>}
    {data && <>
      <section className="card match-summary">
        <div className="match-bar">
          <h2>Покрытие требований</h2>
          <span className="skill-tag">{methodName(data)}</span>
        </div>
        {rows.length ? <>
          <div className="match-pair">
            <div>
              <strong className="match-range">{coverage(data)}</strong>
              <p>Профиль поддерживает {data.counts.supported || 0} из {rows.length} требований.
                Противоречий — {data.counts.contradicted || 0}.</p>
              <small>Верхняя граница включает спорные пункты и пробелы. Интервал не оценивает вероятность найма.</small>
            </div>
            <div>
              <h3>Обязательные требования</h3>
              <p>{!mandatory.length ? 'Не заданы' : !blocked.length ? 'Все поддержаны' : 'Требуют проверки'}</p>
              {mandatory.map(({requirement: r, state}) => <p key={r.id}>{r.name} — {labels[state].toLowerCase()}</p>)}
            </div>
          </div>
          {previous && <p className="match-change">До уточнения {previous} → после уточнения {coverage(data)}</p>}
          <div className="match-bar">
            {data.method === 'rules' && available && <button className="primary-button" disabled={busy}
              onClick={() => setRequest({ method: 'M4', answers })}>Запустить комплексный анализ</button>}
            <small>{notice || (!available ? 'Нейронные модели недоступны. Использованы правила.' :
              data.method === 'rules' ? 'Комплексный анализ дополнительно проверит смысл фрагментов и логические противоречия.' :
              'Проверены смысл фрагментов, связи компетенций и характер опыта.')}</small>
          </div>
        </> : <p>У вакансии нет требований для сопоставления.</p>}
      </section>
      {!!rows.length && <section className="card match-graph">
        <h2>Граф соответствия компетенций</h2>
        <small>Выберите фрагмент, связь или требование, чтобы увидеть основание вывода. ★ — обязательный пункт.</small>
        <EvidenceGraph key={data.method + answers.length} data={data} technical={false} />
      </section>}
      <section className="card match-questions">
        <h2><ListChecks size={21} /> Что уточнить</h2>
        {pending.length ? <ul>{pending.map(({requirement: r, state}) =>
          <li key={r.id}>{r.name} — {labels[state].toLowerCase()}</li>)}</ul> : <p>Нет требований с недостаточными или конфликтующими сведениями.</p>}
        {data.answers?.map(a => <blockquote key={a.source}><strong>{a.source}</strong><p>{a.text}</p></blockquote>)}
        {!!data.questions?.length && <>
          <h3>Уточняющий опросник</h3>
          <ol>{data.questions.map(q => <li key={q}>{q}</li>)}</ol>
          {answers.length < 10 ? <form onSubmit={e => {
            e.preventDefault();
            if (answer.trim() && !busy) setRequest({ method: data.method, answers: [...answers, answer.trim()], added: true, before: coverage(data) });
          }}>
            <label>Ответ кандидата<textarea rows={3} maxLength={2000} value={answer} disabled={busy} onChange={e => setAnswer(e.target.value)} /></label>
            <button className="primary-button" disabled={!answer.trim() || busy}>Уточнить результат</button>
          </form> : <p>Получено максимальное число ответов.</p>}
        </>}
        {!!answers.length && <a download="answers.json" href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(data.answers, null, 2))}>Сохранить ответы с источниками</a>}
        <small>Ответы хранятся до ухода со страницы и отражают слова кандидата. Решение принимает специалист.</small>
      </section>
      <details className="card" onToggle={e => setDiagnostics(e.currentTarget.open)}>
        <summary>Экспериментальное представление</summary>
        {diagnostics && <><p>Метод {data.method} · M0 {data.baseline}%</p>
          <EvidenceGraph data={data} key={data.method + answers.length} />
          <pre>{JSON.stringify(data.task, null, 2)}</pre></>}
      </details>
    </>}
  </>;
}
