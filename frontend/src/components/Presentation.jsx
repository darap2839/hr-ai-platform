import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../api/client';
import '../styles/presentation.css';

export function Requirements({job}) {
  const groups = [[], []];
  for (const raw of job.required_skills || []) {
    const name = raw.trim().replace(/^\*\s*|\s*\(обязательно\)$/gi, '');
    if (name) groups[Number(name === raw.trim())].push(name);
  }
  return <div className="profile-columns">{groups.map((items,i) => items.length > 0 &&
    <div key={i}><h3>{i ? 'Дополнительные' : 'Обязательные'}</h3>
      <ul>{items.map((item,k)=><li key={k}>{item}</li>)}</ul></div>)}
    {!groups.flat().length && <p>Требования пока не указаны</p>}
  </div>;
}

const experience = {
  practice:'Описана практика', independent:'Указана самостоятельная работа',
  partial:'Участие в работе', mention:'Упоминание', negative:'Опыт отрицается',
};

export function Profile({person, vacancyId}) {
  const [data,setData] = useState(null);
  const [error,setError] = useState(false);
  const resume = person.resume_text || '';
  useEffect(()=>{
    const controller = new AbortController();
    setError(false);
    setData(null);
    if (resume) apiRequest('/api/engineering/profile', {
      method:'POST', body:JSON.stringify({resume}), signal:controller.signal,
    }).then(result=>{if(!controller.signal.aborted) setData(result.items)})
      .catch(()=>{if(!controller.signal.aborted) setError(true)});
    return ()=>controller.abort();
  },[resume]);
  const items = data || [];
  const sections = resume.split(/\n\s*\n/).map(t=>t.trim());
  const projects = sections.filter(t=>/^(?:опыт и проект|проекты|реализованные проекты|проект\s)/i.test(t));
  const activities = items.filter(e=>!projects.some(t=>t.includes(e.context)));
  const skills = activities.filter(e=>['independent','practice','partial'].includes(e.experience)
    && !/(?:^|\s)(?:руководитель|коллега|команда|отдел)\s*\.?$/i.test(e.text));
  const context = activities.filter(e=>!skills.includes(e));
  const tools = new Map();
  for(const item of items) {
    for(const word of [item.tool,item.technology,...item.equipment].filter(Boolean)) {
      if(!item.text.toLowerCase().includes(word.toLowerCase())) continue;
      if(!tools.has(word)) tools.set(word,new Set());
      tools.get(word).add(item.context);
    }
  }
  return <div className="profile-body">
    <div className="match-bar">
      {[person.email,person.phone,person.experience_years>0 && `Стаж в годах · ${person.experience_years}`].filter(Boolean).map(t=><span key={t}>{t}</span>)}
      {vacancyId ? <Link className="primary-button" replace state={{fromList:true}} to={`/recruitment/analysis/${person.id}/${vacancyId}`}>Обоснование</Link>
        : <Link className="primary-button" to={`/recruitment?person=${person.id}`}>Подобрать вакансию</Link>}
    </div>
    <div className="profile-columns">
      <section>
        <h2>Профессиональный опыт</h2>
        <small>Заявлено кандидатом. Раскройте строку, чтобы сверить источник.</small>
        {resume && !data && !error && <p role="status">Читаем резюме…</p>}
        {error && <p role="alert">Не удалось выделить сведения. Откройте текст резюме ниже.</p>}
        {data && !items.length && <p>Проверьте опыт по исходному тексту.</p>}
        {!resume && <p>Резюме не добавлено</p>}
        {projects.map((t,i)=><div key={i}><h3>Проекты</h3><p>{t.replace(/^опыт и проект\s*\n/i,'')}</p></div>)}
        {!context.length && !projects.length && resume && <p>{sections[0]}</p>}
        {context.map((e,i)=><details key={i}><summary>{e.text}</summary>
          <small>Вывод системы · {experience[e.experience] || 'Нужна проверка'}</small>
          <blockquote>{e.source} · {e.context}</blockquote></details>)}
      </section>
      <div>
        {!!person.skills?.length && <section><h2>Заявленные навыки</h2><p>{person.skills.join(' · ')}</p></section>}
        {skills.length>0 && <section>
          <h2>Компетенции из резюме</h2><small>Выделены системой по описанию работы</small>
          {skills.map((e,i)=><details key={i}>
            <summary>{e.text.replace(/\.$/,'')}</summary><blockquote>{experience[e.experience]} · {e.context}</blockquote></details>)}
        </section>}
        {tools.size>0 && <section><h2>Технологии и оборудование</h2><small>Упоминания в резюме</small>
          {[...tools].map(([word,contexts])=><details key={word}><summary>{word}</summary>{[...contexts].map(t=><blockquote key={t}>{t}</blockquote>)}</details>)}
        </section>}

      </div>
    </div>
    {resume && <details className="original"><summary>Исходное резюме</summary><p style={{whiteSpace:'pre-wrap'}}>{resume}</p></details>}
  </div>;
}
