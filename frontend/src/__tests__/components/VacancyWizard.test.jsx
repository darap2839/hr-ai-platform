import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setAuthToken } from '../../api/client';
import VacancyWizard from '../../components/VacancyWizard';

let originalScroll;
beforeEach(() => {
  originalScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  if (originalScroll) Element.prototype.scrollIntoView = originalScroll;
  else delete Element.prototype.scrollIntoView;
  setAuthToken(null);
  vi.unstubAllGlobals();
});

const reply = (content) => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content } }] }),
});

function send(text) {
  const chat = screen.getByPlaceholderText('Задайте вопрос или опишите вакансию...');
  fireEvent.change(chat, { target: { value: text } });
  fireEvent.keyDown(chat, { key: 'Enter' });
}

it('uses the current token and takes facts for a follow-up draft from previous user turns', async () => {
  const draft = {
    title: 'Python Developer',
    department: 'Выдуманный отдел',
    description: 'Разработка сервисов',
    required_skills: 'Python, FastAPI, C++',
    salary_from: '100000',
    salary_to: '150000',
  };
  setAuthToken('token-before-refresh');
  const fetch = vi.fn()
    .mockImplementationOnce(async () => {
      setAuthToken('token-after-refresh');
      return reply('Уточните отдел.');
    })
    .mockResolvedValueOnce(reply(JSON.stringify(draft)));
  vi.stubGlobal('fetch', fetch);
  const { container } = render(<VacancyWizard onClose={vi.fn()} onSave={vi.fn()} />);
  send('Подбираем Python Developer для разработки сервисов на Python и FastAPI.');
  expect(await screen.findByText('Уточните отдел.')).toBeVisible();
  send('составь карточку');

  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch).toHaveBeenNthCalledWith(1, '/api/ai/chat', expect.objectContaining({
    method: 'POST',
    headers: expect.objectContaining({ Authorization: 'Bearer token-before-refresh' }),
  }));
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/ai/chat', expect.objectContaining({
    method: 'POST',
    headers: expect.objectContaining({ Authorization: 'Bearer token-after-refresh' }),
  }));
  const source = JSON.parse(fetch.mock.calls[1][1].body).messages[1].content;
  expect(source).toBe('Подбираем Python Developer для разработки сервисов на Python и FastAPI.');
  expect(await screen.findByDisplayValue(draft.title)).toBeVisible();
  expect(screen.getByDisplayValue('Python, FastAPI')).toBeVisible();
  expect(screen.queryByDisplayValue(draft.department)).not.toBeInTheDocument();
  expect([...container.querySelectorAll('input[type="number"]')].map(input => input.value)).toEqual(['', '']);
});

it('clarifies the standard and opens a card for the same engineer without inventing fields', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const onSave = vi.fn();
  const { container } = render(<VacancyWizard onClose={vi.fn()} onSave={onSave} />);

  send('5 требований к инженеру 2 категории поров стандарут');
  expect(await screen.findByText(/название или код профстандарта/)).toBeVisible();
  expect(screen.getByText(/Это предварительный список/)).toBeVisible();
  send('составь карточку');

  expect(await screen.findByDisplayValue('Инженер II категории')).toBeVisible();
  expect(screen.getByText('Укажите отдел перед сохранением вакансии.')).toBeVisible();
  expect([...container.querySelectorAll('input[type="number"]')].map(input => input.value)).toEqual(['', '']);
  expect(fetch).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
});

it('asks for a job title when a card was requested without source data', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<VacancyWizard onClose={vi.fn()} onSave={vi.fn()} />);

  send('составь карточку');
  expect(await screen.findByText(/Для карточки укажите название должности/)).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps explicit vacancy fields and salary bounds when opening the draft', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<VacancyWizard onClose={vi.fn()} onSave={vi.fn()} />);

  send(['Создай вакансию.', 'Название: Инженер по испытаниям', 'Отдел: Испытательная лаборатория',
    'Описание: Проведение измерений', 'Навыки: измерения, отчётность', 'Зарплата от 100 000 до 150 000'].join('\n'));
  expect(await screen.findByDisplayValue('Инженер по испытаниям')).toBeVisible();
  expect(screen.getByDisplayValue('Испытательная лаборатория')).toBeVisible();
  expect(screen.getByDisplayValue('Проведение измерений')).toBeVisible();
  expect(screen.getByDisplayValue('измерения, отчётность')).toBeVisible();
  expect(screen.getByDisplayValue('100000')).toBeVisible();
  expect(screen.getByDisplayValue('150000')).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
});

it('separates all labelled fields in the one-line stand prompt', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<VacancyWizard onClose={vi.fn()} onSave={vi.fn()} />);

  send('Создай черновик вакансии. Название: Инженер по испытаниям. Отдел: Лаборатория. Зарплата от 100000 до 140000 рублей. Навык: испытания ПЛИС.');
  expect(await screen.findByDisplayValue('Инженер по испытаниям')).toBeVisible();
  expect(screen.getByDisplayValue('Лаборатория')).toBeVisible();
  expect(screen.getByDisplayValue('100000')).toBeVisible();
  expect(screen.getByDisplayValue('140000')).toBeVisible();
  expect(screen.getByDisplayValue('испытания ПЛИС')).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
});

it('does not display a garbled answer from the local model', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply('Навыки: 意識能力')));
  render(<VacancyWizard onClose={vi.fn()} onSave={vi.fn()} />);

  send('Подскажи, какие навыки включить');
  expect(await screen.findByText(/Уточните должность и направление работ/)).toBeVisible();
  expect(screen.queryByText(/意識能力/)).not.toBeInTheDocument();
});

it('allows manual entry and rejects an inverted salary range before saving', async () => {
  const onSave = vi.fn();
  render(<VacancyWizard onClose={vi.fn()} onSave={onSave} />);
  fireEvent.click(screen.getByRole('button', { name: 'Заполнить вручную' }));
  fireEvent.change(screen.getByLabelText('Название *'), { target: { value: 'Инженер' } });
  fireEvent.change(screen.getByLabelText('Отдел *'), { target: { value: 'Контроль качества' } });
  fireEvent.change(screen.getByLabelText('Зарплата от (руб.)'), { target: { value: '150000' } });
  fireEvent.change(screen.getByLabelText('Зарплата до (руб.)'), { target: { value: '100000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить вакансию' }));
  expect(screen.getByText('Верхняя граница зарплаты должна быть не меньше нижней.')).toBeVisible();
  expect(onSave).not.toHaveBeenCalled();
});
