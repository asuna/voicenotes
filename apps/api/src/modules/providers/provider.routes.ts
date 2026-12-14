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
import { recordAudit } from '../../lib/audit.js';
import {
  configKeyForScope,
  deleteProviderConfig,
  getProviderConfigMeta,
  resolveProviderConfig,
  upsertProviderConfig,
  validateProviderConfig,
} from './provider.service.js';

const CapabilitySchema = z.enum(['transcription', 'summary', 'embedding']);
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

    const [transcription, transcriptionFallback, summary, summaryFallback, embedding] = await Promise.all([
      getProviderConfigMeta(db, configKey, 'transcription'),
      getProviderConfigMeta(db, configKey, 'transcription', 'fallback'),
      getProviderConfigMeta(db, configKey, 'summary'),
      getProviderConfigMeta(db, configKey, 'summary', 'fallback'),
      getProviderConfigMeta(db, configKey, 'embedding'),
    ]);
    return { scope, transcription, transcriptionFallback, summary, summaryFallback, embedding };
  });

  app.get('/api/settings/effective', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const [transcription, transcriptionFallback, summary, summaryFallback, embedding] = await Promise.all([
      resolveProviderConfig(db, cipher, workspaceId, 'transcription'),
      resolveProviderConfig(db, cipher, workspaceId, 'transcription', 'fallback'),
      resolveProviderConfig(db, cipher, workspaceId, 'summary'),
      resolveProviderConfig(db, cipher, workspaceId, 'summary', 'fallback'),
      resolveProviderConfig(db, cipher, workspaceId, 'embedding'),
    ]);
    return {
      transcription: transcription?.meta ?? null,
      transcriptionFallback: transcriptionFallback?.meta ?? null,
      summary: summary?.meta ?? null,
      summaryFallback: summaryFallback?.meta ?? null,
      embedding: embedding?.meta ?? null,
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
      role: body.role,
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
      role: body.role,
    };

    // Save performs structural checks only (provider registered for the
    // capability, field shapes). Live endpoint probing is the explicit
    // "Validate" action — the save button never blocks on it.
    const meta = await upsertProviderConfig(db, cipher, coords, body);
    await recordAudit(db, {
      workspaceId: body.scope === 'workspace' ? request.workspaceContext!.workspaceId : null,
      actorUserId: request.currentUser!.id,
      action: 'provider_config.save',
      resourceKind: 'provider_config',
      resourceId: `${body.scope}:${body.capability}:${body.role ?? 'primary'}`,
      summary: `${meta.provider} / ${meta.model}`,
    });
    return meta;
  });

  app.delete('/api/settings/provider-configs', { preHandler: app.requireAuth }, async (request) => {
    const query = request.query as Record<string, string>;
    const parsed = z
      .object({ scope: ScopeSchema, capability: CapabilitySchema, role: z.enum(['primary', 'fallback']).optional() })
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
      parsed.data.role ?? 'primary',
    );
    if (deleted) {
      await recordAudit(db, {
        workspaceId: parsed.data.scope === 'workspace' ? request.workspaceContext!.workspaceId : null,
        actorUserId: request.currentUser!.id,
        action: 'provider_config.delete',
        resourceKind: 'provider_config',
        resourceId: `${parsed.data.scope}:${parsed.data.capability}:${parsed.data.role ?? 'primary'}`,
      });
    }
    return { deleted };
  });

  async function assertScopeAllowed(isSystemAdmin: boolean, scope: ConfigScope): Promise<void> {
    if (scope === 'instance' && !isSystemAdmin) {
      throw new AppError(ErrorCode.Forbidden, 'Instance settings require the System Administrator.');
    }
  }
}

