import { uuidv7 } from 'uuidv7';

/**
 * Opaque, server-generated identifiers. Client-visible IDs are UUIDv7 strings;
 * they identify resources but never authorize access on their own.
 */
export type VoiceNotesId = string & { readonly __brand: unique symbol };

export function newId(): VoiceNotesId {
  return uuidv7() as VoiceNotesId;
}

export function isId(value: unknown): value is VoiceNotesId {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}
