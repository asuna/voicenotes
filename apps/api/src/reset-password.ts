import { closeDb, createDb } from '@voicenotes/db';
import { createPasswordHasher } from './argon2.js';
import { resetUserPassword } from './modules/instance/password-reset.service.js';

function usage(): never {
  console.error('Usage: pnpm --filter @voicenotes/api reset-password -- <email> < new-password');
  console.error('Provide the new password on stdin; it must be 10–200 characters.');
  process.exit(2);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const email = args[0];
  if (!email || args.length !== 1 || process.stdin.isTTY) usage();

  let password = await new Promise<string>((resolve, reject) => {
    let input = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string) => (input += chunk));
    process.stdin.on('end', () => resolve(input.replace(/\r?\n$/, '')));
    process.stdin.on('error', reject);
  });

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required.');

  const db = createDb(databaseUrl);
  try {
    await resetUserPassword(db, createPasswordHasher(), email, password);
    console.log(`Password reset for ${email}. All active sessions were revoked.`);
  } finally {
    password = '';
    await closeDb(db);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Password reset failed.');
  process.exitCode = 1;
});
