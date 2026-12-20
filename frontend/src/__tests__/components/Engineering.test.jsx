import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import RecruitmentPage from '../../pages/RecruitmentFlow';
import { hrApi } from '../../api/client';

vi.mock('../../api/client', () => ({ hrApi: {
  vacancies: async () => [{ id: 1, title: 'Платы', required_skills: ['ERC'], status: 'open' }],
  candidates: async () => [
    { id: 2, full_name: 'Профиль X', skills: [], resume_text: 'DRC' },
    { id: 3, full_name: 'Профиль Y', skills: ['ERC'], resume_text: 'Проверял ERC' },
  ],
  applications: async () => [],
  compareEngineering: vi.fn(async input => ({
    ...input, task: { title: input.title }, models: {}, baseline: 0, blockers: [], evidence: [],
    rows: [{ requirement: { name: 'ERC', id: 'K01' }, state: 'unknown', edges: [] }],
  })),
} }));

it('сохраняет сортировку и выбирает одну пару в обоих режимах', async () => {
  render(<RecruitmentPage />);
  const buttons = await screen.findAllByRole('button', { name: 'Граф соответствия компетенций' });
  expect(hrApi.compareEngineering).not.toHaveBeenCalled();
  fireEvent.click(buttons[0]);
  await screen.findByText('Без связей');
  expect(hrApi.compareEngineering.mock.calls[0][0].resume).toBe('Проверял ERC');
  fireEvent.click(buttons[1]);
  await waitFor(() => expect(hrApi.compareEngineering.mock.calls[1][0].resume).toBe('DRC'));
  expect(hrApi.compareEngineering.mock.calls[0][1].aborted).toBe(true);
  fireEvent.click(screen.getByText('Вокруг кандидата'));
  fireEvent.click(screen.getByRole('button', { name: 'Граф соответствия компетенций' }));
  await screen.findByText('Без связей');
  expect(hrApi.compareEngineering.mock.calls[2][0]).toMatchObject({ title: 'Платы', resume: 'DRC' });
  fireEvent.change(screen.getByLabelText('Метод анализа'), { target: { value: 'M1' } });
  await waitFor(() => expect(hrApi.compareEngineering.mock.calls[3][0].method).toBe('M1'));
  fireEvent.click(screen.getByText('Pipeline откликов'));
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
  ];
  render(<EvidenceGraph data={{ rows }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Не проверял ERC' }));
  expect(screen.getByText(/Основание Не проверял ERC/)).toBeInTheDocument();
  expect(screen.getByText(/Резюме · Практика/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Фильтр связей'), { target: { value: 'supported' } });
  expect(screen.queryByRole('button', { name: 'Не проверял ERC' })).toBeNull();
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
