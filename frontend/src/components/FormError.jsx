import { useEffect, useRef } from 'react';
import './form-errors.css';

export function FormError({ message, title = 'Проверьте введённые данные', focus = false }) {
  const alertRef = useRef(null);
  useEffect(() => {
    if (message && focus) alertRef.current?.focus();
  }, [message, focus]);
  if (!message) return null;

  return (
    <div className="form-error" role="alert" ref={alertRef} tabIndex={focus ? -1 : undefined}>
      <strong>{title}</strong>
      <p>{message}</p>
    </div>
  );
}

export function FieldError({ id, message }) {
  return message ? <p className="field-error" id={`${id}-error`}>{message}</p> : null;
}

export function fieldErrorProps(id, message) {
  return {
    id,
    'aria-invalid': Boolean(message),
    'aria-describedby': message ? `${id}-error` : undefined,
  };
}
