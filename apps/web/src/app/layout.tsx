import type { Metadata, Viewport } from 'next';
import { getDictionary, getLocale, getThemePreference } from '@/lib/prefs';
import { TooltipProvider } from '@/components/ui/tooltip';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Voice Notes',
    template: '%s · Voice Notes',
  },
  description:
    'Self-hosted voice notes: upload recordings, transcribe, edit, and share safely.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

const THEME_COOKIE = 'vn_theme';

/**
 * Applies the persisted theme before first paint (no flash). 'system' follows
 * prefers-color-scheme.
 */
const themeInitScript = `(function(){try{
var m=document.cookie.match(/(?:^|; )${THEME_COOKIE}=([^;]*)/);
var pref=m?decodeURIComponent(m[1]):'system';
var dark=pref==='dark'||(pref!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);
document.documentElement.setAttribute('data-theme',dark?'dark':'light');
}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [dict, locale, theme] = await Promise.all([
    getDictionary(),
    getLocale(),
    getThemePreference(),
  ]);

  // An explicit preference is rendered server-side too, so the theme is right
  // even before (or without) the init script; 'system' can only be resolved in
  // the browser, where the script runs before first paint.
  return (
    <html
      lang={locale}
      data-theme={theme === 'dark' ? 'dark' : theme === 'light' ? 'light' : undefined}
      data-theme-pref={theme}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <a href="#main-content" className="skip-link">
          {dict.a11y.skipToContent}
        </a>
        {/* One delay group for every shadcn tooltip in the app. */}
        <TooltipProvider delayDuration={400}>{children}</TooltipProvider>
      </body>
    </html>
  );
}
