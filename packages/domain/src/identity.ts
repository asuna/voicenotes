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

/** Minimum password policy for local User credentials; Argon2id handles stretching. */
export const PasswordSchema = z.string().min(10).max(200);

export const InstanceInitInputSchema = z.object({
  email: EmailSchema,
  displayName: DisplayNameSchema,
  password: PasswordSchema,
  locale: z.enum(['zh', 'en']).default('zh'),
});
export type InstanceInitInput = z.infer<typeof InstanceInitInputSchema>;

/** Input for adding a non-administrator User to an initialized Instance. */
export const CreateUserInputSchema = InstanceInitInputSchema;
export type CreateUserInput = z.infer<typeof CreateUserInputSchema>;

export const LoginInputSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof LoginInputSchema>;

/** Self-service password change: prove the current secret, then pick a new one. */
export const ChangePasswordInputSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: PasswordSchema,
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordInputSchema>;

/** MFA second-factor input: a 6-digit TOTP code or one recovery code. */
export const MfaCodeSchema = z.string().trim().min(6).max(64);
export const MfaConfirmInputSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/),
});
export type MfaConfirmInput = z.infer<typeof MfaConfirmInputSchema>;
export const MfaDisableInputSchema = z.object({
  password: z.string().min(1).max(200),
  code: MfaCodeSchema,
});
export type MfaDisableInput = z.infer<typeof MfaDisableInputSchema>;
export const MfaLoginInputSchema = z.object({
  challengeToken: z.string().min(10).max(200),
  code: MfaCodeSchema,
});
export type MfaLoginInput = z.infer<typeof MfaLoginInputSchema>;
