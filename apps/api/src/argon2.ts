import { hash, verify } from '@node-rs/argon2';
import type { PasswordHasher } from '@voicenotes/domain';

/** Argon2id with library defaults (memory 19 MiB, 2 iterations) — OWASP-aligned minimums. */
const ARGON2_OPTIONS = {
  algorithm: 2, // Argon2id
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function createPasswordHasher(): PasswordHasher {
  return {
    hash: (password) => hash(password, ARGON2_OPTIONS),
    verify: (passwordHash, password) => verify(passwordHash, password, ARGON2_OPTIONS),
  };
}
