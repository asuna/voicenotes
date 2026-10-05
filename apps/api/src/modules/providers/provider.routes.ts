import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  AppError,
  ErrorCode,
  SaveProviderConfigSchema,
  ValidateProviderConfigSchema,
  type Capability,
  type ConfigScope,
} from '@voicenotes/domain';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';
import {
  configKeyForScope,
  deleteProviderConfig,
  getProviderConfigMeta,
  resolveProviderConfig,
  upsertProviderConfig,
  validateProviderConfig,
} from './provider.service.js';

const CapabilitySchema = z.enum(['transcription', 'summary']);
const ScopeSchema = z.enum(['instance', 'workspace']);

export function registerProviderConfigRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, cipher } = deps;

  app.get('/api/settings/provider-configs', { preHandler: app.requireAuth }, async (request) => {
    const scopeParam = (request.query as Record<string, string>).scope;
    const parsed = ScopeSchema.safeParse(scopeParam ?? 'instance');
    if (!parsed.success) {
      throw new AppError(ErrorCode.ValidationError, 'scope must be instance or workspace');
    }
    const scope = parsed.data;
    if (scope === 'instance' && !request.currentUser!.isSystemAdmin) {
      throw new AppError(ErrorCode.Forbidden, 'Instance settings require the System Administrator.');
    }
    const configKey = configKeyForScope(
      scope,
      scope === 'workspace' ? request.workspaceContext!.workspaceId : null,
    );

    const [transcription, summary] = await Promise.all([
      getProviderConfigMeta(db, configKey, 'transcription'),
      getProviderConfigMeta(db, configKey, 'summary'),
    ]);
    return { scope, transcription, summary };
  });

  app.get('/api/settings/effective', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const [transcription, summary] = await Promise.all([
      resolveProviderConfig(db, cipher, workspaceId, 'transcription'),
      resolveProviderConfig(db, cipher, workspaceId, 'summary'),
    ]);
    return {
      transcription: transcription?.meta ?? null,
      summary: summary?.meta ?? null,
    };
  });

  app.post('/api/settings/provider-configs/validate', { preHandler: app.requireAuth }, async (request) => {
    const body = parseBody(
      request.body,
      ValidateProviderConfigSchema.and(
        z.object({ scope: ScopeSchema, capability: CapabilitySchema }),
      ),
    );
    await assertScopeAllowed(request.currentUser!.isSystemAdmin, body.scope);
    const coords = {
      scope: body.scope,
      configKey: configKeyForScope(
        body.scope,
        body.scope === 'workspace' ? request.workspaceContext!.workspaceId : null,
      ),
      capability: body.capability,
    };
    const outcome = await validateProviderConfig(db, cipher, coords, body);
    return outcome;
  });

  app.put('/api/settings/provider-configs', { preHandler: app.requireAuth }, async (request) => {
    const body = parseBody(
      request.body,
      SaveProviderConfigSchema.and(z.object({ scope: ScopeSchema, capability: CapabilitySchema })),
    );
    await assertScopeAllowed(request.currentUser!.isSystemAdmin, body.scope);
    const coords = {
      scope: body.scope,
      configKey: configKeyForScope(
        body.scope,
        body.scope === 'workspace' ? request.workspaceContext!.workspaceId : null,
      ),
      capability: body.capability,
    };

    // Validate before save; validation uses the provided or stored credential.
    // An empty credential means "clear" — nothing to probe. Rate-limited or
    // slow probes do not invalidate an otherwise well-formed configuration:
    // the endpoint exists and answered, throttling is per-request.
    if (body.credential !== '') {
      const outcome = await validateProviderConfig(db, cipher, coords, body);
      const nonBlocking =
        outcome.ok || outcome.reason === 'provider_rate_limited' || outcome.reason === 'provider_timeout';
      if (!nonBlocking) {
        throw new AppError(ErrorCode.ValidationError, outcome.message, { reason: outcome.reason });
      }
    }
    const meta = await upsertProviderConfig(db, cipher, coords, body);
    return meta;
  });

  app.delete('/api/settings/provider-configs', { preHandler: app.requireAuth }, async (request) => {
    const query = request.query as Record<string, string>;
    const parsed = z
      .object({ scope: ScopeSchema, capability: CapabilitySchema })
      .safeParse(query);
    if (!parsed.success) {
      throw new AppError(ErrorCode.ValidationError, 'scope and capability are required');
    }
    await assertScopeAllowed(request.currentUser!.isSystemAdmin, parsed.data.scope);
    const deleted = await deleteProviderConfig(
      db,
      configKeyForScope(
        parsed.data.scope,
        parsed.data.scope === 'workspace' ? request.workspaceContext!.workspaceId : null,
      ),
      parsed.data.capability,
    );
    return { deleted };
  });

  async function assertScopeAllowed(isSystemAdmin: boolean, scope: ConfigScope): Promise<void> {
    if (scope === 'instance' && !isSystemAdmin) {
      throw new AppError(ErrorCode.Forbidden, 'Instance settings require the System Administrator.');
    }
  }
}

