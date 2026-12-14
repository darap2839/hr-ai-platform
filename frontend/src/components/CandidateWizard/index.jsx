import { useState, useRef } from 'react';
import { X, Upload, ArrowLeft, ArrowRight, Check, FileText } from 'lucide-react';
import { documentsApi } from '../../api/client';
import { FieldError, FormError, fieldErrorProps } from '../FormError';
import { documentFileError, documentRequestError, emailError, fullNameError, normalizeName, phoneError } from '../../utils/formValidation';

const emptyCandidate = { full_name: '', email: '', phone: '', skills: '', experience_years: '', resume_text: '' };

const techKeywords = [
  'Python', 'Java', 'JavaScript', 'TypeScript', 'React', 'Vue', 'Angular', 'Node.js',
  'Django', 'Flask', 'FastAPI', 'Spring', 'PHP', 'C#', 'Go', 'PostgreSQL', 'MySQL',
  'MongoDB', 'Redis', 'Docker', 'Kubernetes', 'AWS', 'Azure', 'Git', 'Linux', 'HTML',
  'CSS', 'REST API', 'SQL', 'NoSQL', 'RabbitMQ', 'Kafka', 'CI/CD', 'Nginx'
];

const nonResumeMarkers = [
  'отзыв о работе студента',
  'студент-практикант',
  'руководитель практики',
  'вид практики',
  'сроки прохождения практики',
  'программа практики',
  'практическое задание',
  'наименование принимающей организации',
];

const resumeMarkers = [
  'резюме', 'cv', 'curriculum vitae', 'опыт работы', 'навыки', 'skills', 'experience',
  'контакты', 'портфолио', 'github', 'linkedin', 'hh.ru', 'habr career'
];

const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();

function isPracticeReview(text) {
  const lower = text.toLowerCase();
  const markerCount = nonResumeMarkers.filter(marker => lower.includes(marker)).length;
  const hasPracticeStructure = lower.includes('руководитель практики') && lower.includes('студент');
  return markerCount >= 2 || hasPracticeStructure;
}

function hasResumeSignals(text) {
  const lower = text.toLowerCase();
  return resumeMarkers.some(marker => lower.includes(marker)) || /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text);
}

function extractFullName(text) {
  const lines = text
    .split('\n')
    .map(line => normalize(line))
    .filter(Boolean)
    .slice(0, 40);

  const labeledPatterns = [
    /(?:фио|ф\.и\.о\.|имя|кандидат)\s*[:\-]\s*([А-ЯЁA-Z][А-ЯЁA-Zа-яёa-z\-]+\s+[А-ЯЁA-Zа-яёa-z\-]+(?:\s+[А-ЯЁA-Zа-яёa-z\-]+)?)/i,
    /([А-ЯЁA-Z][а-яёa-z\-]+\s+[А-ЯЁA-Z][а-яёa-z\-]+(?:\s+[А-ЯЁA-Z][а-яёa-z\-]+)?)\s*(?:—|-)\s*(?:backend|frontend|python|java|developer|разработчик|аналитик)/i,
  ];

  for (const pattern of labeledPatterns) {
    const match = text.match(pattern);
    if (match?.[1]) return normalize(match[1]);
  }

  for (const line of lines) {
    const lower = line.toLowerCase();
    const words = line.split(' ');
    const looksLikeName = words.length >= 2 && words.length <= 4 && line.length <= 80;
    const hasForbiddenWords = [
      'акционерное', 'общество', 'организация', 'отзыв', 'студент', 'практика', 'руководитель',
      'наименование', 'программа', 'задание', 'сроки', 'вид', 'тема', 'резюме', 'resume', 'cv'
    ].some(word => lower.includes(word));
    const hasDigitsOrSymbols = /[0-9@_:()«»]/.test(line);
    const startsWithCapital = /^[А-ЯЁA-Z][а-яёa-z\-]+\s+[А-ЯЁA-Z][а-яёa-z\-]+/.test(line);

    if (looksLikeName && startsWithCapital && !hasForbiddenWords && !hasDigitsOrSymbols) {
      return line;
    }
  }

  return '';
}

function extractExperienceYears(text) {
  const patterns = [
    /опыт(?:\s+работы)?\s*:?\s*(-?\d+)\s*(?:год|года|лет)/i,
    /(-?\d+)\s*(?:год|года|лет)\s+(?:опыта|коммерческого опыта|работы)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1];
  }

  return '';
}

const candidateFields = [
  ['full_name', 'ФИО *', 'text'],
  ['email', 'Email *', 'email'],
  ['phone', 'Телефон', 'tel'],
  ['experience_years', 'Опыт (лет)', 'number'],
  ['skills', 'Навыки', 'text'],
];

export default function CandidateWizard({ onClose, onSave, initialData }) {
  const [step, setStep] = useState(initialData ? 2 : 1);
  const [candidate, setCandidate] = useState(() => Object.fromEntries(
    Object.keys(emptyCandidate).map(field => [field, initialData?.[field] ?? emptyCandidate[field]]),
  ));
  const [dragActive, setDragActive] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [fileError, setFileError] = useState('');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [saveError, setSaveError] = useState('');
  const fileInputRef = useRef(null);

  const processingFile = useRef(false);

  const processFile = async (file) => {
    if (processingFile.current) return;
    setFileError('');
    const invalidFile = documentFileError(file);
    if (invalidFile) {
      setFileError(invalidFile);
      return;
    }

    processingFile.current = true;
    setProcessing(true);
    try {
      const { content_text: text } = await documentsApi.previewDocument(file);
      if (typeof text !== 'string' || !text.trim()) {
        throw new Error('Не удалось извлечь текст из файла.');
      }
      if (isPracticeReview(text) && !hasResumeSignals(text)) {
        throw new Error('Загрузите резюме кандидата или заполните данные вручную.');
      }

      const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      const phoneMatch = text.match(/(?:\+?\d[\d\s().-]{8,}\d)/);
      const lowerText = text.toLowerCase();
      const foundSkills = techKeywords.filter(tech => lowerText.includes(tech.toLowerCase()));

      setCandidate({
        full_name: extractFullName(text),
        email: emailMatch ? emailMatch[0].toLowerCase() : '',
        phone: phoneMatch ? phoneMatch[0].trim() : '',
        experience_years: extractExperienceYears(text),
        skills: foundSkills.join(', '),
        resume_text: text,
      });
      setStep(2);
      setErrors({});
      setSaveError('');
    } catch (error) {
      setFileError(documentRequestError(error, 'Не удалось прочитать резюме. Попробуйте выбрать другой файл.'));
    } finally {
      processingFile.current = false;
      setProcessing(false);
    }
  };

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(e.type === 'dragenter' || e.type === 'dragover');
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files?.[0]) await processFile(e.dataTransfer.files[0]);
  };

  const updateField = (field, value) => {
    setCandidate(current => ({ ...current, [field]: value }));
    setErrors(current => ({ ...current, [field]: '' }));
    setSaveError('');
  };

  const handleSave = async event => {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const experience = String(candidate.experience_years);
    const invalidExperience = form.elements.experience_years.validity.badInput
      || (experience !== '' && (!/^\d+$/.test(experience) || Number(experience) > 60));
    const nextErrors = {
      full_name: fullNameError(candidate.full_name),
      email: emailError(candidate.email, true),
      phone: phoneError(candidate.phone),
      experience_years: invalidExperience ? 'Введите целое число от 0 до 60.' : '',
    };
    setErrors(nextErrors);
    setSaveError('');
    const firstInvalid = Object.keys(nextErrors).find(field => nextErrors[field]);
    if (firstInvalid) {
      form.elements[firstInvalid].focus();
      return;
    }
    setSaving(true);
    try {
      await onSave({
        ...candidate,
        full_name: normalizeName(candidate.full_name),
        email: candidate.email.trim(),
        phone: candidate.phone.trim(),
      });
      setStep(3);
    } catch (err) {
      const emailIssue = (Array.isArray(err.detail) && err.detail.some(issue => issue.loc?.at(-1) === 'email'))
        || ([400, 409].includes(err.status) && /email|почт/i.test(err.message));
      if (emailIssue) {
        setErrors({ email: err.status === 422 ? 'Проверьте адрес электронной почты.' : err.message });
        form.elements.email.focus();
      } else {
        setSaveError(documentRequestError(err, 'Проверьте данные и повторите сохранение.'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="candidate-wizard-title" onClick={e => e.stopPropagation()} style={{ maxWidth: '700px' }}>
        <div className="modal-header">
          <h2 id="candidate-wizard-title">{initialData ? 'Редактировать кандидата' : 'Добавить кандидата'}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Закрыть форму кандидата"><X size={20} /></button>
        </div>

        <div style={{ padding: '20px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            {['Загрузка резюме', 'Проверка', 'Готово'].map((label, idx) => (
              <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div style={{
                  width: '32px', height: '32px', borderRadius: '50%',
                  background: step > idx + 1 ? '#166534' : step === idx + 1 ? '#0b73ff' : '#e2e8f0',
                  color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 'bold'
                }}>
                  {step > idx + 1 ? <Check size={16} /> : idx + 1}
                </div>
                <span style={{ fontSize: '14px', color: step === idx + 1 ? '#0b73ff' : '#64748b' }}>{label}</span>
                {idx < 2 && <div style={{ width: '40px', height: '2px', background: step > idx + 1 ? '#166534' : '#e2e8f0' }} />}
              </div>
            ))}
          </div>
        </div>

        {step === 1 && (
          <div style={{ padding: '40px 24px' }}>
            <div style={{ textAlign: 'center', marginBottom: '24px' }}>
              <FileText size={48} color="#0b73ff" style={{ marginBottom: '16px' }} />
              <h3 style={{ marginBottom: '8px' }}>Загрузите резюме кандидата</h3>
              <p style={{ color: '#64748b' }}>Система извлечёт данные, но перед сохранением их нужно проверить</p>
            </div>

            <div
              onDragEnter={handleDrag} onDragLeave={handleDrag} onDragOver={handleDrag} onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              style={{
                border: `2px dashed ${dragActive ? '#0b73ff' : '#cbd5e1'}`,
                borderRadius: '12px', padding: '40px', textAlign: 'center',
                background: dragActive ? '#eff6ff' : '#f8fafc', cursor: 'pointer',
                transition: 'all 0.3s ease'
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.txt"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void processFile(file);
                }}
                style={{ display: 'none' }}
              />
              {processing ? (
                <div>
                  <div style={{ fontSize: '18px', fontWeight: '500', marginBottom: '8px' }}>Извлечение текста резюме…</div>
                  <div style={{ color: '#64748b' }}>Пожалуйста, подождите</div>
                </div>
              ) : (
                <div>
                  <Upload size={40} color="#0b73ff" style={{ marginBottom: '12px' }} />
                  <p style={{ margin: '0 0 8px 0', fontWeight: '500', fontSize: '16px' }}>Перетащите файл сюда</p>
                  <p style={{ margin: '0 0 16px 0', fontSize: '13px', color: '#64748b' }}>или кликните для выбора</p>
                  <p style={{ margin: 0, fontSize: '12px', color: '#64748b' }}>PDF, DOCX, TXT, до 10 МБ</p>
                </div>
              )}
            </div>
            {fileError && <div style={{ marginTop: '12px' }}><FormError title="Резюме не загружено" message={fileError} /></div>}
          </div>
        )}

        {step === 2 && (
          <form id="candidate-form" noValidate onSubmit={handleSave} style={{ padding: '24px' }}>
            <h3 style={{ marginBottom: '16px' }}>Проверьте данные кандидата</h3>
            <div style={{ display: 'grid', gap: '16px' }}>
              <FormError message={Object.values(errors).some(Boolean) ? 'Исправьте отмеченные поля и повторите сохранение.' : ''} />
              <FormError title="Кандидат не сохранён" message={saveError} />
              {candidateFields.map(([field, label, type]) => {
                const id = 'candidate-' + field;
                return (
                  <div key={field}>
                    <label htmlFor={id} style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>{label}</label>
                    <input
                      {...fieldErrorProps(id, errors[field])}
                      name={field}
                      type={type}
                      required={field === 'full_name' || field === 'email'}
                      {...(type === 'number' ? { min: 0, max: 60, step: 1 } : {})}
                      value={candidate[field]}
                      onChange={e => updateField(field, e.target.value)}
                      style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                    />
                    <FieldError id={id} message={errors[field]} />
                  </div>
                );
              })}
              <div>
                <label htmlFor="candidate-resume-text" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>Резюме</label>
                <textarea id="candidate-resume-text" value={candidate.resume_text} onChange={e => setCandidate({ ...candidate, resume_text: e.target.value })} rows={6} style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1' }} />
              </div>
            </div>
          </form>
        )}

        {step === 3 && (
          <div style={{ padding: '60px 24px', textAlign: 'center' }}>
            <div style={{ width: '80px', height: '80px', background: '#d1fae5', borderRadius: '50%', display: 'grid', placeItems: 'center', margin: '0 auto 24px' }}>
              <Check size={40} color="#166534" />
            </div>
            <h2 style={{ marginBottom: '12px' }}>{initialData ? 'Изменения сохранены!' : 'Кандидат добавлен!'}</h2>
            <p style={{ color: '#64748b', marginBottom: '24px' }}>Данные успешно сохранены</p>
          </div>
        )}

        <div style={{ padding: '16px 24px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between' }}>
          {step === 2 && !initialData ? (
            <button onClick={() => setStep(1)} className="secondary-button"><ArrowLeft size={18} /> Назад</button>
          ) : <div />}
          {step === 1 && !processing && (
            <button onClick={() => setStep(2)} className="secondary-button">Заполнить вручную <ArrowRight size={18} /></button>
          )}
          {step === 2 && (
            <button type="submit" form="candidate-form" className="primary-button" disabled={saving} style={{ background: saving ? '#94a3b8' : '#166534' }}>
              {saving ? 'Сохранение...' : <><Check size={18} /> Сохранить кандидата</>}
            </button>
          )}
          {step === 3 && (
            <button onClick={onClose} className="primary-button" style={{ background: '#166534' }}><Check size={18} /> Готово</button>
          )}
        </div>
      </div>
    </div>
  );
}
