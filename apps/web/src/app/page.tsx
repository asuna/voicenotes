import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';

/**
 * Entry point: route to initialization, login, or the workspace home depending
 * on instance and session state.
 */
export default async function RootPage() {
  const statusResponse = await apiFetch('/api/instance/status');
  const initialized =
    statusResponse?.ok ? ((await statusResponse.json()) as { initialized: boolean }).initialized : false;

  if (!initialized) {
    redirect('/init');
  }

  const meResponse = await apiFetch('/api/auth/me');
  if (!meResponse?.ok) {
    redirect('/login');
  }

  redirect('/home');
}
