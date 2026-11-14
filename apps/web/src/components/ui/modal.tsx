'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';

/**
 * Modal built on the native <dialog> element: showModal() gives focus
 * trapping, Escape handling, an inert page behind the panel and a real
 * ::backdrop without pulling in a UI dependency. Used for the quick
 * upload/recorder flows so the sessions workspace never has to navigate away.
 */
export function Modal({
  open,
  onDismiss,
  title,
  children,
  closeLabel,
  testId,
}: {
  open: boolean;
  onDismiss: () => void;
  title: string;
  children: ReactNode;
  closeLabel: string;
  testId?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="ds-modal"
      aria-labelledby={titleId}
      data-testid={testId}
      // Fired for Escape and dialog.close(); keep React state in step.
      onClose={onDismiss}
      onClick={(event) => {
        // A click on the ::backdrop targets the dialog element itself.
        if (event.target === dialogRef.current) onDismiss();
      }}
    >
      <div className="ds-modal-panel">
        <header className="ds-modal-head">
          <h2 id={titleId} className="ds-modal-title">
            {title}
          </h2>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
            onClick={onDismiss}
            aria-label={closeLabel}
            data-testid={testId ? `${testId}-close` : undefined}
          >
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="ds-modal-body">{children}</div>
      </div>
    </dialog>
  );
}
