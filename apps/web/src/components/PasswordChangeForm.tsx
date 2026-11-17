'use client';

import { useState, type FormEvent } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { PasswordField } from '@/components/PasswordField';

interface Feedback {
  text: string;
  error: boolean;
}

/**
 * Self-service password change (Settings → Account). Verifies the current
 * password, keeps this session signed in, and ends the user's other sessions.
 */
export function PasswordChangeForm({ dict }: { dict: Dictionary }) {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const currentPassword = String(data.get('currentPassword') ?? '');
    const newPassword = String(data.get('newPassword') ?? '');
    const confirmPassword = String(data.get('confirmPassword') ?? '');

    if (newPassword !== confirmPassword) {
      setFeedback({ text: dict.settings.passwordMismatch, error: true });
      return;
    }
    if (newPassword.length < 10) {
      setFeedback({ text: dict.register.passwordHint, error: true });
      return;
    }

    setPending(true);
    setFeedback(null);
    try {
      const response = await apiFetch('/api/settings/password', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: { code?: string } }
          | null;
        const code = payload?.error?.code;
        setFeedback({
          text: code === 'invalid_credentials' ? dict.settings.currentPasswordWrong : dict.errors.fallback,
          error: true,
        });
        return;
      }
      form.reset();
      setFeedback({
        text: `${dict.settings.passwordChanged} ${dict.settings.passwordChangedHint}`,
        error: false,
      });
    } catch {
      setFeedback({ text: dict.errors.network, error: true });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="account-password" aria-labelledby="account-password-title">
      <h3 id="account-password-title" className="section-title">
        {dict.settings.changePasswordTitle}
      </h3>
      <p className="page-description">{dict.settings.changePasswordHint}</p>
      <form onSubmit={submit} aria-busy={pending}>
        <PasswordField
          id="current-password"
          name="currentPassword"
          label={dict.login.password}
          dict={dict}
          autoComplete="current-password"
        />
        <PasswordField
          id="new-password"
          name="newPassword"
          label={dict.register.password}
          hint={dict.register.passwordHint}
          dict={dict}
        />
        <PasswordField
          id="confirm-password"
          name="confirmPassword"
          label={dict.settings.confirmPassword}
          dict={dict}
        />
        {feedback ? (
          <p
            className={feedback.error ? 'error-banner' : 'success-banner'}
            role={feedback.error ? 'alert' : 'status'}
            data-testid="password-change-feedback"
          >
            {feedback.text}
          </p>
        ) : null}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={pending} data-testid="password-change-submit">
            <Icon name="settings" size={16} />
            {pending ? dict.settings.changingPassword : dict.settings.changePassword}
          </button>
        </div>
      </form>
    </section>
  );
}
