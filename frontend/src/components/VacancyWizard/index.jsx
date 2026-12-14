import { useState, useRef, useEffect } from 'react';
import { X, Sparkles, Upload, ArrowLeft, ArrowRight, Check, MessageSquare } from 'lucide-react';
import { apiRequest, documentsApi } from '../../api/client';
import { FieldError, FormError, fieldErrorProps } from '../FormError';
import { documentFileError, documentRequestError } from '../../utils/formValidation';
import {
  asksAboutQualificationStandard,
  asksForVacancyDraft,
  isReadableVacancyAdvice,
  parseVacancyDraft,
  readExplicitVacancy,
  requirementsClarification,
  vacancySource,
} from './vacancyAssistant';

const emptyVacancy = { title: '', department: '', description: '', required_skills: '', salary_from: '', salary_to: '' };
const maxSalary = 2147483647;

export default function VacancyWizard({ onClose, onSave, initialVacancy = null, isEditing = false, pageMode = false }) {
  const [step, setStep] = useState(initialVacancy ? 2 : 1);
  const [vacancy, setVacancy] = useState(() => {
    if (!initialVacancy) return emptyVacancy;
    return {
      ...emptyVacancy,
      ...initialVacancy,
      required_skills: Array.isArray(initialVacancy.required_skills)
        ? initialVacancy.required_skills.join(', ')
        : String(initialVacancy.required_skills || ''),
      salary_from: initialVacancy.salary_from ?? '',
      salary_to: initialVacancy.salary_to ?? ''
    };
  });
  const [dragActive, setDragActive] = useState(false);
  const [aiProcessing, setAiProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [saveError, setSaveError] = useState('');
  const [fileError, setFileError] = useState('');
  const [chatMessages, setChatMessages] = useState(() => [
    {
      type: 'bot',
      text: isEditing
        ? 'Я ИИ-помощник по редактированию вакансии. Напишите, что изменить — например, «улучши описание» или «добавь требования к навыкам». Я обновлю черновик, а сохранить изменения сможете вы.'
        : 'Привет! Я помогу создать вакансию. Напишите описание или загрузите файл.'
    }
  ]);
  const [chatInput, setChatInput] = useState('');
  const fileInputRef = useRef(null);
  const chatEndRef = useRef(null);

  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages]);

  const requestAI = async (messages, maxTokens = 256) => {
    const result = await apiRequest('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ messages, max_tokens: maxTokens }),
    });
    const answer = result.choices?.[0]?.message?.content?.trim();
    if (!answer) throw new Error('AI Engine вернул пустой ответ');
    return answer;
  };

  const postAssistantReply = text => {
    setChatMessages(previous => [...previous, { type: 'bot', text }]);
  };

  const extractVacancy = async (source) => {
    const explicit = readExplicitVacancy(source);
    let draft = explicit;
    if (!explicit.title) {
      const answer = await requestAI([
        {
          role: 'system',
          content: 'Извлеки данные о вакансии из текста пользователя. Верни только JSON с четырьмя строками: title, department, description, required_skills. Копируй факты из исходного текста. Для отсутствующего значения используй пустую строку. Не добавляй своих компаний, отделов, условий, зарплат или навыков.'
        },
        { role: 'user', content: source }
      ], 256);
      draft = parseVacancyDraft(answer, source, explicit);
    }

    if (!draft.title) {
      postAssistantReply('Напишите название должности или добавьте строку «Должность: …».');
      return;
    }
    setVacancy(draft);
    postAssistantReply('Черновик открыт. Проверьте заполненные поля и внесите недостающие сведения.');
    setStep(2);
  };

  const parseVacancyFromText = async (text, { createVacancy = false } = {}) => {
    setAiProcessing(true);
    try {
      if (createVacancy || asksForVacancyDraft(text)) {
        const source = vacancySource(chatMessages, text, createVacancy);
        if (!source) {
          postAssistantReply('Для карточки укажите название должности. Если известны отдел, обязанности и навыки, добавьте их.');
          return;
        }
        await extractVacancy(source);
        return;
      }
      if (asksAboutQualificationStandard(text)) {
        postAssistantReply(requirementsClarification);
        return;
      }

      const conversation = chatMessages.slice(1).slice(-6).map(message => ({
        role: message.type === 'user' ? 'user' : 'assistant',
        content: message.text
      }));
      const answer = await requestAI([
        {
          role: 'system',
          content: 'Ты помощник HR по подготовке вакансий. Отвечай по-русски, короткими фразами. Учитывай предыдущие реплики. Если не хватает сведений, задай один уточняющий вопрос. Не выдумывай работодателя, обязанности, зарплату или условия. Для списка требований используй короткие пункты. Таблицы не используй.'
        },
        ...conversation,
        { role: 'user', content: text }
      ], 192);
      postAssistantReply(isReadableVacancyAdvice(answer)
        ? answer
        : 'Уточните должность и направление работ. По этим данным я смогу предложить требования для черновика.');
    } catch (err) {
      postAssistantReply('Не удалось обработать запрос. ' + (err.message || 'Попробуйте ещё раз.'));
    } finally {
      setAiProcessing(false);
    }
  };

  const handleEditWithAI = async (userMsg) => {
    setAiProcessing(true);
    try {
      const salaryRequest = /зарплат|оплат|оклад|salary|вилк/i.test(userMsg);
      const normalizeAmount = value => value.replace(/[\s\u00a0.,]/g, '');
      const formatAmount = value => Number(value).toLocaleString('ru-RU');
      const rangeMatch = userMsg.match(/(\d[\d\s\u00a0.,]*)\s*(?:до|[-–—])\s*(\d[\d\s\u00a0.,]*)/i);

      // Если пользователь называет поля «от» и «до» отдельно, разбираем
      // каждое поле напрямую и не зависим от формата ответа локальной модели.
      // Поддерживаем как «до 25000», так и «до с 200000 на 25000».
      if (salaryRequest) {
        const fromFieldMatch = userMsg.match(/(?:^|\s)от\s*(\d[\d\s\u00a0.,]*)\s+на\s*(\d[\d\s\u00a0.,]*)/i);
        const toFieldMatch = userMsg.match(/(?:^|\s)до\s+(?:с\s*)?(\d[\d\s\u00a0.,]*?)(?:\s+на\s*(\d[\d\s\u00a0.,]*))?(?=\s*(?:руб(?:лей|ля)?|р\.?|и\s|$))/i);
        const directChanges = {};
        if (fromFieldMatch) directChanges.salary_from = normalizeAmount(fromFieldMatch[2]);
        if (toFieldMatch) directChanges.salary_to = normalizeAmount(toFieldMatch[2] || toFieldMatch[1]);

        if (Object.keys(directChanges).length > 0) {
          const nextFrom = directChanges.salary_from ?? normalizeAmount(String(vacancy.salary_from || ''));
          const nextTo = directChanges.salary_to ?? normalizeAmount(String(vacancy.salary_to || ''));
          if (Object.values(directChanges).every(value => /^\d+$/.test(value))
            && (!nextFrom || !nextTo || Number(nextFrom) <= Number(nextTo))) {
            setVacancy(current => ({ ...current, ...directChanges }));
            const fromLabel = directChanges.salary_from ?? nextFrom;
            const toLabel = directChanges.salary_to ?? nextTo;
            setChatMessages(prev => [...prev, {
              type: 'bot',
              text: directChanges.salary_from && directChanges.salary_to
                ? 'Зарплатная вилка обновлена: от ' + formatAmount(fromLabel) + ' до ' + formatAmount(toLabel) + ' руб. Проверьте поля перед сохранением.'
                : 'Обновил указанное поле зарплаты. Проверьте, чтобы минимальная зарплата не превышала максимальную, перед сохранением.'
            }]);
            return;
          }
          if (nextFrom && nextTo && Number(nextFrom) > Number(nextTo)) {
            setChatMessages(prev => [...prev, {
              type: 'bot',
              text: 'Не применил изменение: итоговая зарплатная вилка должна быть корректной. Укажите «Зарплата от» не выше «Зарплата до».'
            }]);
            return;
          }
        }
      }

      // Однозначную зарплатную вилку применяем напрямую: локальная модель
      // иногда возвращает шаблонный текст вместо JSON или некорректные числа.
      if (salaryRequest && rangeMatch) {
        const from = normalizeAmount(rangeMatch[1]);
        const to = normalizeAmount(rangeMatch[2]);
        if (/^\d+$/.test(from) && /^\d+$/.test(to) && Number(from) <= Number(to)) {
          setVacancy(current => ({ ...current, salary_from: from, salary_to: to }));
          setChatMessages(prev => [...prev, {
            type: 'bot',
            text: 'Зарплатная вилка обновлена: от ' + formatAmount(from) + ' до ' + formatAmount(to) + ' руб. Проверьте поля перед сохранением.'
          }]);
          return;
        }
      }

      // Если пользователь просит заполнить поля по уже заданной вилке,
      // берём значения из черновика, а не поручаем модели повторно их угадывать.
      const fillSalaryFields = salaryRequest
        && /заполн|укаж|перенес|простав|внес/i.test(userMsg)
        && /пол|значен|вилк|зарплат/i.test(userMsg);
      if (fillSalaryFields && vacancy.salary_from !== '' && vacancy.salary_to !== '') {
        const from = normalizeAmount(String(vacancy.salary_from));
        const to = normalizeAmount(String(vacancy.salary_to));
        if (/^\d+$/.test(from) && /^\d+$/.test(to)) {
          setVacancy(current => ({ ...current, salary_from: from, salary_to: to }));
          setChatMessages(prev => [...prev, {
            type: 'bot',
            text: 'Заполнил поля «Зарплата от» и «Зарплата до» значениями из вилки: ' + formatAmount(from) + '–' + formatAmount(to) + ' руб. Проверьте поля перед сохранением.'
          }]);
          return;
        }
      }

      const conversation = chatMessages.slice(-8).map(message => ({
        role: message.type === 'user' ? 'user' : 'assistant',
        content: message.text
      }));
      const answer = await requestAI([
        {
          role: 'system',
          content: 'Ты ИИ-редактор вакансий HR-платформы радиоэлектронного предприятия. Текущий черновик вакансии в JSON: ' + JSON.stringify({
            title: vacancy.title,
            department: vacancy.department,
            description: vacancy.description,
            required_skills: vacancy.required_skills,
            salary_from: vacancy.salary_from,
            salary_to: vacancy.salary_to
          }) + ' . Отвечай только корректным JSON без Markdown в формате {"message":"ответ по-русски","changes":{}}. Допустимые ключи в changes: title, department, description, required_skills, salary_from, salary_to. В changes включай ТОЛЬКО поля, которые пользователь явно попросил изменить. Остальные поля не включай. Если пользователь просит изменить описание, меняй только description; если просит навыки — только required_skills и так далее. Если пользователь задаёт вопрос или просит совет, но не просит вносить изменения, верни changes как пустой объект и ответь в message. Не придумывай зарплату, требования, опыт или условия без просьбы пользователя. Значения полей возвращай строками; required_skills — строка со списком навыков через запятую; неизвестные значения не додумывай.'
        },
        ...conversation,
        { role: 'user', content: userMsg }
      ], 512);

      const jsonText = answer.match(/\{[\s\S]*\}/)?.[0];
      if (!jsonText) throw new Error('ИИ вернул ответ в неподходящем формате. Попробуйте сформулировать просьбу иначе.');
      const parsed = JSON.parse(jsonText);
      const allowedFields = ['title', 'department', 'description', 'required_skills', 'salary_from', 'salary_to'];
      const changes = {};
      if (parsed.changes && typeof parsed.changes === 'object' && !Array.isArray(parsed.changes)) {
        allowedFields.forEach(field => {
          if (!Object.prototype.hasOwnProperty.call(parsed.changes, field)) return;
          const value = Array.isArray(parsed.changes[field])
            ? parsed.changes[field].join(', ')
            : String(parsed.changes[field] ?? '');
          if (field === 'salary_from' || field === 'salary_to') {
            const amount = normalizeAmount(value);
            if (!/^\d+$/.test(amount)) return;
            changes[field] = amount;
          } else {
            changes[field] = value;
          }
        });
      }

      const changedFields = Object.keys(changes);
      const nextSalaryFrom = changes.salary_from ?? vacancy.salary_from;
      const nextSalaryTo = changes.salary_to ?? vacancy.salary_to;
      if (nextSalaryFrom !== '' && nextSalaryFrom !== null
        && nextSalaryTo !== '' && nextSalaryTo !== null
        && Number(nextSalaryFrom) > Number(nextSalaryTo)) {
        setChatMessages(prev => [...prev, {
          type: 'bot',
          text: 'Не применил изменение зарплаты: значение «Зарплата от» выше «Зарплата до». Укажите обе границы вилки так, чтобы минимальная зарплата была не больше максимальной.'
        }]);
        return;
      }
      if (changedFields.length > 0) {
        setVacancy(current => ({ ...current, ...changes }));
      }

      const fieldLabels = {
        title: 'название вакансии',
        department: 'отдел',
        description: 'описание',
        required_skills: 'навыки',
        salary_from: 'минимальная зарплата',
        salary_to: 'максимальная зарплата'
      };
      let reply;
      if (changedFields.length > 0) {
        if (Object.prototype.hasOwnProperty.call(changes, 'salary_from')
          && Object.prototype.hasOwnProperty.call(changes, 'salary_to')) {
          reply = 'Зарплатная вилка обновлена: от ' + formatAmount(changes.salary_from) + ' до ' + formatAmount(changes.salary_to) + ' руб. Проверьте поля перед сохранением.';
        } else {
          const labels = changedFields.map(field => fieldLabels[field]).filter(Boolean);
          reply = 'Обновлены поля: ' + labels.join(', ') + '. Проверьте изменения перед сохранением.';
        }
      } else {
        const modelMessage = String(parsed.message || '').trim();
        const isPlaceholder = !modelMessage
          || /краткий ответ по-русски|краткий ответ|ваш ответ здесь|ответ по-русски/i.test(modelMessage);
        reply = isPlaceholder
          ? 'Не удалось определить изменения. Уточните, какое поле и как нужно изменить.'
          : modelMessage;
      }

      setChatMessages(prev => [...prev, { type: 'bot', text: reply }]);
    } catch (err) {
      setChatMessages(prev => [...prev, {
        type: 'bot',
        text: 'Не удалось применить изменения: ' + (err.message || 'попробуйте ещё раз')
      }]);
    } finally {
      setAiProcessing(false);
    }
  };

  const handleSendMessage = async () => {
    const userMsg = chatInput.trim();
    if (!userMsg || aiProcessing) return;

    setChatMessages(prev => [...prev, { type: 'user', text: userMsg }]);
    setChatInput('');
    if (isEditing && step === 2) {
      await handleEditWithAI(userMsg);
    } else {
      await parseVacancyFromText(userMsg);
    }
  };

  const handleFileProcess = async (text) => {
    setChatMessages(prev => [...prev, { type: 'bot', text: '📁 Файл получен, обрабатываю...' }]);
    await parseVacancyFromText(text, { createVacancy: true });
  };

  const readFile = async file => {
    const invalidFile = documentFileError(file);
    setFileError(invalidFile);
    if (invalidFile) return;
    try {
      const text = /\.txt$/i.test(file.name)
        ? await file.text()
        : (await documentsApi.previewDocument(file)).content_text;
      if (!text?.trim()) {
        setFileError('В файле нет текста. Выберите другой файл или заполните карточку вручную.');
        return;
      }
      await handleFileProcess(text);
    } catch (error) {
      setFileError(documentRequestError(error, 'Не удалось прочитать файл вакансии.'));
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
    
    if (e.dataTransfer.files?.[0]) await readFile(e.dataTransfer.files[0]);
  };

  const nextStep = () => {
    setErrors({});
    setSaveError('');
    setStep(2);
  };

  const prevStep = () => setStep(prev => Math.max(prev - 1, 1));

  const editField = (field, value) => {
    setVacancy(current => ({ ...current, [field]: value }));
    setErrors(current => field.startsWith('salary_')
      ? { ...current, salary_from: '', salary_to: '' }
      : { ...current, [field]: '' });
    setSaveError('');
  };

  const handleSave = async event => {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const title = vacancy.title.trim();
    const department = vacancy.department.trim();
    const from = vacancy.salary_from;
    const to = vacancy.salary_to;
    const salaryError = field => form.elements[field].validity.badInput
      || (vacancy[field] !== '' && (!/^\d+$/.test(String(vacancy[field])) || Number(vacancy[field]) > maxSalary))
      ? 'Введите целую сумму от 0 до 2 147 483 647 ₽ или оставьте поле пустым.'
      : '';
    const nextErrors = {
      title: title.length < 3 || title.length > 255 ? 'Введите название вакансии длиной от 3 до 255 символов.' : '',
      department: department.length < 2 || department.length > 100 ? 'Введите название отдела длиной от 2 до 100 символов.' : '',
      salary_from: salaryError('salary_from'),
      salary_to: salaryError('salary_to'),
    };
    if (!nextErrors.salary_from && !nextErrors.salary_to && from !== '' && to !== '' && Number(from) > Number(to)) {
      nextErrors.salary_to = 'Верхняя граница зарплаты должна быть не меньше нижней.';
    }
    setErrors(nextErrors);
    setSaveError('');
    const firstInvalid = Object.keys(nextErrors).find(field => nextErrors[field]);
    if (firstInvalid) {
      form.elements[firstInvalid].focus();
      return;
    }

    setSaving(true);
    try {
      await onSave({ ...vacancy, title, department });
      setStep(3);
    } catch (err) {
      setSaveError(documentRequestError(err, 'Проверьте данные и повторите сохранение.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={pageMode ? 'vacancy-editor-page' : 'modal-overlay'}
      onClick={pageMode ? undefined : onClose}
      style={pageMode ? {
        width: '100%',
        minHeight: '100vh',
        boxSizing: 'border-box',
        padding: '24px clamp(16px, 3vw, 40px)',
        background: '#f8fafc',
        color: '#0f172a'
      } : undefined}
    >
      <div
        className={pageMode ? 'vacancy-editor-workspace' : 'modal-content'}
        onClick={pageMode ? undefined : e => e.stopPropagation()}
        style={{
          width: pageMode ? '100%' : (isEditing ? 'min(1240px, calc(100vw - 32px))' : 'min(1100px, calc(100vw - 32px))'),
          maxWidth: pageMode ? '1600px' : 'none',
          margin: pageMode ? '0 auto' : undefined,
          maxHeight: pageMode ? 'none' : 'calc(100vh - 32px)',
          minWidth: pageMode ? 0 : 'min(720px, calc(100vw - 32px))',
          minHeight: pageMode ? 'calc(100vh - 48px)' : 'min(600px, calc(100vh - 32px))',
          height: 'auto',
          borderRadius: pageMode ? '16px' : undefined,
          border: pageMode ? '1px solid #e2e8f0' : undefined,
          boxShadow: pageMode ? '0 8px 32px rgba(15, 23, 42, 0.06)' : undefined,
          background: pageMode ? '#ffffff' : undefined,
          overflow: pageMode ? 'visible' : 'auto',
          resize: pageMode ? 'none' : 'both'
        }}
      >
        <div className="modal-header" style={pageMode ? { padding: '20px 24px', borderBottom: '1px solid #e2e8f0', gap: '16px', flexWrap: 'wrap' } : undefined}>
          <div>
            <h2>{isEditing ? 'Редактирование вакансии' : 'Создание вакансии'}</h2>
            {isEditing && <p style={{ margin: '5px 0 0', color: '#64748b', fontSize: '14px' }}>Изменения попадут в вакансию только после сохранения</p>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {pageMode && (
              <button className="secondary-button" onClick={onClose} style={{ whiteSpace: 'nowrap' }}>
                <ArrowLeft size={18} /> Вернуться к вакансии
              </button>
            )}
            {!pageMode && <button className="icon-button" onClick={onClose} title="Закрыть редактор"><X size={20} /></button>}
          </div>
        </div>

        {/* Progress Steps */}
        {!isEditing && <div style={{ padding: '20px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            {['Ввод данных', 'Проверка', 'Готово'].map((label, idx) => (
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
        </div>}

        {/* Step 1: Input */}
        {step === 1 && (
          <div style={{ padding: '24px' }}>
            <div className="vacancy-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>
              {/* Chat Interface */}
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', display: 'flex', flexDirection: 'column', height: '52vh', minHeight: '360px', maxHeight: '65vh', fontSize: '16px' }}>
                <div style={{ padding: '12px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', fontWeight: '500' }}>
                  <MessageSquare size={16} style={{ display: 'inline', marginRight: '8px' }} />Чат-помощник
                </div>
                <div style={{ flex: 1, padding: '16px', overflowY: 'auto', minHeight: 0, fontSize: '16px', lineHeight: 1.6 }}>
                  {chatMessages.map((msg, i) => (
                    <div key={i} style={{
                      marginBottom: '12px', padding: '12px 15px', borderRadius: '12px', fontSize: '16px', lineHeight: 1.6, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
                      background: msg.type === 'bot' ? '#f1f5f9' : '#dbeafe',
                      alignSelf: msg.type === 'user' ? 'flex-end' : 'flex-start',
                      maxWidth: '90%'
                    }}>
                      {msg.text}
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>
                <div style={{ padding: '12px', borderTop: '1px solid #e2e8f0', display: 'flex', gap: '8px' }}>
                  <textarea
                    rows={1}
                    value={chatInput}
                    onChange={e => setChatInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), handleSendMessage())}
                    placeholder="Задайте вопрос или опишите вакансию..."
                    style={{ flex: 1, padding: '10px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '16px', minWidth: 0 }}
                  />
                  <button onClick={handleSendMessage} className="primary-button" disabled={aiProcessing}>
                    {aiProcessing ? '...' : '→'}
                  </button>
                </div>
              </div>

              {/* File Upload */}
              <div
                onDragEnter={handleDrag} onDragLeave={handleDrag} onDragOver={handleDrag} onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                style={{
                  border: `2px dashed ${dragActive ? '#0b73ff' : '#cbd5e1'}`,
                  borderRadius: '12px', padding: '32px', textAlign: 'center',
                  background: dragActive ? '#eff6ff' : '#f8fafc', cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center'
                }}
              >
                <input ref={fileInputRef} type="file" accept=".txt,.docx,.pdf" onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void readFile(file);
                }} style={{ display: 'none' }} />
                <Upload size={40} color="#0b73ff" style={{ marginBottom: '12px' }} />
                <p style={{ margin: '0 0 8px 0', fontWeight: '500' }}>Перетащите файл сюда</p>
                <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>или кликните для выбора. PDF, DOCX, TXT, до 10 МБ</p>
              </div>
            </div>
            <FormError title="Файл вакансии не загружен" message={fileError} />
          </div>
        )}

        {/* Step 2: Preview & Edit */}
        {step === 2 && (
          <div style={{ padding: isEditing ? '24px' : '24px' }}>
            <h3 style={{ marginBottom: '16px' }}>{isEditing ? 'Данные вакансии' : 'Проверьте данные вакансии'}</h3>
            {!isEditing && !vacancy.department && (
              <p style={{ color: '#64748b', marginTop: 0 }}>Укажите отдел перед сохранением вакансии.</p>
            )}
            <div className="vacancy-form-grid" style={{
              display: 'grid',
              gridTemplateColumns: isEditing ? 'minmax(0, 1.15fr) minmax(300px, 0.85fr)' : '1fr',
              gap: '24px',
              alignItems: 'stretch'
            }}>
            <form id="vacancy-form" noValidate onSubmit={handleSave} style={{ display: 'grid', gap: '16px', minWidth: 0 }}>
              <FormError message={Object.values(errors).some(Boolean) ? 'Исправьте отмеченные поля и повторите сохранение.' : ''} />
              <FormError title="Вакансия не сохранена" message={saveError} />
              <div>
                <label htmlFor="vacancy-title" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>Название *</label>
                <input
                  {...fieldErrorProps('vacancy-title', errors.title)} name="title" required
                  value={vacancy.title} onChange={e => editField('title', e.target.value)}
                  style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                />
                <FieldError id="vacancy-title" message={errors.title} />
              </div>
              <div>
                <label htmlFor="vacancy-department" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>Отдел *</label>
                <input
                  {...fieldErrorProps('vacancy-department', errors.department)} name="department" required
                  value={vacancy.department} onChange={e => editField('department', e.target.value)}
                  style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '15px' }}
                />
                <FieldError id="vacancy-department" message={errors.department} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label htmlFor="vacancy-salary-from" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>Зарплата от (руб.)</label>
                  <input
                    {...fieldErrorProps('vacancy-salary-from', errors.salary_from)} name="salary_from"
                    type="number" min={0} step={1} max={maxSalary}
                    value={vacancy.salary_from}
                    onChange={e => editField('salary_from', e.target.value)}
                    style={{ width: '100%', boxSizing: 'border-box', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '15px' }}
                  />
                  <FieldError id="vacancy-salary-from" message={errors.salary_from} />
                </div>
                <div>
                  <label htmlFor="vacancy-salary-to" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>Зарплата до (руб.)</label>
                  <input
                    {...fieldErrorProps('vacancy-salary-to', errors.salary_to)} name="salary_to"
                    type="number" min={0} step={1} max={maxSalary}
                    value={vacancy.salary_to}
                    onChange={e => editField('salary_to', e.target.value)}
                    style={{ width: '100%', boxSizing: 'border-box', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '15px' }}
                  />
                  <FieldError id="vacancy-salary-to" message={errors.salary_to} />
                </div>
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>Описание</label>
                <textarea
                  value={vacancy.description} onChange={e => setVacancy({ ...vacancy, description: e.target.value })}
                  rows={4} style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>Навыки (через запятую)</label>
                <textarea
                  value={vacancy.required_skills} onChange={e => setVacancy({ ...vacancy, required_skills: e.target.value })}
                  rows={3}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '15px', resize: 'vertical' }}
                />
              </div>
            </form>
            {isEditing && (
              <div style={{ border: '1px solid #cbd5e1', borderRadius: '12px', display: 'flex', flexDirection: 'column', height: pageMode ? 'calc(100vh - 300px)' : 'min(58vh, 620px)', minHeight: '380px', maxHeight: pageMode ? '900px' : 'none', minWidth: 0, overflow: 'hidden', position: pageMode ? 'sticky' : 'relative', top: pageMode ? '16px' : undefined }}>
                <div style={{ padding: '12px 14px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sparkles size={17} color="#0b73ff" /> ИИ-помощник по вакансии
                </div>
                <div style={{ flex: 1, padding: '14px', overflowY: 'auto', minHeight: 0, fontSize: '15px', lineHeight: 1.6 }}>
                  {chatMessages.map((msg, i) => (
                    <div key={i} style={{
                      marginBottom: '12px',
                      padding: '11px 13px',
                      borderRadius: '12px',
                      whiteSpace: 'pre-wrap',
                      overflowWrap: 'anywhere',
                      background: msg.type === 'bot' ? '#f1f5f9' : '#dbeafe',
                      maxWidth: '100%'
                    }}>
                      {msg.text}
                    </div>
                  ))}
                  {aiProcessing && <div style={{ color: '#64748b', marginBottom: '10px' }}>ИИ редактирует черновик…</div>}
                  <div ref={chatEndRef} />
                </div>
                <div style={{ padding: '12px', borderTop: '1px solid #e2e8f0', display: 'flex', gap: '8px' }}>
                  <textarea
                    value={chatInput}
                    onChange={e => setChatInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), handleSendMessage())}
                    placeholder="Например: улучши описание вакансии..."
                    rows={2}
                    style={{ flex: 1, minWidth: 0, resize: 'vertical', padding: '10px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '15px' }}
                  />
                  <button onClick={handleSendMessage} className="primary-button" disabled={aiProcessing || !chatInput.trim()} title="Отправить запрос">
                    {aiProcessing ? '…' : '→'}
                  </button>
                </div>
                <div style={{ padding: '0 12px 12px', fontSize: '12px', color: '#64748b' }}>
                  ИИ меняет черновик, а не опубликованную вакансию. Проверьте поля и нажмите «Сохранить изменения».
                </div>
              </div>
            )}
            </div>
          </div>
        )}

        {/* Step 3: Success */}
        {step === 3 && (
          <div style={{ padding: '60px 24px', textAlign: 'center' }}>
            <div style={{ width: '80px', height: '80px', background: '#d1fae5', borderRadius: '50%', display: 'grid', placeItems: 'center', margin: '0 auto 24px' }}>
              <Check size={40} color="#166534" />
            </div>
            <h2 style={{ marginBottom: '12px' }}>{isEditing ? 'Изменения сохранены!' : 'Вакансия создана!'}</h2>
            <p style={{ color: '#64748b', marginBottom: '24px' }}>Данные успешно сохранены в системе</p>
          </div>
        )}

        {/* Footer */}
        <div style={{ padding: '16px 24px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', background: '#ffffff', borderRadius: isEditing ? '0 0 16px 16px' : undefined }}>
          {step > 1 && step < 3 ? (
            <button onClick={prevStep} className="secondary-button"><ArrowLeft size={18} /> Назад</button>
          ) : <div />}
          
          {step === 1 && (
            <button onClick={nextStep} className="secondary-button">
              Заполнить вручную <ArrowRight size={18} />
            </button>
          )}
          
          {step === 2 && (
            <button type="submit" form="vacancy-form" className="primary-button" disabled={saving} style={{ background: saving ? '#94a3b8' : '#166534' }}>
              {saving ? 'Сохранение...' : <><Check size={18} /> {isEditing ? 'Сохранить изменения' : 'Сохранить вакансию'}</>}
            </button>
          )}
          
          {step === 3 && (
            <button onClick={onClose} className="primary-button" style={{ background: '#166534' }}>
              <Check size={18} /> Готово
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
