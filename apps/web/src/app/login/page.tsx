import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { LoginForm } from './LoginForm';
import { AuthLayout } from '@/components/AuthLayout';

export const metadata = { title: 'Sign in' };

export default async function LoginPage() {
  const dict = await getDictionary();

  const statusResponse = await apiFetch('/api/instance/status');
  if (statusResponse?.ok) {
    const { initialized } = (await statusResponse.json()) as { initialized: boolean };
    if (!initialized) {
      redirect('/init');
    }
  }

  // Already signed in: straight to the workspace.
  const meResponse = await apiFetch('/api/auth/me');
  if (meResponse?.ok) {
    redirect('/home');
  }

  return <AuthLayout dict={dict}><LoginForm dict={dict} /></AuthLayout>;
}
