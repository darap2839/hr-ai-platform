import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { documentsApi } from '../../api/client';
import CandidateWizard from '../../components/CandidateWizard';

vi.mock('../../api/client', () => ({
  documentsApi: { previewDocument: vi.fn() },
}));

describe('CandidateWizard', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('keeps a failed upload on the upload step and displays the server error', async () => {
    documentsApi.previewDocument.mockRejectedValueOnce(new Error('Не удалось извлечь текст'));
    const onSave = vi.fn();
    const { container } = render(<CandidateWizard onClose={vi.fn()} onSave={onSave} />);
    const file = new File(['broken data'], 'broken.pdf', { type: 'application/pdf' });

    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });

    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось извлечь текст');
    expect(documentsApi.previewDocument).toHaveBeenCalledWith(file);
    expect(screen.queryByText('Проверьте данные кандидата')).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('prefills the review form with real text returned by the server', async () => {
    const content = 'Иван Иванов\nОпыт работы: 5 лет\nPython\nivan@example.org';
    documentsApi.previewDocument.mockResolvedValueOnce({ content_text: content });
    const { container } = render(<CandidateWizard onClose={vi.fn()} onSave={vi.fn()} />);
    const file = new File(['pdf'], 'resume.pdf', { type: 'application/pdf' });

    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });

    expect(await screen.findByDisplayValue('ivan@example.org')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Иван Иванов')).toBeInTheDocument();
    expect(screen.getByLabelText('Резюме')).toHaveValue(content);
  });

  it('leaves an unknown email blank and explains why saving is blocked', async () => {
    documentsApi.previewDocument.mockResolvedValueOnce({ content_text: 'Иван Иванов\nОпыт работы: 5 лет\nPython' });
    const onSave = vi.fn();
    const { container } = render(<CandidateWizard onClose={vi.fn()} onSave={onSave} />);
    const file = new File(['resume'], 'resume.txt', { type: 'text/plain' });

    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });

    expect(await screen.findByText('Проверьте данные кандидата')).toBeInTheDocument();
    expect(container.querySelector('input[type="email"]')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить кандидата' }));
    expect(await screen.findByText('Укажите электронную почту.')).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('marks invalid fields and preserves the values so the user can correct them', async () => {
    const onSave = vi.fn().mockResolvedValue({});
    render(<CandidateWizard onClose={vi.fn()} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Заполнить вручную' }));
    const name = screen.getByLabelText('ФИО *');
    const email = screen.getByLabelText('Email *');
    const experience = screen.getByLabelText('Опыт (лет)');
    fireEvent.change(name, { target: { value: 'Иванов' } });
    fireEvent.change(email, { target: { value: 'ivan.example.org' } });
    fireEvent.change(experience, { target: { value: '2147483648' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить кандидата' }));
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(experience).toHaveAttribute('aria-invalid', 'true');
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: 'Иванов Иван' } });
    fireEvent.change(email, { target: { value: 'ivan@example.org' } });
    fireEvent.change(experience, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить кандидата' }));
    expect(await screen.findByText('Кандидат добавлен!')).toBeVisible();
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('opens the saved record for editing and stays there when the server rejects the change', async () => {
    const data = { full_name: 'Иван Иванов', email: 'ivan@example.org', experience_years: 0 };
    const failure = Object.assign(new Error('Кандидат с таким email уже существует'), { status: 409 });
    const onSave = vi.fn().mockRejectedValue(failure);
    render(<CandidateWizard onClose={vi.fn()} onSave={onSave} initialData={data} />);
    expect(screen.getByLabelText('Опыт (лет)')).toHaveValue(0);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить кандидата' }));
    expect(await screen.findByText(failure.message)).toBeVisible();
    expect(screen.getByLabelText('Email *')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('Изменения сохранены!')).not.toBeInTheDocument();
  });
});
