import { randomInt } from 'node:crypto';

/** Unambiguous characters only: the password is read aloud / typed by a human. */
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const ALL = UPPER + LOWER + DIGITS;
const LENGTH = 20;

function pick(alphabet: string): string {
  return alphabet[randomInt(alphabet.length)]!;
}

/**
 * Cryptographically random replacement password for an administrator reset.
 * 20 characters over 56 unambiguous symbols (~116 bits), with at least one
 * uppercase letter, one lowercase letter and one digit so it satisfies every
 * policy the login form could impose. Generated characters are shuffled so the
 * guaranteed classes do not sit at fixed positions.
 */
export function generateRandomPassword(): string {
  const characters = [pick(UPPER), pick(LOWER), pick(DIGITS)];
  while (characters.length < LENGTH) characters.push(pick(ALL));
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swap = randomInt(index + 1);
    [characters[index], characters[swap]] = [characters[swap]!, characters[index]!];
  }
  return characters.join('');
}
