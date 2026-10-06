'use client';

import { useMemo, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

export interface TodoItem {
  id: string;
  voiceSessionId: string;
  text: string;
  dueDate: string;
  completed: boolean;
  assigneeName: string | null;
  sessionTitle: string;
}

type Filter = 'all' | 'open' | 'done';

/**
 * Cross-note action item view: complete/reopen inline (CAS version), filter by
 * completion status and due date, link back to the source voice session.
 */
export function TodosView({ dict, initial }: { dict: Dictionary; initial: TodoItem[] }) {
  const [items, setItems] = useState(initial);
  const [filter, setFilter] = useState<Filter>('all');
  const [dueBefore, setDueBefore] = useState('');
  const [newText, setNewText] = useState('');
  const [newDue, setNewDue] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const visible = useMemo(() => {
    return items.filter((item) => {
      if (filter === 'open' && item.completed) return false;
      if (filter === 'done' && !item.completed) return false;
      if (dueBefore && item.dueDate && item.dueDate > dueBefore) return false;
      return true;
    });
  }, [items, filter, dueBefore]);

  async function patch(item: TodoItem, changes: Record<string, unknown>) {
    setError(null);
    const response = await apiFetch(`/api/action-items/${item.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...changes, expectedVersion: (item as unknown as { version?: number }).version ?? 1 }),
    });
    if (response?.ok) {
      const body = (await response.json()) as { item: { version: number; completed: boolean } };
      setItems((current) =>
        current.map((candidate) =>
          candidate.id === item.id
            ? { ...candidate, ...(changes as object), completed: body.item.completed }
            : candidate,
        ),
      );
    } else if (response?.status === 409) {
      setError(dict.note.conflict);
    }
  }

  async function remove(item: TodoItem) {
    const response = await apiFetch(`/api/action-items/${item.id}`, { method: 'DELETE' });
    if (response?.ok) {
      setItems((current) => current.filter((candidate) => candidate.id !== item.id));
    }
  }

  async function addItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sessionId || !newText.trim()) return;
    setError(null);
    const response = await apiFetch(`/api/sessions/${sessionId}/action-items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: newText,
        ...(newDue ? { dueDate: newDue } : {}),
      }),
    });
    if (response?.ok) {
      const body = (await response.json()) as { item: { id: string; text: string; dueDate: string } };
      setItems((current) => [
        ...current,
        {
          id: body.item.id,
          voiceSessionId: sessionId,
          text: body.item.text,
          dueDate: body.item.dueDate,
          completed: false,
          assigneeName: null,
          sessionTitle: sessionId,
        },
      ]);
      setNewText('');
      setNewDue('');
    } else {
      setError(dict.errors.fallback);
    }
  }

  return (
    <>
      <h1 className="page-title">{dict.todos.title}</h1>

      <form
        onSubmit={addItem}
        className="todo-add"
        style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}
      >
        <input
          type="text"
          value={sessionId}
          onChange={(event) => setSessionId(event.target.value)}
          placeholder="voice session id"
          aria-label="voice session id"
          style={{ maxWidth: '20rem' }}
        />
        <input
          type="text"
          value={newText}
          onChange={(event) => setNewText(event.target.value)}
          placeholder={dict.todos.addPlaceholder}
          aria-label={dict.todos.add}
          required
        />
        <input
          type="date"
          value={newDue}
          onChange={(event) => setNewDue(event.target.value)}
          aria-label={dict.todos.dueDate}
        />
        <button type="submit" className="btn btn-primary">
          {dict.todos.add}
        </button>
      </form>

      <div
        className="todo-filters"
        style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}
      >
        <div className="segmented" role="group" aria-label={dict.todos.title}>
          {(
            [
              ['all', dict.todos.filterAll],
              ['open', dict.todos.filterOpen],
              ['done', dict.todos.filterDone],
            ] as Array<[Filter, string]>
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="field-hint" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
          {dict.todos.dueBefore}
          <input
            type="date"
            value={dueBefore}
            onChange={(event) => setDueBefore(event.target.value)}
            aria-label={dict.todos.dueBefore}
          />
        </label>
      </div>

      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}

      {visible.length === 0 ? (
        <p className="empty-state">{dict.todos.empty}</p>
      ) : (
        <ul className="todo-list" data-testid="todo-list">
          {visible.map((item) => (
            <li key={item.id} className={item.completed ? 'todo done' : 'todo'}>
              <input
                type="checkbox"
                checked={item.completed}
                onChange={() => void patch(item, { completed: !item.completed })}
                aria-label={item.completed ? dict.todos.reopen : dict.todos.complete}
              />
              <span className={item.completed ? 'todo-text done' : 'todo-text'}>{item.text}</span>
              {item.dueDate ? (
                <span className="session-meta">
                  {dict.todos.due}: {item.dueDate}
                </span>
              ) : null}
              {item.assigneeName ? (
                <span className="session-meta">@{item.assigneeName}</span>
              ) : null}
              <a href={`/sessions/${item.voiceSessionId}`} className="session-meta">
                {dict.todos.open}
              </a>
              <button type="button" className="btn" onClick={() => void remove(item)}>
                {dict.todos.delete}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
