/**
 * Credential encryption: versioned AES-256-GCM master keys provided by the
 * environment. Ciphertext format: "v<N>.<iv-b64url>.<tag-b64url>.<ct-b64url>".
 * Plaintext credentials never re-enter the API surface after save.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION_PATTERN = /^v(\d+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;

export interface CredentialCipher {
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

/** Keys: "1:<base64-32-bytes>,2:<base64-32-bytes>" — highest version encrypts. */
export function createCredentialCipher(keysEnv: string | undefined): CredentialCipher {
  const entries = (keysEnv ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const sep = part.indexOf(':');
      const version = Number(part.slice(0, sep));
      const key = Buffer.from(part.slice(sep + 1), 'base64');
      if (!Number.isInteger(version) || version < 1 || key.length !== 32) {
        throw new Error(
          'VN_CREDENTIAL_MASTER_KEYS entries must look like "<version>:<base64 32-byte key>"',
        );
      }
      return { version, key };
    })
    .sort((a, b) => b.version - a.version);

  if (entries.length === 0) {
    throw new Error('VN_CREDENTIAL_MASTER_KEYS is required (e.g. "1:<openssl rand -base64 32>")');
  }

  return {
    encrypt(plaintext: string): string {
      const current = entries[0]!;
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', current.key, iv);
      const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return `v${current.version}.${iv.toString('base64url')}.${tag.toString('base64url')}.${ct.toString('base64url')}`;
    },
    decrypt(ciphertext: string): string {
      const match = VERSION_PATTERN.exec(ciphertext);
      if (!match) throw new Error('credential ciphertext has unknown format');
      const [, versionRaw, ivRaw, tagRaw, ctRaw] = match;
      const version = Number(versionRaw);
      const entry = entries.find((candidate) => candidate.version === version);
      if (!entry) throw new Error(`no master key for credential version v${version}`);
      const decipher = createDecipheriv('aes-256-gcm', entry.key, Buffer.from(ivRaw!, 'base64url'));
      decipher.setAuthTag(Buffer.from(tagRaw!, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(ctRaw!, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    },
  };
}
