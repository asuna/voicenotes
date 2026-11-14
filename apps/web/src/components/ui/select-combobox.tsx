'use client';

import { useId, useState } from 'react';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from 'cmdk';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/cn';
import { Icon } from '@/components/Icon';

export interface SelectComboboxOption {
  value: string;
  label: string;
}

/**
 * shadcn/ui Combobox (Popover + cmdk Command, shipped by shadcn for exactly this
 * "choose one of a fixed list" job) as a drop-in replacement for native
 * <select> elements: https://ui.shadcn.com/docs/components/combobox
 *
 * `combobox.tsx` stays the async type-ahead picker (server-searched members);
 * this one owns static option lists and keeps the form contract of the <select>
 * it replaces — a hidden input carries the value into FormData, and both
 * controlled (`value`/`onChange`) and uncontrolled (`defaultValue`) usage work.
 */
export function SelectCombobox({
  id,
  name,
  value,
  defaultValue,
  onChange,
  options,
  ariaLabel,
  placeholder,
  emptyLabel = '—',
  disabled,
  className,
  testId,
  searchable,
}: {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: SelectComboboxOption[];
  ariaLabel: string;
  placeholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
  className?: string;
  testId?: string;
  /** Defaults to on for long lists; short pickers skip the filter field. */
  searchable?: boolean;
}) {
  const reactId = useId();
  const listId = `${id ?? reactId}-listbox`;
  const [internal, setInternal] = useState(defaultValue ?? options[0]?.value ?? '');
  const [open, setOpen] = useState(false);
  const current = value ?? internal;
  const selected = options.find((option) => option.value === current);
  const withSearch = searchable ?? options.length > 7;

  function pick(next: string) {
    if (value === undefined) setInternal(next);
    onChange?.(next);
    setOpen(false);
  }

  return (
    <>
      {name ? <input type="hidden" name={name} value={current} /> : null}
      <Popover open={open && !disabled} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            role="combobox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-label={ariaLabel}
            disabled={disabled}
            data-testid={testId}
            className={cn('ds-combobox', className)}
          >
            <span className={cn('ds-combobox-value', !selected && 'is-placeholder')}>
              {selected?.label ?? placeholder ?? emptyLabel}
            </span>
            <Icon name="caretDown" size={12} className="ds-combobox-caret" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="ds-combobox-popover">
          <Command label={ariaLabel} shouldFilter={withSearch}>
            {withSearch ? (
              <CommandInput placeholder={placeholder} className="ds-combobox-input" />
            ) : null}
            <CommandList id={listId} className="ds-combobox-list">
              <CommandEmpty>{emptyLabel}</CommandEmpty>
              <CommandGroup>
                {options.map((option) => (
                  <CommandItem
                    key={option.value}
                    // cmdk filters on this string; it carries the label so the
                    // input matches what the user sees.
                    value={`${option.label} ${option.value}`}
                    onSelect={() => pick(option.value)}
                    className="ds-combobox-item"
                    data-testid={testId ? `${testId}-option-${option.value}` : undefined}
                  >
                    <span className="ds-combobox-check">
                      {option.value === current ? <Icon name="check" size={12} /> : null}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </>
  );
}
