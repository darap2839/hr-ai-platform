const draftFields = {
  title: 'название(?: вакансии)?|должность',
  department: 'отдел|подразделение',
  description: 'описание|обязанности',
  required_skills: 'навык(?:и)?|компетенции|требования',
  salary: 'зарплата|оклад|зарплатная вилка',
};

const fieldPattern = new RegExp(
  Object.entries(draftFields).map(([field, labels]) => (
    field === 'salary'
      ? '(?<salary>' + labels + ')(?=\\s*[:\\d]|\\s+от\\s)'
      : '(?<' + field + '>' + labels + ')\\s*:'
  )).join('|'),
  'giu',
);

const draftVerb = '(?:создай|составь|подготовь|оформи|сформируй|сделай|заполни)';
const draftObject = '(?:вакансию|карточку(?: вакансии)?|черновик(?: вакансии)?)';
const draftRequest = new RegExp('^\\s*' + draftVerb + '\\s+(?:мне\\s+)?' + draftObject + '(?=\\s|[.!?,:]|$)', 'i');
const vacancyForRole = /(?:^|\s)ваканси[яию]\s+(?:для|на|по)\s+\S/i;

export const requirementsClarification = [
  'Для инженера II категории требования зависят от специализации. Укажите направление работ и название или код профстандарта либо вставьте нужный фрагмент.',
  '',
  'Для черновика вакансии можно обсудить с руководителем пять требований:',
  '1. Читать и применять техническую документацию по своему направлению.',
  '2. Выполнять профильные расчёты или измерения и оформлять результаты.',
  '3. Работать с оборудованием и программами, применяемыми на участке.',
  '4. Проверять соответствие результатов техническому заданию и фиксировать отклонения.',
  '5. Соблюдать требования безопасности и качества на рабочем месте.',
  '',
  'Это предварительный список. Профильное образование и стаж уточняются по выбранному источнику.',
].join('\n');

export function asksForVacancyDraft(text) {
  return draftRequest.test(text) || vacancyForRole.test(text);
}

export function asksAboutQualificationStandard(text) {
  return /(?:стандар[а-яё]*|еткс|ексд?)/i.test(text)
    && /(?:требован|квалификац|инженер|категори|стаж|образован)/i.test(text);
}

export function vacancySource(messages, current, fromFile = false) {
  if (fromFile) return current.trim();
  const prior = messages.filter(message => message.type === 'user').slice(-6).map(message => message.text);
  return [...prior, current]
    .map(text => text.replace(draftRequest, '').replace(/^[\s:,.!?]+/, '').trim())
    .filter(Boolean)
    .join('\n');
}

function textValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalize(value) {
  return value.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

export function readExplicitVacancy(source) {
  const fields = { title: '', department: '', description: '', required_skills: '' };
  const labels = [...source.matchAll(fieldPattern)].filter(match => (
    match.index === 0 || /[\s.;!?]/u.test(source[match.index - 1])
  ));
  labels.forEach((match, index) => {
    const field = Object.keys(draftFields).find(key => match.groups[key] !== undefined);
    if (field !== 'salary' && !fields[field]) {
      const end = labels[index + 1]?.index ?? source.length;
      const value = source.slice(match.index + match[0].length, end).trim();
      fields[field] = value.replace(/[.;]+$/u, '').trimEnd();
    }
  });

  if (!fields.title) {
    const category = source.match(/(?:^|[^\p{L}])инженер(?:у|а|ом)?\s*[-–]?\s*(2|ii)(?:\s*[-–]?(?:й|ой))?\s+категори[ияю]/iu);
    if (category) fields.title = 'Инженер II категории';
  }

  const range = source.match(/(?:зарплата|оклад|зарплатная вилка)\s*:?\s*(?:от\s*)?(\d[\d \u00a0]*)\s*(?:до|[–—-])\s*(\d[\d \u00a0]*)/i);
  const from = range?.[1].replace(/\s/g, '') || '';
  const to = range?.[2].replace(/\s/g, '') || '';
  const validRange = Boolean(from && to && Number.isSafeInteger(Number(from))
    && Number.isSafeInteger(Number(to)) && Number(from) <= Number(to));
  return { ...fields, salary_from: validRange ? from : '', salary_to: validRange ? to : '' };
}

export function parseVacancyDraft(answer, source, explicit) {
  const json = answer.replace(/^\s*\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60\s*$/gi, '');
  const result = JSON.parse(json);
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('Помощник вернул черновик в неподходящем формате.');
  }

  const sourceText = normalize(source);
  const grounded = value => {
    const candidate = textValue(value);
    return candidate && sourceText.includes(normalize(candidate)) ? candidate : '';
  };
  const suggestedSkills = Array.isArray(result.required_skills)
    ? result.required_skills
    : textValue(result.required_skills).split(/[,\n;]/);
  return {
    ...explicit,
    title: explicit.title || grounded(result.title),
    department: explicit.department || grounded(result.department),
    description: explicit.description || grounded(result.description),
    required_skills: explicit.required_skills || suggestedSkills.map(grounded).filter(Boolean).join(', '),
  };
}

export function isReadableVacancyAdvice(answer) {
  return /\p{Script=Cyrillic}/u.test(answer)
    && !/[^\P{L}\p{Script=Cyrillic}\p{Script=Latin}]/u.test(answer)
    && !/^\s*\|.+\|\s*$/m.test(answer);
}
