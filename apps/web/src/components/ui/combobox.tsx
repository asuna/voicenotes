'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

export type ComboboxBadgeTone = 'muted' | 'accent' | 'warn' | 'danger';

export interface ComboboxBadge {
  text: string;
  tone: ComboboxBadgeTone;
}

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  /** Status tags rendered between label and description (e.g. 已是成员/已禁用). */
  badges?: ComboboxBadge[];
  /** Dim the row (e.g. already-member or disabled accounts). */
  muted?: boolean;
}

/**
 * Single-select combobox in the shadcn pattern (the repo hand-copies shadcn
 * components without radix/cmdk): a text input with a popover listbox below,
 * keyboard driven (↑/↓ move, Enter selects, Escape closes, click-outside
 * closes). Filtering is delegated to the parent via onInputValueChange so the
 * option list can come from a server search; `loading` and `emptyText` cover
 * the pending and no-match states.
 */
export function Combobox({
  options,
  value,
  onValueChange,
  inputValue,
  onInputValueChange,
  loading = false,
  placeholder,
  emptyText,
  loadingText,
  ariaLabel,
  className,
  inputTestId,
  listboxTestId,
}: {
  options: ComboboxOption[];
  value: ComboboxOption | null;
  onValueChange: (option: ComboboxOption | null) => void;
  inputValue: string;
  onInputValueChange: (next: string) => void;
  loading?: boolean;
  placeholder: string;
  emptyText: string;
  loadingText: string;
  ariaLabel: string;
  className?: string;
  inputTestId?: string;
  listboxTestId?: string;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    }
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  // Reset the cursor when the option set changes; land on the first row when
  // opening with results.
  useEffect(() => {
    setActiveIndex(options.length > 0 ? 0 : -1);
  }, [options]);

  function select(option: ComboboxOption) {
    onValueChange(option);
    onInputValueChange('');
    setOpen(false);
    inputRef.current?.blur();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (options.length === 0) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((prev) => (prev + delta + options.length) % options.length);
    } else if (event.key === 'Enter') {
      if (open && activeIndex >= 0 && activeIndex < options.length) {
        event.preventDefault();
        select(options[activeIndex]!);
      }
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  }

  const listboxId = `${uid}-listbox`;

  return (
    <div ref={rootRef} className={cn('relative min-w-0 flex-1', className)}>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={
          open && activeIndex >= 0 ? `${listboxId}-option-${options[activeIndex]?.value}` : undefined
        }
        aria-autocomplete="list"
        aria-label={ariaLabel}
        autoComplete="off"
        className="ds-input text-sm w-full"
        placeholder={placeholder}
        value={inputValue}
        onChange={(event) => {
          onInputValueChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        data-testid={inputTestId}
      />
      {open ? (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="ds-card absolute left-0 right-0 top-[calc(100%+4px)] z-40 max-h-64 overflow-y-auto p-1"
          data-testid={listboxTestId}
          id={listboxId}
        >
          {loading ? (
            <div className="px-2 py-1.5 text-xs text-fg-muted" data-testid={`${listboxTestId}-loading`}>
              {loadingText}
            </div>
          ) : options.length === 0 ? (
            <div className="px-2 py-1.5 text-xs text-fg-muted" data-testid={`${listboxTestId}-empty`}>
              {emptyText}
            </div>
          ) : (
            options.map((option, index) => {
              const active = index === activeIndex;
              const selected = value?.value === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  id={`${listboxId}-option-${option.value}`}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left',
                    active && 'bg-[var(--surface-muted)]',
                  )}
                  style={{ color: 'inherit' }}
                  // mousedown selects before the input's blur can close the list.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    select(option);
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                  data-testid={`${listboxTestId}-option-${option.value}`}
                >
                  <span className={cn('min-w-0 flex-1 truncate text-sm font-medium', option.muted && 'opacity-60')}>
                    {option.label}
                  </span>
                  {(option.badges ?? []).map((badge) => (
                    <span
                      key={badge.text}
                      className={`ds-badge ds-badge-${badge.tone} flex-none`}
                      data-testid={`${listboxTestId}-badge-${option.value}`}
                    >
                      {badge.text}
                    </span>
                  ))}
                  {option.description ? (
                    <span className="truncate text-xs text-fg-muted">{option.description}</span>
                  ) : null}
                  {selected ? <span aria-hidden="true" className="text-xs">✓</span> : null}
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
