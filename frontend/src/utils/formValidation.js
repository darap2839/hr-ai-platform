export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_SIZE_ERROR = 'Размер файла превышает 10 МБ. Выберите файл меньшего размера.';

export const normalizeName = value => value.trim().replace(/\s+/gu, ' ');

export function fullNameError(value) {
  const words = normalizeName(value).split(' ');
  if (value.trim().length > 255) return 'ФИО должно содержать не более 255 символов.';
  if (words.length < 2 || !words.every(word => /^\p{L}[\p{L}\p{M}]*(?:[-'’]\p{L}[\p{L}\p{M}]*)*$/u.test(word))) {
    return 'Укажите фамилию и имя полностью. Отчество добавьте, если оно есть.';
  }
  return '';
}

export function emailError(value, required = false) {
  const email = value.trim();
  if (!email) return required ? 'Укажите электронную почту.' : '';
  const [local, domain, extra] = email.split('@');
  if (email.length > 255 || !local || !domain || extra !== undefined
    || !/^[^\s<>()\[\]\\,;:"]+$/u.test(local) || /(^\.|\.\.|\.$)/u.test(local)
    || !/^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u.test(domain)) {
    return 'Проверьте адрес электронной почты, например name@example.com.';
  }
  return '';
}

export function phoneError(value) {
  const phone = value.trim();
  if (phone && (phone.length > 50 || !/^\+?[0-9 ().-]+$/.test(phone) || !/^\d{10,15}$/.test(phone.replace(/\D/g, '')))) {
    return 'Введите телефон из 10–15 цифр, например +7 (900) 123-45-67.';
  }
  return '';
}

export function documentFileError(file) {
  if (!/\.(pdf|docx|txt)$/i.test(file.name)) return 'Неподдерживаемый формат. Выберите PDF, DOCX или TXT.';
  if (file.size === 0) return 'Файл пуст. Выберите документ с текстом.';
  if (file.size > MAX_DOCUMENT_BYTES) return DOCUMENT_SIZE_ERROR;
  if (file.name.length > 200) return 'Имя файла слишком длинное. Укажите не более 200 символов.';
  return '';
}

export function documentFieldsError({ title, department, role }) {
  if (!title.trim() || title.trim().length > 200) return 'Укажите название документа длиной от 1 до 200 символов.';
  if (department?.length > 100) return 'В поле «Отдел» допускается не более 100 символов.';
  if (role?.length > 100) return 'В поле «Должность» допускается не более 100 символов.';
  return '';
}

export function documentRequestError(error, fallback) {
  if (error.status === 413) return DOCUMENT_SIZE_ERROR;
  if (typeof error.detail === 'string' && error.status < 500) return error.detail;
  return error.status ? fallback : error.message || fallback;
}
