'use client';

import Link from 'next/link';
import { useState } from 'react';
import { SessionTitleEditor } from '@/components/SessionTitleEditor';
import { SessionTags } from '@/components/SessionTags';
import { MoveSessionButton } from '@/components/MoveSessionButton';
import { DeleteSessionButton } from '@/components/DeleteSessionButton';
import { SessionMobileMenu } from '@/components/SessionMobileMenu';
import { Icon } from '@/components/Icon';
import type { Dictionary } from '@/lib/i18n';

/**
 * Session detail header. Client component so the mobile ⋯ menu can trigger
 * inline title editing; below lg the desktop action buttons hide and all
 * actions live in the multi-level menu (edit title / tags › / move › /
 * delete).
 */
export function SessionDetailHeader({
  dict,
  sessionId,
  initialTitle,
  status,
  statusLabel,
  durationLabel,
  dateLabel,
  allTags,
  sessionTagIds,
  backHref,
}: {
  dict: Dictionary;
  sessionId: string;
  initialTitle: string;
  status: string;
  statusLabel: string;
  durationLabel: string;
  dateLabel: string;
  allTags: Array<{ id: string; name: string }>;
  sessionTagIds: string[];
  backHref: string;
}) {
  const [titleEditKey, setTitleEditKey] = useState(0);

  return (
    <header className="flex-none flex flex-col px-4 sm:px-6 py-3 max-sm:py-2 border-b border-border bg-surface">
      <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
        <Link
          href={backHref}
          className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon lg:hidden flex-none"
          aria-label={dict.sessions.title}
          title={dict.sessions.title}
        >
          <Icon name="back" size={15} />
        </Link>
        <div className="min-w-0 flex items-center gap-2 flex-1">
          <SessionTitleEditor
            dict={dict}
            sessionId={sessionId}
            initialTitle={initialTitle}
            status={status}
            statusLabel={statusLabel}
            editRequest={titleEditKey}
          />
        </div>
        <span className="session-desktop-actions ml-auto flex items-center gap-2 flex-wrap">
          <MoveSessionButton dict={dict} sessionId={sessionId} />
          <DeleteSessionButton dict={dict} sessionId={sessionId} />
        </span>
        <span className="lg:hidden flex-none">
          <SessionMobileMenu
            dict={dict}
            sessionId={sessionId}
            sessionTitle={initialTitle}
            allTags={allTags}
            sessionTagIds={sessionTagIds}
            onEditTitle={() => setTitleEditKey((key) => key + 1)}
          />
        </span>
      </div>
      <div className="session-actions flex items-center gap-2 flex-wrap mt-1.5">
        <span className="text-xs flex items-center gap-1 text-fg-muted flex-none">
          <Icon name="clock" size={13} />
          <span className="mono">{durationLabel}</span>
          <span aria-hidden="true">·</span>
          {dateLabel}
        </span>
        <SessionTags
          dict={dict}
          sessionId={sessionId}
          allTags={allTags}
          currentTagIds={sessionTagIds}
        />
      </div>
    </header>
  );
}
