import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  MFA_ISSUER,
  MFA_RECOVERY_CODE_COUNT,
  MFA_TOTP_DIGITS,
  MFA_TOTP_PERIOD_SECONDS,
} from '@voicenotes/domain';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_WINDOW_STEPS = 1;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** 160-bit random secret encoded as unpadded base32 (RFC 6238 / Key URI). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpCode(secret: string, timestampMs: number = Date.now()): string {
  const counter = Math.floor(timestampMs / 1000 / MFA_TOTP_PERIOD_SECONDS);
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBytes.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac('sha1', base32Decode(secret)).update(counterBytes).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return String(binary % 10 ** MFA_TOTP_DIGITS).padStart(MFA_TOTP_DIGITS, '0');
}

/** Accepts the current step plus one step either side for clock drift. */
export function verifyTotp(
  secret: string,
  code: string,
  timestampMs: number = Date.now(),
): boolean {
  if (!/^\d{6}$/.test(code.trim())) return false;
  const candidate = Buffer.from(code.trim(), 'utf8');
  for (let step = -TOTP_WINDOW_STEPS; step <= TOTP_WINDOW_STEPS; step += 1) {
    const expected = Buffer.from(
      totpCode(secret, timestampMs + step * MFA_TOTP_PERIOD_SECONDS * 1000),
      'utf8',
    );
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) return true;
  }
  return false;
}

export function otpauthUri(input: { account: string; secret: string }): string {
  const issuer = encodeURIComponent(MFA_ISSUER);
  const account = encodeURIComponent(input.account);
  const params = new URLSearchParams({
    secret: input.secret,
    issuer: MFA_ISSUER,
    algorithm: 'SHA1',
    digits: String(MFA_TOTP_DIGITS),
    period: String(MFA_TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${issuer}:${account}?${params.toString()}`;
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashRecoveryCode(raw: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(raw), 'utf8').digest('hex');
}

export function generateRecoveryCodes(count: number = MFA_RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    const bytes = randomBytes(8);
    let raw = '';
    for (const byte of bytes) raw += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
    codes.add(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return [...codes];
}
