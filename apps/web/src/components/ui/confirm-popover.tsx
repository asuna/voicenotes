'use client';

import { useState, type ReactElement } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/**
 * shadcn Popover used as a destructive confirmation: the trigger asks, the
 * popover spells out the consequence and offers cancel/confirm.
 *
 * Replaces `window.confirm`, which cannot be styled, blocks the page and reads
 * badly inside the mobile menus.
 */
export function ConfirmPopover({
  trigger,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  testId,
}: {
  trigger: ReactElement;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void | Promise<void>;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    try {
      await onConfirm();
    } finally {
      setPending(false);
      setOpen(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        className="ds-confirm-popover"
        data-testid={testId ? `${testId}-confirm` : undefined}
      >
        <p className="ds-confirm-title">{title}</p>
        {description ? <p className="ds-confirm-body">{description}</p> : null}
        <div className="ds-confirm-actions">
          <button
            type="button"
            className="btn"
            onClick={() => setOpen(false)}
            disabled={pending}
            data-testid={testId ? `${testId}-cancel` : undefined}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="btn ds-btn-danger"
            onClick={() => void confirm()}
            disabled={pending}
            data-testid={testId ? `${testId}-confirm-action` : undefined}
          >
            {confirmLabel}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
