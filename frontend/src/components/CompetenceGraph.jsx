import { useEffect, useState } from 'react';
import { hrApi } from '../api/client';

export const labels = {
  supported: 'Поддержано', contradicted: 'Противоречие', unknown: 'Недостаточно данных', conflict: 'Конфликт',
  exact: 'Точное совпадение', normalized: 'По справочнику', SPECIALIZES: 'Частное → общее',
  EQUIVALENT: 'Эквивалентность', RELATED: 'Связанные понятия', PREREQUISITE: 'Предпосылка',
  reverse_SPECIALIZES: 'Общее → частное', reverse_PREREQUISITE: 'Обратная предпосылка',
  semantic: 'Семантическая связь', M1: 'TF-IDF', M2: 'Сходство E5',
  mention: 'Упоминание', partial: 'Ограниченный опыт', negative: 'Отрицание',
  practice: 'Практика', independent: 'Самостоятельно',
};
/** Перевести служебные пояснения без изменения результата анализа. */
function readableReason(reason) {
  return reason.replace('Отрицание расходится с выводом NLI', 'Проверка смысла расходится с явным отрицанием')
    .replace('NLI выявила противоречие', 'Проверка смысла выявила противоречие')
    .replace('NLI нейтральна', 'Проверка смысла не дала однозначного вывода')
    .replace('NLI не установила следование', 'Фрагмент не позволяет сделать однозначный вывод');
}
const line = { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' };
const range = data => data.interval ? data.interval.join('–') + '%' : 'нет требований';

/** Матрица агрегирует ответы API, граф по-прежнему строится только для одной пары. */
export function ControlMatrix() {
  const [results, setResults] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function calculate() {
      const profiles = [];
      for (const demo of ['А', 'Б', 'В']) {
        const result = await hrApi.compareEngineering({ demo, method: 'M4' }, controller.signal);
        profiles.push({ demo, ...result });
      }
      if (!controller.signal.aborted) setResults(profiles);
    }
    Promise.resolve().then(() => !controller.signal.aborted && calculate()).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!results.length) return <p>Расчёт M4…</p>;
  return <section className="card" style={{ marginTop: 16, overflowX: 'auto' }}>
    <h3>Матрица соответствия · M4</h3>
    <p>{results[0].task.title}</p>
    <table style={{ width: '100%', textAlign: 'left', borderSpacing: '8px 14px' }}>
      <thead><tr><th>Требование</th>{results.map(r => <th key={r.demo}>Кандидат {r.demo}</th>)}</tr></thead>
      <tbody>{results[0].rows.map(({requirement: req}, i) =>
        <tr key={req.id}><td>{req.id} {req.mandatory && '*'} · {req.name}</td>
          {results.map(r => <td key={r.demo}><span className="skill-tag">{labels[r.rows[i].state]}</span></td>)}
        </tr>)}
        <tr><th>Интервал покрытия</th>{results.map(r => <th key={r.demo}>{range(r)}</th>)}</tr>
        <tr><td>Не закрыты обязательные пункты</td>{results.map(r => <td key={r.demo}>{r.blockers.join(', ') || 'Нет'}</td>)}</tr>
      </tbody>
    </table>
    <small>* Обязательное требование · синтетические данные</small>
  </section>;
}

/** Одно ребро на строку. Изолированные требования выводятся без ребра. */
export function EvidenceGraph({ data, technical = true }) {
  const [filter, setFilter] = useState('');
  const [selected, select] = useState(0);
  const [page, setPage] = useState(0);
  const links = data.rows.flatMap(row => row.edges.map(edge => ({ row, edge })));
  const visible = links.filter(({ edge, row }) => !filter || edge.relation === filter || edge.state === filter || (filter === 'conflict' && row.state === filter));
  const missing = data.rows.filter(row => !row.edges.length);
  const current = visible[selected];
  const types = [...new Set(links.flatMap(({ row, edge }) => [edge.state, edge.relation, ...(row.state === 'conflict' ? ['conflict'] : [])]))];
  return <>
    <div style={line}>
      <strong>Связи</strong>
      <select aria-label="Фильтр связей" value={filter} onChange={event => {
        setFilter(event.target.value); setPage(0); select(0);
      }}>
        <option value="">Все связи</option>
        {types.map(t => <option key={t} value={t}>{labels[t]}</option>)}
      </select>
      <span>Связей — {visible.length}{visible.length > 6 && ' · по 6 на странице'}</span>
      {visible.length > 6 && [-1, 1].map(step =>
        <button key={step} className="secondary-button" disabled={page + step < 0 || (page + step)*6 >= visible.length}
          onClick={() => { setPage(page + step); select((page + step)*6); }}>{step < 0 ? 'Назад' : 'Далее'}</button>)}
    </div>
    {!!visible.length && <div className="edge-head" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', textAlign: 'center' }}>
      <strong>Фрагмент профиля</strong><strong>Связь →</strong><strong>Требование</strong>
    </div>}
    {visible.slice(page*6, page*6+6).map(({ row, edge }, i) => {
      const r = row.requirement;
      const index = page*6+i;
      return <div className="edge-row" key={index} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
        {[edge.evidence.text, labels[edge.relation] + ' · ' + labels[edge.state],
          (technical ? r.id + ' ' : '') + (r.mandatory ? '★ ' : '') + r.name + ' · ' + labels[row.state]].map((text, j) =>
          <button key={j} className={index === selected && j === 1 ? 'primary-button' : 'secondary-button'}
            style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 0, height: 'auto' }}
            aria-pressed={index === selected} onClick={() => select(index)} title={text}>
            {j === 1 ? <span>{text}
              <svg width="100%" height="12" viewBox="0 0 160 12" aria-hidden="true">
                <path d="M1 6H157 M149 1L157 6L149 11" fill="none" stroke="currentColor"
                  strokeDasharray={edge.state === 'unknown' ? '5 3' : undefined} strokeWidth="2" />
              </svg>
            </span> : text.length > 110 ? text.slice(0,107)+'…' : text}</button>)}
      </div>;
    })}
    {current && <article className="card" aria-live="polite">
      <strong>{current.row.requirement.name} · {labels[current.edge.relation]}</strong>
      <p>{technical ? current.edge.reason : readableReason(current.edge.reason)}. Итог требования — {labels[current.row.state]}.</p>
      <blockquote>{current.edge.evidence.context}</blockquote>
      <p>{current.edge.evidence.source} · {labels[current.edge.evidence.experience]}{technical && ' · ' + current.edge.evidence.concept}</p>
      {technical && <span>{data.method === 'M1' ? 'Косинус TF-IDF' : 'Сходство E5'} — {current.edge.similarity?.toFixed(3) ?? 'не вычислено'} · NLI — {current.edge.nli ?? 'не выполнялась'}</span>}
    </article>}
    {!!missing.length && <div><strong>Без связей</strong>
      {missing.map(({ requirement: r }) => <p key={r.id}>{technical && r.id} {r.name} — нет подходящего фрагмента</p>)}
    </div>}
  </>;
}

/** Анализ ограничен текущей парой. Запрос отменяется при переключении. */
export default function CompetenceGraph({ candidate, vacancy, demo }) {
  const [method, setMethod] = useState('rules');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState([]);
  const [answer, setAnswer] = useState('');
  const [before, setBefore] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError(''); setData(null);
    const input = demo ? { demo } : {
      title: vacancy.title, requirements: vacancy.required_skills || [],
      skills: candidate.skills || [], resume: candidate.resume_text || '',
    };
    Promise.resolve().then(() => !signal.aborted && hrApi.compareEngineering({ ...input, method, answers }, signal))
      .then(result => { if (!signal.aborted) setData(result); })
      .catch(err => { if (!signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [candidate, vacancy, demo, method, answers]);
  return <section style={{ display: 'grid', gap: 14, marginTop: 16, overflowWrap: 'anywhere' }}>
    <div style={line}>
      <strong>{demo ? 'Синтетический профиль ' + demo : candidate.full_name}</strong>
      <select aria-label="Метод анализа" value={method} onChange={e => { setMethod(e.target.value); setBefore(''); }}>
        <option value="rules">Правила без NLI</option>
        {['M0 · Лексика','M1 · TF-IDF','M2 · E5','M3 · E5 + NLI','M4 · Комплексный'].map(m =>
          <option key={m} value={m.slice(0,2)}>{m}</option>)}
      </select>
    </div>
    {error ? <p role="alert">{error}</p> : !data ? <p>Анализ…</p> : <>
      <strong>{data.task.title}</strong>
      <div style={line}>
        <span className="skill-tag">M0 · навыки {data.baseline}%</span>
        <strong>{before && 'До уточнения ' + before + ' → '}{method} · {range(data)}</strong>
        <span>Обязательные (*) — {data.blockers.join(', ') || (data.rows.some(x => x.requirement.mandatory) ? 'поддержаны' : 'не заданы')}</span>
      </div>
      <small>Интервал покрытия требований, не вероятность пригодности. M0–M2 проверяют только совпадения. Решение принимает специалист.</small>
      <div style={line}>{Object.entries(data.counts || {}).map(([state, total]) =>
        <span className="skill-tag" key={state}>{labels[state]} · {total}</span>)}</div>
      <small>{Object.entries(data.models).map(([k,v]) => k + (v ? ' настроена' : ' недоступна')).join(' · ')}</small>
      <details className="card"><summary>Структура требований и профиль</summary>
        <h3>{data.task.title}</h3>
        {data.rows.map(({ requirement: r, state }) => <p key={r.id}>{r.id} {r.mandatory && '*'} {r.name} · {r.action} / {r.object} / {labels[r.execution_mode]} · {labels[state]}</p>)}
      </details>
      <details className="card"><summary>Исходный профиль и извлечённые компетенции</summary>
        <h3>{demo ? 'Кандидат ' + demo : candidate.full_name}</h3>
        <blockquote>{data.profile}</blockquote>
        {data.evidence.map((e,i) => <p key={i}>{e.source} · {e.text} · {e.concept} · {labels[e.experience]}</p>)}
      </details>
      <EvidenceGraph data={data} />
      {data.answers?.length > 0 && <a download="answers.json"
        href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify({
          task: data.task, answers: data.answers, method, interval: data.interval,
        }, null, 2))}>Сохранить ответы с источниками · JSON</a>}
      {data.questions?.length > 0 && answers.length < 10 && <details className="card">
        <summary>Уточняющий опросник</summary>
        <h3>{demo ? 'Кандидат ' + demo : candidate.full_name} · {data.task.title}</h3>
        {data.questions.map(q => <p key={q}>{q}</p>)}
        <textarea aria-label="Ответ кандидата" placeholder="Ответ кандидата" rows={3} style={{width: '100%', marginBottom: 10}} maxLength={2000} value={answer} onChange={e => setAnswer(e.target.value)} />
        <button className="secondary-button" disabled={!answer.trim()} onClick={() => {
          setBefore(range(data)); setAnswers([...answers, answer.trim()]); setAnswer('');
        }}>Уточнить результат</button>
      </details>}
      <small>Ответы — заявления кандидата без независимой проверки. Хранятся до закрытия анализа пары.</small>
    </>}
  </section>;
}
