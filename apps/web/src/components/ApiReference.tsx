'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import '@scalar/api-reference-react/style.css';

/**
 * Scalar renders the OpenAPI document into its own Vue app, which needs the
 * browser's DOM and a sized parent. `ssr: false` keeps it out of the server
 * render; the document itself lives behind the session cookie at
 * `/api/openapi.json`.
 */
const ApiReferenceReact = dynamic(
  () => import('@scalar/api-reference-react').then((mod) => mod.ApiReferenceReact),
  {
    ssr: false,
    loading: () => (
      <div className="docs-loading" role="status" aria-live="polite">
        <span className="ds-dot" />
      </div>
    ),
  },
);

export function ApiReference() {
  // Scalar follows the system theme by default; mirror the app's own choice so
  // the reference does not look like a different product in dark mode. The
  // shell toggles `data-theme` in place, so watch the attribute instead of
  // reading it once.
  const [darkMode, setDarkMode] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setDarkMode(root.dataset.theme === 'dark');
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="docs-reference" data-testid="api-reference">
      {/* Scalar reads the colour mode once at mount, so a theme switch remounts it. */}
      <ApiReferenceReact
        key={darkMode ? 'dark' : 'light'}
        configuration={{
          url: '/api/openapi.json',
          darkMode,
          hideClientButton: true,
          showDeveloperTools: 'never',
          documentDownloadType: 'json',
          // Self-hosted and offline-friendly: no CDN fonts, no telemetry, and
          // none of Scalar's hosted AI/MCP features.
          withDefaultFonts: false,
          telemetry: false,
          agent: { disabled: true },
          mcp: { disabled: true },
        }}
      />
    </div>
  );
}
