import { z } from 'zod';

/** Emails are case-insensitive; the canonical form is lowercased and trimmed. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export const EmailSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .email()
  .transform((value) => normalizeEmail(value));

export const DisplayNameSchema = z.string().trim().min(1).max(80);

/** Minimum password policy for the single-user MVP; Argon2id handles stretching. */
export const PasswordSchema = z.string().min(10).max(200);

export const InstanceInitInputSchema = z.object({
  email: EmailSchema,
  displayName: DisplayNameSchema,
  password: PasswordSchema,
  locale: z.enum(['zh', 'en']).default('zh'),
});
export type InstanceInitInput = z.infer<typeof InstanceInitInputSchema>;

export const LoginInputSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof LoginInputSchema>;
