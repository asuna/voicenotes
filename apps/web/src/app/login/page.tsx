import { redirect } from 'next/navigation';
import { isGoogleOAuthErrorCode } from '@voicenotes/domain';
import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { LoginForm } from './LoginForm';
import { AuthLayout } from '@/components/AuthLayout';

export const metadata = { title: 'Sign in' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const dict = await getDictionary();
  const params = await searchParams;

  const statusResponse = await apiFetch('/api/instance/status');
  let registrationEnabled = false;
  let googleOAuthEnabled = false;
  if (statusResponse?.ok) {
    const status = (await statusResponse.json()) as {
      initialized: boolean;
      registrationEnabled: boolean;
      googleOAuthEnabled?: boolean;
    };
    if (!status.initialized) redirect('/init');
    registrationEnabled = status.registrationEnabled;
    googleOAuthEnabled = status.googleOAuthEnabled ?? false;
  }

  // Already signed in: straight to the workspace.
  const meResponse = await apiFetch('/api/auth/me');
  if (meResponse?.ok) {
    redirect('/home');
  }

  // Only codes the API can produce are rendered; anything else falls back.
  const initialError = params.error && isGoogleOAuthErrorCode(params.error) ? params.error : null;

  return (
    <AuthLayout dict={dict}>
      <LoginForm
        dict={dict}
        registrationEnabled={registrationEnabled}
        googleOAuthEnabled={googleOAuthEnabled}
        initialError={initialError}
      />
    </AuthLayout>
  );
}
