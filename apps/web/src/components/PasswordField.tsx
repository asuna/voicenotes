'use client';

import { useState } from 'react';
import type { Dictionary } from '@/lib/i18n';

export function PasswordField({ id, label, hint, dict, autoComplete = 'new-password' }: {
  id: string;
  label: string;
  hint?: string;
  dict: Dictionary;
  autoComplete?: 'new-password' | 'current-password';
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password-control">
        <input id={id} name="password" type={visible ? 'text' : 'password'} required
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
