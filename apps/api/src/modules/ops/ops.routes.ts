import { and, asc, desc, eq, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError, ErrorCode } from '@voicenotes/domain';
import {
  processingAttempts,
  processingStages,
  recordings,
  requestLogs,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { checkMediaRootWritable } from '../../lib/media-root.js';
import type { AppDeps } from '../../app-deps.js';
import { retryStage } from '../processing/processing.service.js';

import { z } from 'zod';
import { auditEvents, authSessions, instanceSettings, users, workspaces } from '@voicenotes/db';
import { CreateUserInputSchema } from '@voicenotes/domain';
import { parseBody } from '../../lib/parse.js';
import { recordAudit } from '../../lib/audit.js';
import {
  instanceProviderDebugSetting,
  isOpenRegistrationEnabled,
  provisionUser,
} from '../instance/instance.service.js';
import {
  providerDebugEnvEnabled,
  refreshProviderDebugSetting,
} from '../../lib/provider-call.js';
import { resetUserPasswordById } from '../instance/password-reset.service.js';
import { resetUserMfaById } from '../instance/mfa.service.js';
import { googleRedirectUri, resolveGoogleOAuthSettings } from '../instance/google-oauth.service.js';
import { generateRandomPassword } from './password-generator.js';
/**
 * Operations surface for the System Administrator. Everything here reports
 * IDs, counts, and safe summaries — never note/transcript/recording content.
 */
export function registerOpsRoutes(app: FastifyInstance, deps: AppDeps): void {
  const requireAdmin = async (request: FastifyRequest): Promise<void> => {
    if (!request.currentUser?.isSystemAdmin) {
      throw new AppError(ErrorCode.Forbidden, 'System administration access required.');
    }
  };


  // User administration remains Instance-scoped and separate from workspace ownership.
  app.get('/api/ops/users', { preHandler: [app.requireAuth, requireAdmin] }, async () => {
    const rows = await deps.db
      .select({ id: users.id, email: users.email, displayName: users.displayName, locale: users.locale, isSystemAdmin: users.isSystemAdmin, disabledAt: users.disabledAt, mfaEnabledAt: users.mfaEnabledAt, createdAt: users.createdAt })
      .from(users)
      .orderBy(users.createdAt);
    return {
      users: rows.map(({ mfaEnabledAt, ...user }) => ({
        ...user,
        mfaEnabled: mfaEnabledAt !== null,
        disabledAt: user.disabledAt?.toISOString() ?? null,
        createdAt: user.createdAt.toISOString(),
      })),
    };
  });

  app.post('/api/ops/users', { preHandler: [app.requireAuth, requireAdmin] }, async (request, reply) => {
    const input = parseBody(request.body, CreateUserInputSchema);
    const { userId, workspaceId } = await provisionUser(deps.db, deps.hasher, input);
    await recordAudit(deps.db, { workspaceId: null, actorUserId: request.currentUser!.id, action: 'user.create', resourceKind: 'user', resourceId: userId });
    return reply.code(201).send({
      user: { id: userId, email: input.email, displayName: input.displayName, locale: input.locale, isSystemAdmin: false, disabledAt: null, mfaEnabled: false },
      workspace: { id: workspaceId, kind: 'personal', role: 'owner' },
    });
  });

  app.get('/api/ops/registration', { preHandler: [app.requireAuth, requireAdmin] }, async () => ({
    enabled: await isOpenRegistrationEnabled(deps.db),
  }));

  app.put('/api/ops/registration', { preHandler: [app.requireAuth, requireAdmin] }, async (request) => {
    const { enabled } = parseBody(request.body, z.object({ enabled: z.boolean() }));
    await deps.db.update(instanceSettings).set({ registrationEnabled: enabled }).where(eq(instanceSettings.id, 1));
    await recordAudit(deps.db, {
      workspaceId: null,
      actorUserId: request.currentUser!.id,
      action: 'instance.registration_policy',
      resourceKind: 'instance_settings',
      resourceId: '1',
      summary: `registrationEnabled=${enabled}`,
    });
    return { enabled };
  });

  // Provider diagnostics: a runtime switch, because the failure worth diagnosing
  // happens minutes after the container started. `enabled: null` drops the
  // override and follows VN_DEBUG_PROVIDER again. Rows still never store provider
  // text — the excerpt only ever reaches the process log.
  const providerDebugState = async () => {
    const setting = await instanceProviderDebugSetting(deps.db);
    const envEnabled = providerDebugEnvEnabled();
    return {
      /** null = follow the environment. */
      setting,
      envEnabled,
      /** The switch as it will apply: the stored value, else VN_DEBUG_PROVIDER. */
      enabled: setting ?? envEnabled,
    };
  };

  app.get('/api/ops/provider-debug', { preHandler: [app.requireAuth, requireAdmin] }, async () =>
    providerDebugState(),
  );

  app.put('/api/ops/provider-debug', { preHandler: [app.requireAuth, requireAdmin] }, async (request) => {
    const { enabled } = parseBody(request.body, z.object({ enabled: z.boolean().nullable() }));
    await deps.db
      .update(instanceSettings)
      .set({ providerDebugEnabled: enabled })
      .where(eq(instanceSettings.id, 1));
    await recordAudit(deps.db, {
      workspaceId: null,
      actorUserId: request.currentUser!.id,
      action: 'instance.provider_debug',
      resourceKind: 'instance_settings',
      resourceId: '1',
      summary: `providerDebugEnabled=${enabled === null ? 'env' : enabled}`,
    });
    await refreshProviderDebugSetting();
    return providerDebugState();
  });

  // Google sign-in configuration. The secret is write-only over the API: reads
  // report whether one exists, never its value.
  const googleOAuthState = async (request: FastifyRequest) => {
    const settings = await resolveGoogleOAuthSettings(deps.db, deps.env, deps.cipher);
    return {
      enabled: settings.config.enabled,
      source: settings.config.source,
      clientId: settings.config.clientId ?? '',
      hasClientSecret: Boolean(settings.config.clientSecret),
      enabledOverride: settings.enabledOverride,
      environmentConfigured: settings.environmentConfigured,
      redirectUri: googleRedirectUri(deps.env, request),
    };
  };

  app.get('/api/ops/google-oauth', { preHandler: [app.requireAuth, requireAdmin] }, googleOAuthState);

  app.put('/api/ops/google-oauth', { preHandler: [app.requireAuth, requireAdmin] }, async (request) => {
    const input = parseBody(
      request.body,
      z.object({
        /** `null` returns the switch to "follow credential presence". */
        enabled: z.boolean().nullable().optional(),
        clientId: z.string().trim().max(200).optional(),
        clientSecret: z.string().trim().max(500).optional(),
      }),
    );

    const patch: {
      googleOAuthEnabled?: boolean | null;
      googleClientId?: string | null;
      googleClientSecretCiphertext?: string | null;
    } = {};
    if (input.enabled !== undefined) patch.googleOAuthEnabled = input.enabled;
    if (input.clientId !== undefined) patch.googleClientId = input.clientId || null;
    if (input.clientSecret !== undefined) {
      patch.googleClientSecretCiphertext = input.clientSecret ? deps.cipher.encrypt(input.clientSecret) : null;
    }
    if (Object.keys(patch).length > 0) {
      await deps.db.update(instanceSettings).set(patch).where(eq(instanceSettings.id, 1));
    }

    await recordAudit(deps.db, {
      workspaceId: null,
      actorUserId: request.currentUser!.id,
      action: 'instance.google_oauth',
      resourceKind: 'instance_settings',
      resourceId: '1',
      // Deliberately never the secret: only whether it was replaced or cleared.
      summary: [
        patch.googleOAuthEnabled !== undefined ? `enabled=${patch.googleOAuthEnabled ?? 'auto'}` : null,
        patch.googleClientId !== undefined ? `clientId=${patch.googleClientId ? 'set' : 'cleared'}` : null,
        patch.googleClientSecretCiphertext !== undefined
          ? `clientSecret=${patch.googleClientSecretCiphertext ? 'set' : 'cleared'}`
          : null,
      ]
        .filter(Boolean)
        .join(' '),
    });

    return googleOAuthState(request);
  });

  app.put('/api/ops/users/:userId/disabled', { preHandler: [app.requireAuth, requireAdmin] }, async (request) => {
    const { userId } = request.params as { userId: string };
    const { disabled } = parseBody(request.body, z.object({ disabled: z.boolean() }));
    if (disabled && userId === request.currentUser!.id) {
      throw new AppError(ErrorCode.Conflict, 'You cannot disable your own account.');
    }
    const now = new Date();
    await deps.db.transaction(async (tx) => {
      // Serialize account-state changes so concurrent requests cannot disable every administrator.
      await tx.select({ id: instanceSettings.id }).from(instanceSettings).where(eq(instanceSettings.id, 1)).for('update');
      const target = await tx
        .select({ id: users.id, isSystemAdmin: users.isSystemAdmin, disabledAt: users.disabledAt })
        .from(users)
        .where(eq(users.id, userId))
        .for('update')
        .limit(1);
      if (!target[0]) throw new AppError(ErrorCode.NotFound, 'User not found.');
      if (disabled && target[0].isSystemAdmin && target[0].disabledAt === null) {
        const admins = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.isSystemAdmin, true), isNull(users.disabledAt)));
        if (admins.length <= 1) {
          throw new AppError(ErrorCode.Conflict, 'The last active System Administrator cannot be disabled.');
        }
      }
      await tx.update(users).set({ disabledAt: disabled ? now : null, updatedAt: now }).where(eq(users.id, userId));
      if (disabled) {
        await tx
          .update(authSessions)
          .set({ revokedAt: now, revokedReason: 'system_admin_disabled' })
          .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
      }
    });
    await recordAudit(deps.db, {
      workspaceId: null,
      actorUserId: request.currentUser!.id,
      action: disabled ? 'user.disable' : 'user.enable',
      resourceKind: 'user',
      resourceId: userId,
    });
    return { userId, disabled };
  });

  // Random-password reset. The plaintext is returned exactly once (never
  // audited or stored); every active session for the target is revoked.
  app.post(
    '/api/ops/users/:userId/password-reset',
    { preHandler: [app.requireAuth, requireAdmin] },
    async (request, reply) => {
      const { userId } = request.params as { userId: string };
      if (userId === request.currentUser!.id) {
        throw new AppError(
          ErrorCode.Conflict,
          'You cannot reset your own password here. Use the password-reset CLI.',
        );
      }
      const password = generateRandomPassword();
      await resetUserPasswordById(deps.db, deps.hasher, userId, password);
      await recordAudit(deps.db, {
        workspaceId: null,
        actorUserId: request.currentUser!.id,
        action: 'user.password_reset',
        resourceKind: 'user',
        resourceId: userId,
      });
      reply.header('cache-control', 'no-store');
      return { userId, password };
    },
  );
  // MFA recovery: an administrator clears the target's second factor and ends
  // every session for that user so they can sign in and enroll a new device.
  app.post(
    '/api/ops/users/:userId/mfa-reset',
    { preHandler: [app.requireAuth, requireAdmin] },
    async (request) => {
      const { userId } = request.params as { userId: string };
      if (userId === request.currentUser!.id) {
        throw new AppError(
          ErrorCode.Conflict,
          'You cannot reset your own MFA here. Disable it in Settings.',
        );
      }
      await resetUserMfaById(deps.db, userId);
      await recordAudit(deps.db, {
        workspaceId: null,
        actorUserId: request.currentUser!.id,
        action: 'user.mfa_reset',
        resourceKind: 'user',
        resourceId: userId,
      });
      return { userId, mfaEnabled: false };
    },
  );
  // Health summary (same checks as /health/ready, admin-scoped detail).
  app.get('/api/ops/health', { preHandler: [app.requireAuth, requireAdmin] }, async (_request, reply) => {
    const checks = { database: false, redis: false, mediaStore: false };
    try {
      await deps.db.execute(sql`select 1`);
      checks.database = true;
    } catch {
      checks.database = false;
    }
    try {
      checks.redis = (await deps.redis.ping()) === 'PONG';
    } catch {
      checks.redis = false;
    }
    checks.mediaStore = await checkMediaRootWritable(deps.env.MEDIA_ROOT);
    const disk = await deps.db
      .select({
        recordings: sql<number>`count(*)::int`,
        bytes: sql<number>`coalesce(sum(${recordings.sizeBytes}), 0)::bigint`,
      })
      .from(recordings);
    return reply.code(checks.database && checks.redis && checks.mediaStore ? 200 : 503).send({
      status: checks.database && checks.redis && checks.mediaStore ? 'ok' : 'degraded',
      checks,
      media: { recordings: disk[0]?.recordings ?? 0, totalBytes: Number(disk[0]?.bytes ?? 0) },
    });
  });

  // Queue depth + failed attempts (safe summaries only).
  app.get('/api/ops/processing', { preHandler: [app.requireAuth, requireAdmin] }, async () => {
    const queueDepth = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(processingStages)
      .where(eq(processingStages.status, 'pending'));
    const running = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(processingStages)
      .where(eq(processingStages.status, 'running'));

    const failed = await deps.db
      .select({
        stageId: processingStages.id,
        voiceSessionId: processingStages.voiceSessionId,
        stage: processingStages.stage,
        attempts: processingStages.attemptsCount,
        lastErrorCode: processingStages.lastErrorCode,
        lastErrorSummary: processingStages.lastErrorSummary,
        provider: sql<string>`coalesce(${processingStages.providerSnapshot} ->> 'provider', 'unknown')`,
        model: sql<string>`coalesce(${processingStages.providerSnapshot} ->> 'model', 'unknown')`,
        updatedAt: processingStages.updatedAt,
      })
      .from(processingStages)
      .where(eq(processingStages.status, 'failed'))
      .orderBy(desc(processingStages.updatedAt))
      .limit(50);

    return {
      queueDepth: queueDepth[0]?.count ?? 0,
      running: running[0]?.count ?? 0,
      failed: failed.map((row) => ({
        stageId: row.stageId,
        voiceSessionId: row.voiceSessionId,
        stage: row.stage,
        attempts: row.attempts,
        lastErrorCode: row.lastErrorCode,
        lastErrorSummary: row.lastErrorSummary,
        provider: row.provider,
        model: row.model,
        updatedAt: row.updatedAt.toISOString(),
      })),
    };
  });

  // Controlled retry straight from the ops view.
  app.post(
    '/api/ops/processing/:stageId/retry',
    { preHandler: [app.requireAuth, requireAdmin] },
    async (request, reply) => {
      const { stageId } = request.params as { stageId: string };
      const stageRows = await deps.db
        .select({
          voiceSessionId: processingStages.voiceSessionId,
          workspaceId: processingStages.workspaceId,
          stage: processingStages.stage,
          status: processingStages.status,
        })
        .from(processingStages)
        .where(eq(processingStages.id, stageId))
        .limit(1);
      const stage = stageRows[0];
      if (!stage) throw new AppError(ErrorCode.NotFound, 'Stage not found.');
      if (stage.status !== 'failed') {
        throw new AppError(ErrorCode.Conflict, 'Only failed stages can be retried.');
      }
      const result = await retryStage(deps, stage.voiceSessionId, stage.workspaceId, stage.stage);
      return reply.code(200).send(result);
    },
  );

  /**
   * Audit trail listing for the System Administrator: who did what in which
   * workspace, newest first. Pages and filters run in SQL so the table stays
   * usable as the trail grows; `actions` feeds the filter dropdown.
   */
  app.get('/api/ops/audit-events', { preHandler: [app.requireAuth, requireAdmin] }, async (request) => {
    const query = parseBody(request.query ?? {}, z.object({
      page: z.coerce.number().int().min(1).max(10_000).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
      action: z.string().max(80).optional(),
      q: z.string().max(120).optional(),
      order: z.enum(['asc', 'desc']).default('desc'),
    }));
    const pattern = query.q?.trim() ? `%${query.q.trim()}%` : null;
    const filters = [
      query.action ? eq(auditEvents.action, query.action) : undefined,
      pattern
        ? or(
            ilike(users.email, pattern),
            ilike(users.displayName, pattern),
            ilike(workspaces.name, pattern),
            ilike(auditEvents.summary, pattern),
            ilike(auditEvents.resourceId, pattern),
          )
        : undefined,
    ].filter((filter): filter is NonNullable<typeof filter> => filter !== undefined);

    const rows = await deps.db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        resourceKind: auditEvents.resourceKind,
        resourceId: auditEvents.resourceId,
        summary: auditEvents.summary,
        createdAt: auditEvents.createdAt,
        workspaceId: auditEvents.workspaceId,
        workspaceName: workspaces.name,
        actorUserId: auditEvents.actorUserId,
        actorEmail: users.email,
        actorName: users.displayName,
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorUserId))
      .leftJoin(workspaces, eq(workspaces.id, auditEvents.workspaceId))
      .where(filters.length > 0 ? and(...filters) : undefined)
      .orderBy(
        query.order === 'asc' ? asc(auditEvents.createdAt) : desc(auditEvents.createdAt),
        desc(auditEvents.id),
      )
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const totals = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorUserId))
      .leftJoin(workspaces, eq(workspaces.id, auditEvents.workspaceId))
      .where(filters.length > 0 ? and(...filters) : undefined);

    const actions = await deps.db
      .selectDistinct({ action: auditEvents.action })
      .from(auditEvents)
      .orderBy(asc(auditEvents.action));

    return {
      events: rows.map((row) => ({
        ...row,
        workspaceId: row.workspaceId ?? null,
        workspaceName: row.workspaceName ?? null,
        actorUserId: row.actorUserId ?? null,
        actorEmail: row.actorEmail ?? null,
        actorName: row.actorName ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      total: totals[0]?.count ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      actions: actions.map((entry) => entry.action),
    };
  });

  /**
   * Ops request log: who called what, with which outcome and how long it took.
   * Path-only (the query string can carry tokens), and never bodies. Filtering
   * and paging run in SQL because the table is append-only and pruned.
   */
  app.get('/api/ops/logs', { preHandler: [app.requireAuth, requireAdmin] }, async (request) => {
    const query = parseBody(request.query ?? {}, z.object({
      page: z.coerce.number().int().min(1).max(10_000).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
      order: z.enum(['asc', 'desc']).default('desc'),
      level: z.enum(['info', 'warn', 'error']).optional(),
      method: z.string().max(12).optional(),
      status: z.enum(['2xx', '3xx', '4xx', '5xx']).optional(),
      path: z.string().max(200).optional(),
      errorCode: z.string().max(80).optional(),
      workspaceId: z.uuid().optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      q: z.string().max(120).optional(),
    }));
    const pattern = query.q?.trim() ? `%${query.q.trim()}%` : null;
    const statusRange =
      query.status === '2xx' ? [200, 300]
      : query.status === '3xx' ? [300, 400]
      : query.status === '4xx' ? [400, 500]
      : query.status === '5xx' ? [500, 600]
      : null;
    const filters = [
      query.level ? eq(requestLogs.level, query.level) : undefined,
      query.method ? eq(requestLogs.method, query.method.toUpperCase()) : undefined,
      statusRange
        ? and(
            sql`${requestLogs.statusCode} >= ${statusRange[0]}`,
            sql`${requestLogs.statusCode} < ${statusRange[1]}`,
          )
        : undefined,
      query.path?.trim() ? ilike(requestLogs.path, `${query.path.trim()}%`) : undefined,
      query.errorCode ? eq(requestLogs.errorCode, query.errorCode) : undefined,
      query.workspaceId ? eq(requestLogs.workspaceId, query.workspaceId) : undefined,
      query.from ? sql`${requestLogs.createdAt} >= ${new Date(query.from)}` : undefined,
      query.to ? sql`${requestLogs.createdAt} <= ${new Date(query.to)}` : undefined,
      pattern
        ? or(
            ilike(requestLogs.path, pattern),
            ilike(requestLogs.requestId, pattern),
            ilike(requestLogs.actorEmail, pattern),
            ilike(requestLogs.message, pattern),
          )
        : undefined,
    ].filter((filter): filter is NonNullable<typeof filter> => filter !== undefined);
    const where = filters.length > 0 ? and(...filters) : undefined;

    const rows = await deps.db
      .select({
        id: requestLogs.id,
        level: requestLogs.level,
        method: requestLogs.method,
        path: requestLogs.path,
        statusCode: requestLogs.statusCode,
        durationMs: requestLogs.durationMs,
        requestId: requestLogs.requestId,
        actorUserId: requestLogs.actorUserId,
        actorEmail: requestLogs.actorEmail,
        workspaceId: requestLogs.workspaceId,
        workspaceName: workspaces.name,
        errorCode: requestLogs.errorCode,
        message: requestLogs.message,
        createdAt: requestLogs.createdAt,
      })
      .from(requestLogs)
      .leftJoin(workspaces, eq(workspaces.id, requestLogs.workspaceId))
      .where(where)
      .orderBy(
        query.order === 'asc' ? asc(requestLogs.createdAt) : desc(requestLogs.createdAt),
        desc(requestLogs.id),
      )
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const totals = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(requestLogs)
      .where(where);

    const errorCodes = await deps.db
      .selectDistinct({ errorCode: requestLogs.errorCode })
      .from(requestLogs)
      .where(isNotNull(requestLogs.errorCode))
      .orderBy(asc(requestLogs.errorCode));

    const workspaceOptions = await deps.db
      .select({ id: workspaces.id, name: workspaces.name })
      .from(workspaces)
      .orderBy(asc(workspaces.name));

    return {
      logs: rows.map((row) => ({
        ...row,
        actorEmail: row.actorEmail ?? null,
        workspaceId: row.workspaceId ?? null,
        workspaceName: row.workspaceName ?? null,
        errorCode: row.errorCode ?? null,
        message: row.message ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      total: totals[0]?.count ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      errorCodes: errorCodes.map((entry) => entry.errorCode).filter((code): code is string => code !== null),
      workspaces: workspaceOptions,
    };
  });

  /**
   * Provider/stage failures: the durable record of what was attempted with
   * which provider and how it ended. This is the log that explains a session
   * stuck on a provider, without reading container output.
   */
  app.get('/api/ops/failures', { preHandler: [app.requireAuth, requireAdmin] }, async (request) => {
    const query = parseBody(request.query ?? {}, z.object({
      page: z.coerce.number().int().min(1).max(10_000).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
      order: z.enum(['asc', 'desc']).default('desc'),
      stage: z.enum(['transcription', 'summary']).optional(),
      provider: z.string().max(60).optional(),
      errorCode: z.string().max(80).optional(),
      workspaceId: z.uuid().optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      q: z.string().max(120).optional(),
    }));
    const pattern = query.q?.trim() ? `%${query.q.trim()}%` : null;
    const filters = [
      eq(processingAttempts.status, 'failed'),
      query.stage ? eq(processingStages.stage, query.stage) : undefined,
      query.provider ? eq(processingAttempts.provider, query.provider) : undefined,
      query.errorCode ? eq(processingAttempts.errorCode, query.errorCode) : undefined,
      query.workspaceId ? eq(processingStages.workspaceId, query.workspaceId) : undefined,
      query.from ? sql`${processingAttempts.finishedAt} >= ${new Date(query.from)}` : undefined,
      query.to ? sql`${processingAttempts.finishedAt} <= ${new Date(query.to)}` : undefined,
      pattern
        ? or(
            ilike(voiceSessions.title, pattern),
            ilike(processingAttempts.errorSummary, pattern),
            ilike(processingAttempts.errorCode, pattern),
          )
        : undefined,
    ].filter((filter): filter is NonNullable<typeof filter> => filter !== undefined);
    const where = and(...filters);

    const rows = await deps.db
      .select({
        id: processingAttempts.id,
        stage: processingStages.stage,
        attemptNumber: processingAttempts.attemptNumber,
        provider: processingAttempts.provider,
        model: processingAttempts.model,
        errorCode: processingAttempts.errorCode,
        errorSummary: processingAttempts.errorSummary,
        finishedAt: processingAttempts.finishedAt,
        voiceSessionId: processingStages.voiceSessionId,
        sessionTitle: voiceSessions.title,
        workspaceId: processingStages.workspaceId,
        workspaceName: workspaces.name,
      })
      .from(processingAttempts)
      .innerJoin(processingStages, eq(processingStages.id, processingAttempts.stageId))
      .innerJoin(voiceSessions, eq(voiceSessions.id, processingStages.voiceSessionId))
      .leftJoin(workspaces, eq(workspaces.id, processingStages.workspaceId))
      .where(where)
      .orderBy(
        query.order === 'asc'
          ? asc(sql`coalesce(${processingAttempts.finishedAt}, ${processingAttempts.startedAt})`)
          : desc(sql`coalesce(${processingAttempts.finishedAt}, ${processingAttempts.startedAt})`),
        desc(processingAttempts.id),
      )
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const totals = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(processingAttempts)
      .innerJoin(processingStages, eq(processingStages.id, processingAttempts.stageId))
      .innerJoin(voiceSessions, eq(voiceSessions.id, processingStages.voiceSessionId))
      .where(where);

    const errorCodes = await deps.db
      .selectDistinct({ errorCode: processingAttempts.errorCode })
      .from(processingAttempts)
      .where(and(eq(processingAttempts.status, 'failed'), isNotNull(processingAttempts.errorCode)))
      .orderBy(asc(processingAttempts.errorCode));

    const providers = await deps.db
      .selectDistinct({ provider: processingAttempts.provider })
      .from(processingAttempts)
      .where(eq(processingAttempts.status, 'failed'))
      .orderBy(asc(processingAttempts.provider));

    return {
      failures: rows.map((row) => ({
        ...row,
        errorCode: row.errorCode ?? null,
        errorSummary: row.errorSummary ?? null,
        finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
        workspaceName: row.workspaceName ?? null,
      })),
      total: totals[0]?.count ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      errorCodes: errorCodes.map((entry) => entry.errorCode).filter((code): code is string => code !== null),
      providers: providers.map((entry) => entry.provider),
    };
  });

  // Usage aggregates per workspace (counts + audio seconds; no content).
  app.get('/api/ops/usage', { preHandler: [app.requireAuth, requireAdmin] }, async () => {
    const sessions = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(voiceSessions);
    const attempts = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(processingAttempts);
    const audio = await deps.db
      .select({
        seconds: sql<number>`coalesce(sum(${recordings.durationMs}), 0)::bigint / 1000`,
      })
      .from(recordings);
    return {
      voiceSessions: sessions[0]?.count ?? 0,
      processingAttempts: attempts[0]?.count ?? 0,
      audioSeconds: Number(audio[0]?.seconds ?? 0),
    };
  });
}

