'use client';

import { useRef, useState } from 'react';
import type { UiLocale } from '@voicenotes/domain';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from './Icon';
import { PasswordField } from './PasswordField';
import { SelectCombobox } from '@/components/ui/select-combobox';

export interface AdminUserDto {
  id: string;
  email: string;
  displayName: string;
  locale: string;
  isSystemAdmin: boolean;
  disabledAt: string | null;
  mfaEnabled: boolean;
}

type Feedback = { scope: string; text: string; error: boolean };

export function UserAdministration({
  dict,
  locale,
  initialUsers,
  initialRegistrationEnabled,
  currentUserId,
}: {
  dict: Dictionary;
  locale: UiLocale;
  initialUsers: AdminUserDto[];
  initialRegistrationEnabled: boolean;
  currentUserId: string;
}) {
  const [users, setUsers] = useState(initialUsers);
  const [registrationEnabled, setRegistrationEnabled] = useState(initialRegistrationEnabled);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const busy = useRef(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [disableTarget, setDisableTarget] = useState<AdminUserDto | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [resetTarget, setResetTarget] = useState<AdminUserDto | null>(null);
  const [resetPassword, setResetPassword] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const resetDialog = useRef<HTMLDialogElement>(null);
  const [mfaTarget, setMfaTarget] = useState<AdminUserDto | null>(null);
  const mfaDialog = useRef<HTMLDialogElement>(null);
  const query = search.trim().toLocaleLowerCase();
  const visibleUsers = users.filter((user) =>
    `${user.displayName} ${user.email}`.toLocaleLowerCase().includes(query)
    && (status === 'all' || (status === 'disabled' ? user.disabledAt !== null : user.disabledAt === null)));

  async function perform(scope: string, path: string, body: unknown, method: 'POST' | 'PUT',
    onSuccess: (response: Response) => Promise<void> | void) {
    if (busy.current) return;
    busy.current = true;
    setPending(scope);
    setFeedback(null);
    try {
      const response = await apiFetch(path, {
        method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        const code = payload?.error?.code;
        const text = code === 'conflict'
          ? (scope === 'create' ? dict.ops.emailExists : dict.ops.cannotDisable)
          : (code && (dict.errors as Record<string, string>)[code]) || dict.errors.fallback;
        setFeedback({ scope, text, error: true });
        return;
      }
      await onSuccess(response);
    } catch {
      setFeedback({ scope, text: dict.errors.network, error: true });
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  function message(scope: string) {
    const current = feedback?.scope === scope ? feedback : null;
    return <div aria-live="polite" aria-atomic="true">
      {current ? <p role={current.error ? 'alert' : 'status'} className={current.error ? 'error-banner' : 'success-banner'}>{current.text}</p> : null}
    </div>;
  }

  async function submitUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    await perform('create', '/api/ops/users', {
      email: form.get('email'), displayName: form.get('displayName'),
      password: form.get('password'), locale: form.get('locale'),
    }, 'POST', async (response) => {
      const { user } = await response.json() as { user: AdminUserDto };
      setUsers((current) => [...current, user]);
      setSearch('');
      setStatus('all');
      element.reset();
      setFeedback({ scope: 'create', text: dict.ops.userCreated, error: false });
    });
  }

  async function toggleRegistration() {
    const next = !registrationEnabled;
    await perform('registration', '/api/ops/registration', { enabled: next }, 'PUT', () => {
      setRegistrationEnabled(next);
      setFeedback({ scope: 'registration', text: next ? dict.ops.registrationIsEnabled : dict.ops.registrationIsDisabled, error: false });
    });
  }

  async function toggleUser(user: AdminUserDto) {
    const disabled = user.disabledAt === null;
    await perform(user.id, `/api/ops/users/${user.id}/disabled`, { disabled }, 'PUT', () => {
      setUsers((current) => current.map((item) => item.id === user.id
        ? { ...item, disabledAt: disabled ? new Date().toISOString() : null } : item));
      dialog.current?.close();
      setFeedback({ scope: 'users', text: `${user.displayName}: ${disabled ? dict.ops.userDisabled : dict.ops.userEnabled}`, error: false });
    });
  }

  function openReset(user: AdminUserDto): void {
    setFeedback(null);
    setResetError(null);
    setResetPassword(null);
    setCopied(false);
    setResetTarget(user);
    resetDialog.current?.showModal();
  }

  async function confirmReset(): Promise<void> {
    if (!resetTarget || resetBusy) return;
    setResetBusy(true);
    setResetError(null);
    try {
      const response = await apiFetch(`/api/ops/users/${resetTarget.id}/password-reset`, {
        method: 'POST',
      });
      if (!response.ok) {
        setResetError(dict.errors.fallback);
        return;
      }
      const body = (await response.json()) as { password: string };
      setResetPassword(body.password);
      setFeedback({
        scope: 'users',
        text: `${resetTarget.displayName}: ${dict.ops.resetDone}`,
        error: false,
      });
    } catch {
      setResetError(dict.errors.network);
    } finally {
      setResetBusy(false);
    }
  }

  function openMfaReset(user: AdminUserDto): void {
    setFeedback(null);
    setMfaTarget(user);
    mfaDialog.current?.showModal();
  }

  async function confirmMfaReset(user: AdminUserDto): Promise<void> {
    await perform(`mfa:${user.id}`, `/api/ops/users/${user.id}/mfa-reset`, {}, 'POST', () => {
      setUsers((current) => current.map((item) => item.id === user.id ? { ...item, mfaEnabled: false } : item));
      mfaDialog.current?.close();
      setFeedback({
        scope: 'users',
        text: `${user.displayName}: ${dict.ops.mfaResetDone}`,
        error: false,
      });
    });
  }
  async function copyResetPassword(): Promise<void> {
    if (!resetPassword) return;
    try {
      await navigator.clipboard.writeText(resetPassword);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="content-panel user-administration" aria-labelledby="users-heading">
      <div>
        <h2 id="users-heading" className="section-title">{dict.ops.users}</h2>
        <p className="page-description">{dict.ops.description}</p>
      </div>

      <section className="registration-policy" aria-labelledby="registration-heading">
        <div className="section-heading">
          <h3 id="registration-heading" className="section-title">{dict.ops.registrationTitle}</h3>
          <span className={`user-status ${registrationEnabled ? 'is-active' : ''}`}>
            {registrationEnabled ? dict.ops.registrationIsEnabled : dict.ops.registrationIsDisabled}
          </span>
        </div>
        <p className="page-description">{registrationEnabled ? dict.ops.registrationOpenHint : dict.ops.registrationClosedHint}</p>
        <div className="policy-actions">
          <button type="button" className="btn btn-secondary" onClick={toggleRegistration}
            disabled={pending !== null} aria-describedby="registration-policy-hint">
            {pending === 'registration' ? dict.ops.saving : registrationEnabled ? dict.ops.disableRegistration : dict.ops.enableRegistration}
          </button>
          <p className="field-hint" id="registration-policy-hint">{dict.ops.registrationHint}</p>
        </div>
        {message('registration')}
      </section>

      <section className="user-create" aria-labelledby="create-user-heading">
        <h3 id="create-user-heading" className="section-title">{dict.ops.createUser}</h3>
        <p className="page-description">{dict.ops.createHint}</p>
        <form onSubmit={submitUser} aria-busy={pending === 'create'}>
          <fieldset className="user-form-fields" disabled={pending !== null}>
            <legend className="sr-only">{dict.ops.createUser}</legend>
            <div className="field">
              <label htmlFor="new-user-name">{dict.ops.displayName}</label>
              <input id="new-user-name" name="displayName" required maxLength={80} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="new-user-email">{dict.ops.email}</label>
              <input id="new-user-email" name="email" type="email" required maxLength={254} autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </div>
            <PasswordField id="new-user-password" label={dict.ops.password} hint={dict.ops.passwordHint} dict={dict} />
            <div className="field">
              <label htmlFor="new-user-locale">{dict.ops.locale}</label>
              <SelectCombobox
                id="new-user-locale"
                name="locale"
                defaultValue={locale}
                ariaLabel={dict.ops.locale}
                testId="new-user-locale"
                searchable={false}
                options={[
                  { value: 'zh', label: '中文' },
                  { value: 'en', label: 'English' },
                ]}
              />
            </div>
          </fieldset>
          {message('create')}
          <button type="submit" className="btn btn-primary" disabled={pending !== null}>
            <Icon name="plus" size={18} />{pending === 'create' ? dict.ops.creating : dict.ops.createUser}
          </button>
        </form>
      </section>

      <section className="user-directory" aria-labelledby="user-list-heading">
        <div className="section-heading">
          <h3 id="user-list-heading" className="section-title">{dict.ops.userList}</h3>
          <span className="user-count" aria-live="polite">{visibleUsers.length} / {users.length}</span>
        </div>
        <div className="user-filters">
          <div className="field">
            <label htmlFor="user-search">{dict.ops.searchUsers}</label>
            <input id="user-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="user-status">{dict.ops.filterStatus}</label>
            <SelectCombobox
              id="user-status"
              value={status}
              onChange={setStatus}
              ariaLabel={dict.ops.filterStatus}
              testId="user-status"
              searchable={false}
              options={[
                { value: 'all', label: dict.ops.allUsers },
                { value: 'active', label: dict.ops.active },
                { value: 'disabled', label: dict.ops.disabled },
              ]}
            />
          </div>
        </div>
        {message('users')}
        {visibleUsers.length === 0 ? <div className="empty-state">
          <p>{dict.ops.noUsers}</p>
          <button className="btn btn-secondary" onClick={() => { setSearch(''); setStatus('all'); }}>{dict.ops.clearFilters}</button>
        </div> : <ul className="user-list">
          {visibleUsers.map((user) => <li key={user.id} className="user-row">
            <span className="user-avatar" aria-hidden="true">{user.displayName.slice(0, 1).toUpperCase()}</span>
            <div className="user-details">
              <strong>{user.displayName}</strong>
              <span className="user-email">{user.email}</span>
              {user.isSystemAdmin ? <span className="field-hint">{dict.ops.systemAdmin}</span> : null}
              {user.mfaEnabled ? <span className="field-hint">{dict.ops.mfaEnabled}</span> : null}
            </div>
            <span className={`user-status ${user.disabledAt ? '' : 'is-active'}`}>{user.disabledAt ? dict.ops.disabled : dict.ops.active}</span>
            <div className="user-row-actions">
              {user.mfaEnabled && user.id !== currentUserId ? (
                <button type="button" className="btn btn-secondary"
                  disabled={pending !== null}
                  aria-label={`${dict.ops.resetMfa} ${user.displayName}`}
                  onClick={() => openMfaReset(user)}>
                  {pending === `mfa:${user.id}` ? dict.ops.resettingMfa : dict.ops.resetMfa}
                </button>
              ) : null}
              {user.disabledAt === null && user.id !== currentUserId ? (
                <button type="button" className="btn btn-secondary"
                  disabled={pending !== null}
                  aria-label={`${dict.ops.resetPassword} ${user.displayName}`}
                  onClick={() => openReset(user)}>
                  {dict.ops.resetPassword}
                </button>
              ) : null}
              {!user.isSystemAdmin ? <button type="button" className={`btn ${user.disabledAt ? 'btn-secondary' : 'btn-danger-quiet'}`}
                disabled={pending !== null} aria-label={`${user.disabledAt ? dict.ops.enableUser : dict.ops.disableUser} ${user.displayName}`}
                onClick={() => {
                  if (user.disabledAt) void toggleUser(user);
                  else { setFeedback(null); setDisableTarget(user); dialog.current?.showModal(); }
                }}>
                {pending === user.id ? dict.ops.saving : user.disabledAt ? dict.ops.enableUser : dict.ops.disableUser}
              </button> : null}
            </div>
            {feedback?.scope === user.id && !disableTarget ? <div className="user-row-feedback">{message(user.id)}</div> : null}
          </li>)}
        </ul>}
      </section>

      <dialog ref={dialog} className="user-confirm-dialog" aria-labelledby="disable-user-title" aria-describedby="disable-user-hint"
        onCancel={(event) => { if (busy.current) event.preventDefault(); }} onClose={() => setDisableTarget(null)}>
        <h2 id="disable-user-title" className="section-title">{dict.ops.disableTitle}</h2>
        <p className="confirm-identity"><strong>{disableTarget?.displayName}</strong><br />{disableTarget?.email}</p>
        <p id="disable-user-hint" className="page-description">{dict.ops.disableHint}</p>
        {disableTarget ? message(disableTarget.id) : null}
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" autoFocus disabled={pending !== null} onClick={() => dialog.current?.close()}>{dict.ops.cancel}</button>
          <button type="button" className="btn btn-danger" disabled={pending !== null} onClick={() => { if (disableTarget) void toggleUser(disableTarget); }}>
            {pending !== null ? dict.ops.saving : dict.ops.disableUser}
          </button>
        </div>
      </dialog>

      <dialog ref={resetDialog} className="user-confirm-dialog" aria-labelledby="reset-user-title" aria-describedby="reset-user-hint"
        onCancel={(event) => { if (resetBusy) event.preventDefault(); }}
        onClose={() => { setResetTarget(null); setResetPassword(null); setResetError(null); setCopied(false); }}>
        <h2 id="reset-user-title" className="section-title">{resetPassword ? dict.ops.resetDone : dict.ops.resetTitle}</h2>
        <p className="confirm-identity"><strong>{resetTarget?.displayName}</strong><br />{resetTarget?.email}</p>
        {resetPassword ? (
          <>
            <p id="reset-user-hint" className="page-description">{dict.ops.resetSessions}</p>
            <div className="field">
              <label htmlFor="reset-user-password">{dict.ops.resetPasswordLabel}</label>
              <div className="reset-password-row">
                <input id="reset-user-password" type="text" readOnly value={resetPassword} className="mono"
                  data-testid="reset-password-value" onFocus={(event) => event.currentTarget.select()} />
                <button type="button" className="btn btn-secondary" onClick={() => void copyResetPassword()}
                  data-testid="reset-password-copy">
                  {copied ? dict.ops.resetCopied : dict.ops.resetCopy}
                </button>
              </div>
              <p className="field-hint">{dict.ops.resetOnce}</p>
            </div>
          </>
        ) : (
          <p id="reset-user-hint" className="page-description">{dict.ops.resetHint}</p>
        )}
        {resetError ? <p className="error-banner" role="alert">{resetError}</p> : null}
        <div className="form-actions">
          {resetPassword ? (
            <button type="button" className="btn btn-primary" autoFocus onClick={() => resetDialog.current?.close()}>
              {dict.ops.resetClose}
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-secondary" autoFocus disabled={resetBusy}
                onClick={() => resetDialog.current?.close()}>{dict.ops.cancel}</button>
              <button type="button" className="btn btn-primary" disabled={resetBusy}
                onClick={() => void confirmReset()}>
                {resetBusy ? dict.ops.resetting : dict.ops.resetConfirm}
              </button>
            </>
          )}
        </div>
      </dialog>

      <dialog ref={mfaDialog} className="user-confirm-dialog" aria-labelledby="reset-mfa-title" aria-describedby="reset-mfa-hint"
        onCancel={(event) => { if (busy.current) event.preventDefault(); }} onClose={() => setMfaTarget(null)}>
        <h2 id="reset-mfa-title" className="section-title">{dict.ops.resetMfaTitle}</h2>
        <p className="confirm-identity"><strong>{mfaTarget?.displayName}</strong><br />{mfaTarget?.email}</p>
        <p id="reset-mfa-hint" className="page-description">{dict.ops.resetMfaHint}</p>
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" autoFocus disabled={pending !== null}
            onClick={() => mfaDialog.current?.close()}>{dict.ops.cancel}</button>
          <button type="button" className="btn btn-danger" disabled={pending !== null}
            data-testid="mfa-reset-confirm"
            onClick={() => { if (mfaTarget) void confirmMfaReset(mfaTarget); }}>
            {pending !== null ? dict.ops.resettingMfa : dict.ops.resetMfaConfirm}
          </button>
        </div>
      </dialog>
    </section>
  );
}
