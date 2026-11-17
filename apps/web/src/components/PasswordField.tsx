'use client';

import { useState } from 'react';
import type { Dictionary } from '@/lib/i18n';

export function PasswordField({
  id,
  name = 'password',
  label,
  hint,
  dict,
  autoComplete = 'new-password',
  required = true,
}: {
  id: string;
  /** FormData key; distinct fields in one form must not collide. */
  name?: string;
  label: string;
  hint?: string;
  dict: Dictionary;
  autoComplete?: 'new-password' | 'current-password';
  required?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password-control">
        <input id={id} name={name} type={visible ? 'text' : 'password'} required={required}
          minLength={autoComplete === 'new-password' ? 10 : undefined} maxLength={200}
          autoComplete={autoComplete} aria-describedby={hint ? `${id}-hint` : undefined} />
        <button type="button" className="password-toggle" aria-controls={id}
          onClick={() => setVisible((current) => !current)}>
          {visible ? dict.register.hidePassword : dict.register.showPassword}
        </button>
      </div>
      {hint ? <p className="field-hint" id={`${id}-hint`}>{hint}</p> : null}
    </div>
  );
}
