import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale } from '@/lib/prefs';
import { UI_LOCALES } from '@voicenotes/domain';
import { InitForm } from './InitForm';
import { AuthLayout } from '@/components/AuthLayout';

export const metadata = { title: 'Initialize' };

export default async function InitPage() {
  const [dict, locale] = await Promise.all([getDictionary(), getLocale()]);

  // Initialization is one-time: once done, this page never renders again.
  const statusResponse = await apiFetch('/api/instance/status');
  if (statusResponse?.ok) {
    const { initialized } = (await statusResponse.json()) as { initialized: boolean };
    if (initialized) {
      redirect('/login');
    }
  }

  return <AuthLayout dict={dict}><InitForm dict={dict} locale={locale} locales={[...UI_LOCALES]} /></AuthLayout>;
}
