import { describe, expect, it } from 'vitest';
import {
  csrfTokensMatch,
  isSessionLive,
  newSessionExpiry,
  normalizeEmail,
  refreshedIdleExpiry,
  InstanceInitInputSchema,
} from '../src/index.js';

describe('session expiry rules', () => {
  it('new sessions live within idle and absolute windows', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const expiry = newSessionExpiry(now);
    expect(isSessionLive({ revokedAt: null, ...expiry }, now)).toBe(true);
    expect(isSessionLive({ revokedAt: now, ...expiry }, now)).toBe(false);
    expect(
      isSessionLive(
        { revokedAt: null, idleExpiresAt: now, absoluteExpiresAt: expiry.absoluteExpiresAt },
        now,
      ),
    ).toBe(false);
  });

  it('rolling refresh never extends past the absolute ceiling', () => {
    const day = 24 * 60 * 60 * 1000;
    const created = new Date('2026-01-01T00:00:00Z');
    const expiry = newSessionExpiry(created);
    const lateUse = new Date(created.getTime() + 179 * day);
    const refreshed = refreshedIdleExpiry(expiry, lateUse);
    expect(refreshed.getTime()).toBe(expiry.absoluteExpiresAt.getTime());
    expect(refreshed.getTime()).toBeGreaterThan(lateUse.getTime());
  });
});

describe('email normalization', () => {
  it('lowercases and trims before storage comparisons', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
  });

  it('init schema requires a strong-enough password', () => {
    const weak = InstanceInitInputSchema.safeParse({
      email: 'a@b.co',
      displayName: 'A',
      password: 'short',
    });
    expect(weak.success).toBe(false);
  });
});

describe('csrf token comparison', () => {
  it('requires both values and exact equality', () => {
    expect(csrfTokensMatch(undefined, 'x')).toBe(false);
    expect(csrfTokensMatch('x', undefined)).toBe(false);
    expect(csrfTokensMatch('x', 'y')).toBe(false);
    expect(csrfTokensMatch('x', 'x')).toBe(true);
  });
});
