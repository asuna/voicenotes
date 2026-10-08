'use client';

import { useCallback, useState } from 'react';

/**
 * Browser-side API access. Same-origin /api/* is proxied to the API service;
 * the CSRF token cookie is echoed in the header for state changes.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = document.cookie
      .split('; ')
      .find((row) => row.startsWith('vn_csrf='))
      ?.split('=')[1];
    if (csrf) headers.set('x-csrf-token', decodeURIComponent(csrf));
  }
  return fetch(path, { ...init, headers, credentials: 'same-origin' });
}

export function useApiMutation() {
  const [pending, setPending] = useState(false);
  const mutate = useCallback(
    async (
      path: string,
      body: unknown,
      method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'POST',
    ): Promise<{ ok: boolean; code?: string }> => {
      setPending(true);
      try {
        const response = await apiFetch(path, {
          method,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (response.ok) return { ok: true };
        const payload = (await response.json().catch(() => null)) as
          | { error?: { code?: string } }
          | null;
        return { ok: false, code: payload?.error?.code };
      } catch {
        return { ok: false, code: 'network' };
      } finally {
        setPending(false);
      }
    },
    [],
  );
  return { mutate, pending };
}
