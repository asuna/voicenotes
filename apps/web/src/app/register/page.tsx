import { redirect } from 'next/navigation';
import { AuthLayout } from '@/components/AuthLayout';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale } from '@/lib/prefs';
import { RegisterForm } from './RegisterForm';

export const metadata = { title: 'Register User' };

export default async function RegisterPage() {
  const dict = await getDictionary();
  const statusResponse = await apiFetch('/api/instance/status');
  if (!statusResponse?.ok) redirect('/login');
  const status = (await statusResponse.json()) as { initialized: boolean; registrationEnabled: boolean };
  if (!status.initialized) redirect('/init');
  if (!status.registrationEnabled) redirect('/login');
  const meResponse = await apiFetch('/api/auth/me');
  if (meResponse?.ok) redirect('/home');
  return <AuthLayout dict={dict}><RegisterForm dict={dict} locale={await getLocale()} /></AuthLayout>;
}
