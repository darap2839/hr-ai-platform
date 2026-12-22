import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { RecruitmentWorkspace, MatchAnalysis, Experiment } from '../../pages/MatchAnalysis';
import { hrApi } from '../../api/client';

vi.mock('../../api/client', () => ({ hrApi: {
  vacancies: async () => [{ id: 1, title: 'Платы', required_skills: ['ERC'], status: 'open' }],
  candidates: async () => [
    { id: 2, full_name: 'Профиль X', skills: [], resume_text: 'DRC' },
    { id: 3, full_name: 'Профиль Y', skills: ['ERC'], resume_text: 'Проверял ERC' },
  ],
  getCandidate: vi.fn(async id => (await hrApi.candidates()).find(c => c.id === Number(id))),
  getVacancy: vi.fn(async () => (await hrApi.vacancies())[0]),
  applications: async () => [],
  compareEngineering: vi.fn(async input => ({
    ...input, task: { title: input.title }, models: { E5: true, NLI: true }, baseline: 0, blockers: [], evidence: [],
    questions: ['Проводилась ли проверка ERC?'], counts: { unknown: 1 }, interval: [0, 100],
    answers: (input.answers || []).map(text => ({ source: 'Ответ кандидата', text })),
    rows: [{ requirement: { name: 'ERC', id: 'K01' }, state: 'unknown', edges: [] }],
  })),
} }));

function renderPage(path = '/recruitment') {
  window.scrollTo = vi.fn();
  hrApi.compareEngineering.mockClear();
  render(<MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/recruitment" element={<RecruitmentWorkspace />}>
        <Route path="analysis/:candidateId/:vacancyId" element={<MatchAnalysis />} />

      </Route>
      <Route path="/research" element={<Experiment />} />
    </Routes>
  </MemoryRouter>);
}
const back = () => fireEvent.click(screen.getByText('К результатам подбора'));

it('сохраняет сортировку и выбирает одну пару в обоих режимах', async () => {
  renderPage();
  const buttons = await screen.findAllByRole('button', { name: 'Обоснование' });
  expect(hrApi.compareEngineering).not.toHaveBeenCalled();
  fireEvent.click(buttons[0]);
  await screen.findByText('Анализ по правилам');
  expect(hrApi.compareEngineering.mock.calls[0][0].resume).toBe('Проверял ERC');
  back();
  fireEvent.click(buttons[1]);
  await waitFor(() => expect(hrApi.compareEngineering.mock.calls[1][0].resume).toBe('DRC'));
  expect(hrApi.compareEngineering.mock.calls[0][1].aborted).toBe(true);
  back();
  fireEvent.click(screen.getByText('Вокруг кандидата'));
  fireEvent.click(screen.getByRole('button', { name: 'Обоснование' }));
  await screen.findByText('Анализ по правилам');
  expect(hrApi.compareEngineering.mock.calls[2][0]).toMatchObject({ title: 'Платы', resume: 'DRC' });
  back();
  expect(screen.queryByText('Экспериментальные данные')).toBeNull();
  fireEvent.click(screen.getByText('Этапы откликов'));
  const stage = screen.getByText('Все этапы').closest('select');
  fireEvent.change(stage, { target: { value: 'screening' } });
  expect(stage).toHaveValue('screening');
  expect(screen.queryByLabelText('Метод анализа')).not.toBeInTheDocument();
});

it('передаёт токен текущей сессии и отмену запроса', async () => {
  const { hrApi: api, setAuthToken } = await vi.importActual('../../api/client');
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
  vi.stubGlobal('fetch', fetcher);
  const { signal } = new AbortController();
  try {
    setAuthToken('synthetic');
    await api.compareEngineering({ demo: 'Б' }, signal);
    expect(fetcher).toHaveBeenCalledWith('/api/engineering/compare', expect.objectContaining({
      method: 'POST', signal, headers: expect.objectContaining({ Authorization: 'Bearer synthetic' }),
    }));
  } finally {
    setAuthToken(null);
    vi.unstubAllGlobals();
  }
});

it('фильтрует рёбра, показывает источник и не соединяет отсутствующие компетенции', async () => {
  const { EvidenceGraph } = await import('../../components/CompetenceGraph');
  const edge = (text, state) => ({
    state, reason: 'Основание ' + text, relation: 'normalized',
    evidence: { text, context: text, source: 'Резюме', experience: 'practice' },
  });
  const rows = [
    { requirement: { name: 'Проверка ERC', id: 'K01' }, state: 'conflict',
      edges: [edge('Проверял ERC', 'supported'), edge('Не проверял ERC', 'contradicted')] },
    { requirement: { name: 'Gerber', id: 'K02' }, state: 'unknown', edges: [] },
    { requirement: { name: 'Проверка DRC', id: 'K03' }, state: 'supported',
      edges: [edge('Проверял DRC', 'supported'), edge('Изучал DRC', 'unknown')] },
  ];
  render(<EvidenceGraph data={{ rows }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Не проверял ERC' }));
  expect(screen.getByText(/Основание Не проверял ERC/)).toBeInTheDocument();
  expect(screen.getByText(/Резюме · Практика/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Фильтр связей'), { target: { value: 'supported' } });
  expect(screen.queryByRole('button', { name: 'Не проверял ERC' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Изучал DRC' })).toBeNull();
  expect(screen.getByText(/K02 Gerber/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Gerber/ })).toBeNull();
});

it('строит матрицу из трёх последовательных запросов M4', async () => {
  const { ControlMatrix } = await import('../../components/CompetenceGraph');
  hrApi.compareEngineering.mockClear();
  hrApi.compareEngineering.mockImplementationOnce(async input => ({
    ...input, task: { title: 'Платы' }, rows: [{ requirement: { name: 'ERC', id: 'K01' }, state: 'supported' }],
    blockers: [], interval: [100, 100],
  }));
  render(<ControlMatrix />);
  await screen.findByText('Матрица соответствия · M4');
  expect(hrApi.compareEngineering.mock.calls.map(([input]) => input))
    .toEqual(['А','Б','В'].map(demo => ({ demo, method: 'M4' })));
  expect(screen.getByText('100–100%')).toBeInTheDocument();
});

it('сохраняет поиск и позицию, запускает комплексный анализ только по кнопке', async () => {
  renderPage();
  const search = await screen.findByPlaceholderText(/Поиск вакансии/);
  fireEvent.change(search, { target: { value: 'Платы' } });
  const button = (await screen.findAllByText('Обоснование'))[0];
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 345 });
  fireEvent.click(button);
  await screen.findByText('Анализ по правилам');
  expect(hrApi.compareEngineering).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Запустить комплексный анализ'));
  await screen.findByText('Комплексный анализ');
  fireEvent.click(screen.getByText('Сформировать опросник'));
  fireEvent.change(screen.getByLabelText('Ответ кандидата'), {target:{value:'Проверял ERC'}});
  expect(hrApi.compareEngineering).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('Уточнить результат'));
  await screen.findByText(/До уточнения/);
  expect(hrApi.compareEngineering.mock.calls[2][0]).toMatchObject({method:'M4', answers:['Проверял ERC']});
  back();
  expect(search).toHaveValue('Платы');
  expect(window.scrollTo).toHaveBeenLastCalledWith(0, 345);
});

it('при ошибке модели действительно пересчитывает по правилам', async () => {
  renderPage('/recruitment/analysis/2/1');
  await screen.findByText('Анализ по правилам');
  hrApi.compareEngineering.mockRejectedValueOnce(Object.assign(new Error('Локальные модели недоступны'), {status:503}));
  fireEvent.click(screen.getByText('Запустить комплексный анализ'));
  await screen.findByText(/Использованы правила/);
  expect(hrApi.compareEngineering.mock.calls.map(([r]) => r.method)).toEqual(['rules','M4','rules']);
  expect(screen.queryByText('Комплексный анализ')).toBeNull();
});

it('показывает ошибку загрузки без оценки и позволяет повторить', async () => {
  hrApi.getCandidate.mockRejectedValueOnce(new Error('missing'));
  renderPage('/recruitment/analysis/2/1');
  await screen.findByRole('alert');
  expect(hrApi.compareEngineering).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Повторить'));
  await screen.findByText('Анализ по правилам');
});

import ActivityGraph from '../../components/ActivityGraph';

it('объединяет общий источник и не добавляет связи изолированному узлу', () => {
  const edge = { state:'supported', evidence:{ text:'Плата', context:'Разводил платы', source:'Резюме' }, reason:'Практика' };
  const rows = ['Схема','Разводка','Документы'].map((name,id)=>({
    requirement:{name,id},state:id===2?'unknown':'supported', edges:id===2?[]:[edge,edge]
  }));
  render(<ActivityGraph data={{rows}}/>);
  expect(screen.getAllByRole('button',{name:'Плата'})).toHaveLength(1);
  expect(screen.getAllByRole('button',{name:/Связь с/})).toHaveLength(2);
  fireEvent.click(screen.getByRole('button',{name:/Связь с требованием «Разводка/}));
  expect(screen.getByText('Разводил платы')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Документы'}));
  expect(screen.getByText(/нет подходящего фрагмента/)).toBeVisible();
});

it('открывает архив на отдельном маршруте', async () => {
  renderPage('/research');
  await screen.findByText('Без связей');
  fireEvent.change(screen.getByLabelText('Метод анализа'), { target: { value: 'M1' } });
  await waitFor(() => expect(hrApi.compareEngineering.mock.calls[1][0].method).toBe('M1'));
});

it('переключает основные и косвенные связи без потери исходной цитаты', () => {
  const edges=['supported','unknown'].map((state,i)=>({state,evidence:{text:'Пример '+i,context:'Текст '+i,source:'Резюме'}}));
  render(<ActivityGraph data={{rows:[{requirement:{id:'1',name:'Проверка'},state:'supported',edges}]}}/>);
  expect(screen.queryByText('Пример 1')).toBeNull();
  fireEvent.click(screen.getByText('Все связи'));
  fireEvent.click(screen.getByText('Пример 1'));
  expect(screen.getByText('Текст 1')).toBeVisible();
});
