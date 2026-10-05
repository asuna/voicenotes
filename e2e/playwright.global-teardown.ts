import { stackTeardown } from './playwright.global-setup.js';

export default async function globalTeardown() {
  await stackTeardown()?.();
}
