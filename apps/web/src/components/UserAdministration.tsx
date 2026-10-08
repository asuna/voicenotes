'use client';

import { useState } from 'react';
import { apiFetch, useApiMutation } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

export interface AdminUserDto {
  id: string;
  email: string;
  displayName: string;
  locale: string;
  isSystemAdmin: boolean;
  disabledAt: string | null;
}

export function UserAdministration({
  dict,
  initialUsers,
  initialRegistrationEnabled,
}: {
  dict: Dictionary;
  initialUsers: AdminUserDto[];
  initialRegistrationEnabled: boolean;
}) {
  const [users, setUsers] = useState(initialUsers);
  const [registrationEnabled, setRegistrationEnabled] = useState(initialRegistrationEnabled);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const { mutate, pending } = useApiMutation();

  async function reloadUsers() {
    const response = await apiFetch('/api/ops/users');
    if (response.ok) {
      const payload = (await response.json()) as { users: AdminUserDto[] };
      setUsers(payload.users);
    }
  }

  async function submitUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setNotice('');
    setError('');
    const form = new FormData(event.currentTarget);
    const result = await mutate('/api/ops/users', {
      email: form.get('email'),
      displayName: form.get('displayName'),
      password: form.get('password'),
      locale: form.get('locale'),
    });
    if (result.ok) {
      formElement.reset();
      setNotice(dict.ops.userCreated);
      await reloadUsers();
    } else {
      setError(result.code === 'conflict' ? dict.ops.emailExists : dict.errors.fallback);
    }
  }

  async function toggleRegistration() {
    setNotice('');
    setError('');
    const next = !registrationEnabled;
    const result = await mutate('/api/ops/registration', { enabled: next }, 'PUT');
    if (result.ok) {
      setRegistrationEnabled(next);
      setNotice(next ? dict.ops.registrationIsEnabled : dict.ops.registrationIsDisabled);
    } else {
      setError(dict.errors.fallback);
    }
  }

  async function toggleUser(user: AdminUserDto) {
    setNotice('');
    setError('');
    const disabled = user.disabledAt === null;
    const result = await mutate(`/api/ops/users/${user.id}/disabled`, { disabled }, 'PUT');
    if (result.ok) {
      setUsers((current) => current.map((item) => item.id === user.id
        ? { ...item, disabledAt: disabled ? new Date().toISOString() : null }
        : item));
    } else {
      setError(result.code === 'conflict' ? dict.ops.cannotDisable : dict.errors.fallback);
    }
  }

  return (
    <section className="content-panel" aria-labelledby="users-heading">
      <h2 id="users-heading" className="section-title">{dict.ops.users}</h2>
      {notice ? <p role="status" className="field-hint">{notice}</p> : null}
      {error ? <p role="alert" className="error-banner">{error}</p> : null}
      <div className="field">
        <p>{dict.ops.registrationHint}</p>
        <button type="button" className="btn btn-secondary" onClick={toggleRegistration} disabled={pending}>
          {registrationEnabled ? dict.ops.disableRegistration : dict.ops.enableRegistration}
        </button>
        <span role="status">{registrationEnabled ? dict.ops.registrationIsEnabled : dict.ops.registrationIsDisabled}</span>
      </div>
      <form onSubmit={submitUser} className="provider-form">
        <div className="field">
          <label htmlFor="new-user-name">{dict.ops.displayName}</label>
          <input id="new-user-name" name="displayName" required maxLength={80} />
        </div>
        <div className="field">
          <label htmlFor="new-user-email">{dict.ops.email}</label>
          <input id="new-user-email" name="email" type="email" required maxLength={254} />
        </div>
        <div className="field">
          <label htmlFor="new-user-password">{dict.ops.password}</label>
          <input id="new-user-password" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
        </div>
        <div className="field">
          <label htmlFor="new-user-locale">{dict.ops.locale}</label>
          <select id="new-user-locale" name="locale" defaultValue="zh">
            <option value="zh">中文</option>
            <option value="en">English</option>
          </select>
        </div>
        <button type="submit" className="btn btn-primary" disabled={pending}>{dict.ops.createUser}</button>
      </form>
      <ul className="todo-list">
        {users.map((user) => (
          <li key={user.id}>
            <span>{user.displayName} · {user.email}{user.isSystemAdmin ? ` · ${dict.ops.systemAdmin}` : ''}{user.disabledAt ? ` · ${dict.ops.disabled}` : ''}</span>
            {user.isSystemAdmin ? null : (
              <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => toggleUser(user)}>
                {user.disabledAt ? dict.ops.enableUser : dict.ops.disableUser}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
