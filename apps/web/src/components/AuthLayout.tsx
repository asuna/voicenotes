import type { ReactNode } from 'react';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { BrandMark } from '@/components/BrandMark';

/** Shared presentation only; initialization and login keep their own forms. */
export function AuthLayout({ dict, children }: { dict: Dictionary; children: ReactNode }) {
  return (
    <main id="main-content" className="auth-layout" tabIndex={-1}>
      <aside className="auth-intro">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><BrandMark /></span>
          <span>{dict.appName}</span>
        </div>
        <div>
          <div className="auth-visual" aria-hidden="true"><Icon name="microphone" size={42} /></div>
          <p className="auth-tagline">{dict.tagline}</p>
          <div className="auth-features">
            <span><Icon name="recording" size={18} />{dict.sessions.recording}</span>
            <span><Icon name="note" size={18} />{dict.export.transcript}</span>
            <span><Icon name="check" size={18} />{dict.note.title}</span>
          </div>
        </div>
      </aside>
      {children}
    </main>
  );
}
