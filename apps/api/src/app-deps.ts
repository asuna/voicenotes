import type { Db } from '@voicenotes/db';
import type { MediaStore, PasswordHasher } from '@voicenotes/domain';
import type { ProcessingQueue } from '@voicenotes/queue';
import type { CredentialCipher } from './lib/credential-crypto.js';
import type { Env } from './env.js';
import type { RedisClient } from './redis.js';

/** Collaborators the application is built with; tests substitute controlled instances. */
export interface AppDeps {
  env: Env;
  db: Db;
  redis: RedisClient;
  hasher: PasswordHasher;
  cipher: CredentialCipher;
  mediaStore: MediaStore;
  processingQueue: ProcessingQueue;
  appLog?: { info: (obj: Record<string, unknown>, msg?: string) => void };
}
