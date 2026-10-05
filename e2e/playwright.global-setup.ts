import { bootStack } from './global-setup.js';

export default async function globalSetup() {
  const stack = await bootStack();
  await stack.resetData();
  process.env.VN_E2E_API_URL = stack.apiBaseUrl;
  process.env.VN_E2E_WEB_URL = stack.webBaseUrl;

  // Keep a handle for teardown; Playwright discards the setup module's return
  // value unless exposed via a module-scoped variable.
  globalThis.__vnStackTeardown = stack.teardown;
}

declare global {
  // eslint-disable-next-line no-var
  var __vnStackTeardown: (() => Promise<void>) | undefined;
}

export function stackTeardown(): (() => Promise<void>) | undefined {
  return globalThis.__vnStackTeardown;
}
