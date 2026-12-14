import { and, eq } from 'drizzle-orm';
import { providerConfigs, type Db } from '@voicenotes/db';
import {
  AppError,
  ErrorCode,
  newId,
  providersForCapability,
  selectEffectiveConfig,
  type Capability,
  type ConfigScope,
  type ProviderConfigInput,
  type ProviderConfigMeta,
  type ProviderRole,
  type ProviderValidationOutcome,
} from '@voicenotes/domain';
import type { CredentialCipher } from '../../lib/credential-crypto.js';
import { DEFAULT_BASE_URLS, getAdapter, inputToNormalized } from './adapters.js';

export interface ConfigCoordinates {
  scope: ConfigScope;
  /** 'instance' or the workspace id. */
  configKey: string;
  capability: Capability;
  /** Which pipeline slot the configuration fills; defaults to primary. */
  role?: ProviderRole;
}

function rowToMeta(row: typeof providerConfigs.$inferSelect): ProviderConfigMeta {
  return {
    scope: row.scope,
    capability: row.capability,
    role: row.role === 'fallback' ? 'fallback' : 'primary',
    provider: row.provider,
    model: row.model,
    baseUrl: row.baseUrl,
    hasCredential: row.credentialCiphertext !== null,
    options: (row.options ?? {}) as ProviderConfigMeta['options'],
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function assertProviderRegistered(capability: Capability, provider: string): void {
  if (!providersForCapability(capability).includes(provider)) {
    throw new AppError(ErrorCode.ValidationError, `Provider is not available for this capability.`, {
      capability,
      provider,
    });
  }
}

/** Transcription and summary have a fallback slot; embedding has one provider only. */
export function assertRoleAllowed(capability: Capability, role: ProviderRole): void {
  if (role === 'fallback' && capability !== 'transcription' && capability !== 'summary') {
    throw new AppError(ErrorCode.ValidationError, 'Only transcription and summary support a fallback provider.', {
      capability,
      role,
    });
  }
}

export function configKeyForScope(scope: ConfigScope, workspaceId: string | null): string {
  if (scope === 'instance') return 'instance';
  if (!workspaceId) throw new AppError(ErrorCode.ValidationError, 'workspace scope requires a workspace');
  return workspaceId;
}

export async function upsertProviderConfig(
  db: Db,
  cipher: CredentialCipher,
  coords: ConfigCoordinates,
  input: ProviderConfigInput,
): Promise<ProviderConfigMeta> {
  assertProviderRegistered(coords.capability, input.provider);
  const role: ProviderRole = coords.role ?? 'primary';
  assertRoleAllowed(coords.capability, role);

  const values = {
    id: newId(),
    configKey: coords.configKey,
    scope: coords.scope,
    capability: coords.capability,
    role,
    provider: input.provider,
    model: input.model,
    baseUrl: input.baseUrl ?? null,
    options: input.options ?? {},
    credentialCiphertext:
      input.credential !== undefined ? (input.credential === '' ? null : cipher.encrypt(input.credential)) : null,
    updatedAt: new Date(),
  };

  const [row] = await db
    .insert(providerConfigs)
    .values(values)
    .onConflictDoUpdate({
      target: [providerConfigs.configKey, providerConfigs.capability, providerConfigs.role],
      set: {
        provider: values.provider,
        model: values.model,
        baseUrl: values.baseUrl,
        options: values.options,
        // credential: undefined keeps the stored one; null clears it.
        ...(input.credential !== undefined ? { credentialCiphertext: values.credentialCiphertext } : {}),
        updatedAt: values.updatedAt,
      },
    })
    .returning();
  return rowToMeta(row!);
}

export async function getProviderConfigMeta(
  db: Db,
  configKey: string,
  capability: Capability,
  role: ProviderRole = 'primary',
): Promise<ProviderConfigMeta | null> {
  const rows = await db
    .select()
    .from(providerConfigs)
    .where(
      and(
        eq(providerConfigs.configKey, configKey),
        eq(providerConfigs.capability, capability),
        eq(providerConfigs.role, role),
      ),
    )
    .limit(1);
  const row = rows[0];
  return row ? rowToMeta(row) : null;
}

export async function deleteProviderConfig(
  db: Db,
  configKey: string,
  capability: Capability,
  role: ProviderRole = 'primary',
): Promise<boolean> {
  const deleted = await db
    .delete(providerConfigs)
    .where(
      and(
        eq(providerConfigs.configKey, configKey),
        eq(providerConfigs.capability, capability),
        eq(providerConfigs.role, role),
      ),
    )
    .returning({ id: providerConfigs.id });
  return deleted.length > 0;
}

/**
 * Workspace override first, then instance default, resolved within one role.
 * The decrypted credential is attached for adapter use only and must never
 * cross the API boundary.
 */
export async function resolveProviderConfig(
  db: Db,
  cipher: CredentialCipher,
  workspaceId: string,
  capability: Capability,
  role: ProviderRole = 'primary',
): Promise<{ meta: ProviderConfigMeta; credential?: string } | null> {
  const workspaceConfig = await getProviderConfigMeta(db, workspaceId, capability, role);
  const instanceConfig = await getProviderConfigMeta(db, 'instance', capability, role);
  const meta = selectEffectiveConfig(workspaceConfig, instanceConfig);
  if (!meta) return null;
  const rows = await db
    .select({ ciphertext: providerConfigs.credentialCiphertext })
    .from(providerConfigs)
    .where(
      and(
        eq(providerConfigs.configKey, meta.scope === 'workspace' ? workspaceId : 'instance'),
        eq(providerConfigs.capability, capability),
        eq(providerConfigs.role, role),
      ),
    )
    .limit(1);
  const ciphertext = rows[0]?.ciphertext ?? null;
  return { meta, credential: ciphertext ? cipher.decrypt(ciphertext) : undefined };
}

export async function validateProviderConfig(
  db: Db,
  cipher: CredentialCipher,
  coords: ConfigCoordinates,
  input: ProviderConfigInput,
): Promise<ProviderValidationOutcome> {
  assertProviderRegistered(coords.capability, input.provider);
  const role: ProviderRole = coords.role ?? 'primary';
  assertRoleAllowed(coords.capability, role);
  const adapter = getAdapter(input.provider, coords.capability);
  if (!adapter) {
    return { ok: false, reason: 'provider_invalid_config', message: 'Provider is not registered.' };
  }

  let credential = input.credential;
  if (credential === undefined) {
    // Fall back to the stored credential so validation works without re-entry.
    const rows = await db
      .select({ ciphertext: providerConfigs.credentialCiphertext })
      .from(providerConfigs)
      .where(
        and(
          eq(providerConfigs.configKey, coords.configKey),
          eq(providerConfigs.capability, coords.capability),
          eq(providerConfigs.role, role),
        ),
      )
      .limit(1);
    const ciphertext = rows[0]?.ciphertext;
    credential = ciphertext ? cipher.decrypt(ciphertext) : undefined;
  }

  const defaults = { baseUrl: DEFAULT_BASE_URLS[input.provider] ?? '' };
  return adapter.validate(inputToNormalized({ ...input, credential }, defaults));
}
