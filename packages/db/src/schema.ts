import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** Singleton row (id = 1) marking one-time instance initialization. */
export const instanceSettings = pgTable('instance_settings', {
  id: integer('id').primaryKey(),
  initializedAt: timestamp('initialized_at', { withTimezone: true }).notNull().defaultNow(),
  registrationEnabled: boolean('registration_enabled').notNull().default(false),
  /**
   * Google sign-in. `null` means "on exactly when credentials resolve", so an
   * operator can supply credentials purely through the environment and the
   * login button appears without an administrator saving anything.
   */
  googleOAuthEnabled: boolean('google_oauth_enabled'),
  googleClientId: text('google_client_id'),
  /** AES-256-GCM ciphertext of the OAuth client secret; null when unset. */
  googleClientSecretCiphertext: text('google_client_secret_ciphertext'),
  /**
   * Opt-in provider diagnostics: one log line per provider call, carrying a
   * redacted excerpt of a failure body. `null` follows VN_DEBUG_PROVIDER, so an
   * operator can still enable it purely from the environment.
   */
  providerDebugEnabled: boolean('provider_debug_enabled'),
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    locale: text('locale').notNull().default('zh'),
    isSystemAdmin: boolean('is_system_admin').notNull().default(false),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    /** Non-null once TOTP MFA enrollment is confirmed. */
    mfaEnabledAt: timestamp('mfa_enabled_at', { withTimezone: true }),
    /** AES-256-GCM ciphertext of the active TOTP shared secret. */
    mfaTotpSecretCiphertext: text('mfa_totp_secret_ciphertext'),
    /** Short-lived enrollment secret until the first valid code confirms it. */
    mfaPendingSecretCiphertext: text('mfa_pending_secret_ciphertext'),
    mfaPendingExpiresAt: timestamp('mfa_pending_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('users_email_key').on(table.email)],
);

/**
 * `google` identities are keyed by the provider subject (`sub`), not the email:
 * a Google account can change its address without becoming a different person.
 */
export const authMethodEnum = pgEnum('auth_method', ['password', 'google']);

export const authIdentities = pgTable(
  'auth_identities',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    method: authMethodEnum('method').notNull(),
    identifier: text('identifier').notNull(),
    /** Argon2id hash for `password`; null for provider identities. */
    secretHash: text('secret_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('auth_identities_method_identifier_key').on(table.method, table.identifier)],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    purpose: text('purpose').notNull().default('browser'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    idleExpiresAt: timestamp('idle_expires_at', { withTimezone: true }).notNull(),
    absoluteExpiresAt: timestamp('absolute_expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
  },
  (table) => [
    uniqueIndex('auth_sessions_token_hash_key').on(table.tokenHash),
    index('auth_sessions_user_id_idx').on(table.userId),
  ],
);


/** One-time MFA recovery codes, stored only as SHA-256 hashes. */
export const mfaRecoveryCodes = pgTable(
  'mfa_recovery_codes',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('mfa_recovery_codes_user_code_key').on(table.userId, table.codeHash),
    index('mfa_recovery_codes_user_idx').on(table.userId),
  ],
);

/** `read` tokens may only issue safe requests; `full` tokens act as the user. */
export const apiTokenScopeEnum = pgEnum('api_token_scope', ['read', 'full']);

/**
 * Personal API tokens: the non-browser way to act as a user. Only the SHA-256
 * hash of the secret is stored; `tokenPrefix` is the readable head of the raw
 * secret, so the owner can tell tokens apart without holding the secret.
 */
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    scope: apiTokenScopeEnum('scope').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    /** Null never expires. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
  },
  (table) => [
    uniqueIndex('api_tokens_token_hash_key').on(table.tokenHash),
    index('api_tokens_user_id_idx').on(table.userId),
  ],
);

export const workspaceKindEnum = pgEnum('workspace_kind', ['personal', 'team']);
export const membershipRoleEnum = pgEnum('membership_role', ['owner', 'admin', 'member']);

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid('id').primaryKey(),
    kind: workspaceKindEnum('kind').notNull(),
    name: text('name').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('workspaces_created_by_idx').on(table.createdBy),
    uniqueIndex('workspaces_personal_owner_key').on(table.createdBy).where(sql`kind = 'personal'`),
  ],
);

export const workspaceMemberships = pgTable(
  'workspace_memberships',
  {
    id: uuid('id').primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: membershipRoleEnum('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('workspace_memberships_workspace_user_key').on(table.workspaceId, table.userId),
    // A workspace has at most one owner; personal workspaces are owner-only in the MVP.
    uniqueIndex('workspace_memberships_single_owner_key')
      .on(table.workspaceId)
      .where(sql`role = 'owner'`),
  ],
);

export const configScopeEnum = pgEnum('provider_config_scope', ['instance', 'workspace']);
export const capabilityEnum = pgEnum('provider_capability', ['transcription', 'summary', 'embedding']);

/**
 * Capability-specific provider configuration. `configKey` is 'instance' for
 * instance defaults or the workspace id for workspace overrides; `role` splits
 * the primary provider from the transcription fallback it retries onto; and
 * credentials are stored only as AEAD ciphertext.
 */
export const providerConfigs = pgTable(
  'provider_configs',
  {
    id: uuid('id').primaryKey(),
    configKey: text('config_key').notNull(),
    scope: configScopeEnum('scope').notNull(),
    capability: capabilityEnum('capability').notNull(),
    role: text('role').notNull().default('primary'),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    baseUrl: text('base_url'),
    options: jsonb('options').notNull().default({}),
    credentialCiphertext: text('credential_ciphertext'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('provider_configs_key_capability_role_key').on(table.configKey, table.capability, table.role),
  ],
);

export const speakerModeEnum = pgEnum('speaker_mode', ['auto', 'on', 'off']);

export const voiceSessions = pgTable(
  'voice_sessions',
  {
    id: uuid('id').primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    modelSuggestedTitle: text('model_suggested_title'),
    titleEditedAt: timestamp('title_edited_at', { withTimezone: true }),
    transcriptLanguage: text('transcript_language').notNull().default('auto'),
    speakerMode: speakerModeEnum('speaker_mode').notNull().default('auto'),
    expectedSpeakers: integer('expected_speakers'),
    noteLanguage: text('note_language'),
    autoNote: boolean('auto_note').notNull().default(true),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    purgeAfter: timestamp('purge_after', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('voice_sessions_workspace_created_idx').on(table.workspaceId, table.createdAt),
    index('voice_sessions_recycle_idx').on(table.workspaceId, table.deletedAt),
  ],
);

export const recordings = pgTable(
  'recordings',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull(),
    audioDerivativeKey: text('audio_derivative_key'),
    originalFilename: text('original_filename').notNull(),
    mediaFormat: text('media_format').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    durationMs: integer('duration_ms').notNull(),
    checksumSha256: text('checksum_sha256').notNull(),
    probe: jsonb('probe').notNull().default({}),
    retentionExpiresAt: timestamp('retention_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('recordings_voice_session_key').on(table.voiceSessionId),
    index('recordings_workspace_idx').on(table.workspaceId),
  ],
);

export const uploadSessionStatusEnum = pgEnum('upload_session_status', [
  'open',
  'completed',
  'cancelled',
  'expired',
]);

export const uploadSessions = pgTable(
  'upload_sessions',
  {
    id: uuid('id').primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull(),
    originalFilename: text('original_filename').notNull(),
    declaredSizeBytes: bigint('declared_size_bytes', { mode: 'number' }),
    status: uploadSessionStatusEnum('status').notNull().default('open'),
    chunkSize: integer('chunk_size').notNull(),
    checksumSha256: text('checksum_sha256'),
    options: jsonb('options').notNull().default({}),
    completedVoiceSessionId: uuid('completed_voice_session_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('upload_sessions_workspace_idx').on(table.workspaceId, table.createdAt),
    index('upload_sessions_expiry_idx').on(table.status, table.expiresAt),
  ],
);

export const stageKindEnum = pgEnum('processing_stage_kind', ['transcription', 'summary']);
export const stagePurposeEnum = pgEnum('processing_stage_purpose', ['current', 'preview']);
export const stageStatusEnum = pgEnum('processing_stage_status', [
  'pending',
  'running',
  'succeeded',
  'failed',
  'cancelled',
]);
export const attemptStatusEnum = pgEnum('processing_attempt_status', [
  'running',
  'succeeded',
  'failed',
  'superseded',
]);

/**
 * One independently retryable stage per kind per voice session. Stages are the
 * recovery source of truth; the queue only carries hints.
 */
export const processingStages = pgTable(
  'processing_stages',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    stage: stageKindEnum('stage').notNull(),
    purpose: stagePurposeEnum('purpose').notNull().default('current'),
    status: stageStatusEnum('status').notNull().default('pending'),
    attemptsCount: integer('attempts_count').notNull().default(0),
    /** Consecutive failures in the current run; drives the primary→fallback
     * switch and resets whenever a manual retry starts the run over. */
    failureCount: integer('failure_count').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    lastErrorSummary: text('last_error_summary'),
    providerSnapshot: jsonb('provider_snapshot').notNull().default({}),
    cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('processing_stages_session_kind_key').on(
      table.voiceSessionId,
      table.stage,
      table.purpose,
    ),
    index('processing_stages_status_idx').on(table.status, table.updatedAt),
  ],
);

export const processingAttempts = pgTable(
  'processing_attempts',
  {
    id: uuid('id').primaryKey(),
    stageId: uuid('stage_id')
      .notNull()
      .references(() => processingStages.id, { onDelete: 'cascade' }),
    attemptNumber: integer('attempt_number').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    status: attemptStatusEnum('status').notNull().default('running'),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    baseUrl: text('base_url'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }).notNull(),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }).notNull().defaultNow(),
    externalRequestId: text('external_request_id'),
    errorCode: text('error_code'),
    errorSummary: text('error_summary'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('processing_attempts_idempotency_key').on(table.idempotencyKey),
    index('processing_attempts_stage_idx').on(table.stageId, table.attemptNumber),
  ],
);

export const transcripts = pgTable(
  'transcripts',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    language: text('language').notNull(),
    revision: integer('revision').notNull().default(1),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('transcripts_voice_session_key').on(table.voiceSessionId)],
);

export const speakers = pgTable(
  'speakers',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    providerLabel: text('provider_label').notNull(),
    displayName: text('display_name'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('speakers_session_provider_label_key').on(table.voiceSessionId, table.providerLabel),
  ],
);

export const transcriptSegments = pgTable(
  'transcript_segments',
  {
    id: uuid('id').primaryKey(),
    transcriptId: uuid('transcript_id')
      .notNull()
      .references(() => transcripts.id, { onDelete: 'cascade' }),
    speakerId: uuid('speaker_id').references(() => speakers.id, { onDelete: 'set null' }),
    seq: integer('seq').notNull(),
    startMs: integer('start_ms').notNull(),
    endMs: integer('end_ms').notNull(),
    text: text('text').notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('transcript_segments_transcript_seq_idx').on(table.transcriptId, table.seq)],
);

/** One current note per voice session; structured JSON is the authority. */
export const notes = pgTable(
  'notes',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    blocks: jsonb('blocks').notNull().default([]),
    markdown: text('markdown').notNull().default(''),
    plaintext: text('plaintext').notNull().default(''),
    generatedFromTranscriptRevision: integer('generated_from_transcript_revision'),
    provider: text('provider'),
    model: text('model'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('notes_voice_session_key').on(table.voiceSessionId)],
);

export const previewStatusEnum = pgEnum('note_preview_status', [
  'generating',
  'ready',
  'accepted',
  'rejected',
  'expired',
]);

/**
 * Candidate note produced for comparison. At most one unprocessed preview per
 * voice session; acceptance replaces the current note atomically.
 */
export const notePreviews = pgTable(
  'note_previews',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    stageId: uuid('stage_id').references(() => processingStages.id, { onDelete: 'set null' }),
    status: previewStatusEnum('status').notNull().default('generating'),
    candidateTitle: text('candidate_title'),
    candidateBlocks: jsonb('candidate_blocks'),
    candidateMarkdown: text('candidate_markdown'),
    sourceTranscriptRevision: integer('source_transcript_revision'),
    provider: text('provider'),
    model: text('model'),
    suggestedSessionTitle: text('suggested_session_title'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    index('note_previews_session_status_idx').on(table.voiceSessionId, table.status),
    index('note_previews_processed_idx').on(table.status, table.processedAt),
  ],
);

/**
 * Mind map generated alongside the note by the summary stage from the full
 * transcript. One row per voice session; regeneration bumps the revision.
 */
export const mindMaps = pgTable(
  'mind_maps',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    root: jsonb('root').notNull(),
    revision: integer('revision').notNull().default(1),
    generatedFromTranscriptRevision: integer('generated_from_transcript_revision'),
    provider: text('provider').notNull().default(''),
    model: text('model').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('mind_maps_session_key').on(table.voiceSessionId),
    index('mind_maps_workspace_idx').on(table.workspaceId),
  ],
);

/**
 * Poster content for the shareable summary-card image, generated alongside the
 * note by the summary stage from the full transcript. One row per voice
 * session; regeneration bumps the revision. The image itself is rendered
 * client-side from `poster`, so only the structured content is stored.
 */
export const imageSummaries = pgTable(
  'image_summaries',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    poster: jsonb('poster').notNull(),
    revision: integer('revision').notNull().default(1),
    generatedFromTranscriptRevision: integer('generated_from_transcript_revision'),
    provider: text('provider').notNull().default(''),
    model: text('model').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('image_summaries_session_key').on(table.voiceSessionId),
    index('image_summaries_workspace_idx').on(table.workspaceId),
  ],
);

export const artifactKindEnum = pgEnum('artifact_kind', [
  'transcript',
  'note',
  'mindmap',
  'imgsummary',
]);

/**
 * Immutable snapshots of the four generated artifacts, one row per write of
 * that artifact. `revision` is the snapshot sequence per (session, kind) — not
 * the artifact's own version — so the list stays ordered however the artifact
 * counts. Writes prune to the newest `MAX_VERSIONS_PER_ARTIFACT`; see
 * `modules/versions/version.service.ts`.
 *
 * `payload` holds exactly what a restore needs:
 *   transcript → { language, segments: [{ id, speakerId, speakerName, startMs, endMs, text }] }
 *   note       → { title, blocks }
 *   mindmap    → { root }
 *   imgsummary → { headline, sections }
 */
export const artifactVersions = pgTable(
  'artifact_versions',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    kind: artifactKindEnum('kind').notNull(),
    revision: integer('revision').notNull(),
    /** Why this snapshot exists: transcribed | edited | generated | accepted | restored | retried. */
    source: text('source').notNull(),
    payload: jsonb('payload').notNull(),
    provider: text('provider'),
    model: text('model'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('artifact_versions_revision_key').on(table.voiceSessionId, table.kind, table.revision),
    index('artifact_versions_workspace_idx').on(table.workspaceId),
  ],
);
export const tags = pgTable(
  'tags',
  {
    id: uuid('id').primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('tags_workspace_name_key').on(table.workspaceId, table.name)],
);

export const voiceSessionTags = pgTable(
  'voice_session_tags',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('voice_session_tags_pair_key').on(table.voiceSessionId, table.tagId),
    index('voice_session_tags_tag_idx').on(table.tagId),
  ],
);

/**
 * Rebuildable search projection. Never authoritative: content tables remain
 * the source of truth and a full rebuild can regenerate every row.
 */
export const voiceSessionSearch = pgTable(
  'voice_session_search',
  {
    voiceSessionId: uuid('voice_session_id')
      .primaryKey()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    transcriptText: text('transcript_text').notNull().default(''),
    noteText: text('note_text').notNull().default(''),
    searchText: text('search_text').notNull().default(''),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('voice_session_search_workspace_idx').on(table.workspaceId)],
);

export const shares = pgTable(
  'shares',
  {
    id: uuid('id').primaryKey(),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    /** AES-GCM ciphertext of the raw URL token, so the owner can copy the link
     *  again later. Present only for shares created since links became
     *  re-displayable; validation never reads it (that uses tokenHash). */
    tokenCipher: text('token_cipher'),
    passwordHash: text('password_hash'),
    includeTranscript: boolean('include_transcript').notNull().default(false),
    includeAudio: boolean('include_audio').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastAccessAt: timestamp('last_access_at', { withTimezone: true }),
    accessCount: integer('access_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('shares_token_hash_key').on(table.tokenHash),
    index('shares_session_idx').on(table.voiceSessionId),
  ],
);

export const notificationKindEnum = pgEnum('notification_kind', [
  'transcription_failed',
  'note_failed',
  'recording_expiring',
  'export_done',
]);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    kind: notificationKindEnum('kind').notNull(),
    /** Stable dedupe key: retrying a stage never duplicates a notification. */
    dedupeKey: text('dedupe_key').notNull(),
    resourceVoiceSessionId: uuid('resource_voice_session_id').references(() => voiceSessions.id, {
      onDelete: 'cascade',
    }),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('notifications_dedupe_key').on(table.dedupeKey),
    index('notifications_user_idx').on(table.userId, table.createdAt),
  ],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey(),
    workspaceId: uuid('workspace_id'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    resourceKind: text('resource_kind').notNull(),
    resourceId: text('resource_id').notNull(),
    /** Safe outcome summary; content and secrets never land here. */
    summary: text('summary').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_events_created_idx').on(table.createdAt)],
);
/**
 * Ops request log (instance administrator only). One row per API request that
 * reached a handler: method, path, status, latency and the stable error code —
 * never request bodies, credentials or note/transcript content. Pruned by the
 * worker after the retention window.
 */
export const requestLogs = pgTable(
  'request_logs',
  {
    id: uuid('id').primaryKey(),
    level: text('level').notNull(),
    method: text('method').notNull(),
    /** Path only: the query string can carry tokens and one-time links. */
    path: text('path').notNull(),
    statusCode: integer('status_code').notNull(),
    durationMs: integer('duration_ms').notNull(),
    requestId: text('request_id').notNull(),
    actorUserId: uuid('actor_user_id'),
    actorEmail: text('actor_email'),
    workspaceId: uuid('workspace_id'),
    errorCode: text('error_code'),
    message: text('message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('request_logs_created_idx').on(table.createdAt),
    index('request_logs_level_idx').on(table.level, table.createdAt),
    index('request_logs_status_idx').on(table.statusCode, table.createdAt),
    index('request_logs_workspace_idx').on(table.workspaceId, table.createdAt),
  ],
);

/**
 * Per-workspace transcription tuning. One row per workspace; `hotwords` is a
 * newline-separated term list biased into providers that support vocabulary
 * prompting (OpenAI-compatible `prompt`).
 */
export const workspaceSettings = pgTable('workspace_settings', {
  workspaceId: uuid('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  hotwords: text('hotwords').notNull().default(''),
  /**
   * Knowledge-base retrieval for workspace Ask AI: keyword over the search
   * projection (default, no extra infrastructure) or vector over ask_chunks
   * (requires the pgvector extension and an embedding provider).
   */
  askRetrievalMode: text('ask_retrieval_mode').notNull().default('keyword'),
  /**
   * Embedding provider/model that produced the current vector index. A change
   * drops all chunks so results never mix two vector spaces; the next ask
   * rebuilds the index with the new model.
   */
  askEmbeddingKey: text('ask_embedding_key').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * pgvector column. The extension is optional: the migration creates this table
 * only when `vector` is available, so keyword-mode instances on a stock
 * PostgreSQL image keep working (vector mode then reports `vector_unavailable`).
 */
const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector';
  },
  toDriver(value) {
    return `[${value.join(',')}]`;
  },
  fromDriver(value) {
    return JSON.parse(value as string) as number[];
  },
});

/**
 * Retrieval chunks for workspace Ask AI in vector mode. One row per note or
 * transcript window, embedded through the workspace's effective embedding
 * provider. `fingerprint` covers the source revision plus the embedding
 * provider/model, so a changed transcript, note or model rebuilds the chunks.
 */
export const askChunks = pgTable(
  'ask_chunks',
  {
    id: uuid('id').primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    voiceSessionId: uuid('voice_session_id')
      .notNull()
      .references(() => voiceSessions.id, { onDelete: 'cascade' }),
    sourceKind: text('source_kind').notNull(),
    ord: integer('ord').notNull(),
    text: text('text').notNull(),
    startMs: integer('start_ms'),
    endMs: integer('end_ms'),
    fingerprint: text('fingerprint').notNull(),
    embedding: vector('embedding').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('ask_chunks_workspace_idx').on(table.workspaceId),
    uniqueIndex('ask_chunks_session_source_ord_key').on(
      table.voiceSessionId,
      table.sourceKind,
      table.ord,
    ),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  identities: many(authIdentities),
  sessions: many(authSessions),
  apiTokens: many(apiTokens),
  memberships: many(workspaceMemberships),
}));

export const workspacesRelations = relations(workspaces, ({ many }) => ({
  memberships: many(workspaceMemberships),
}));

export const workspaceMembershipsRelations = relations(workspaceMemberships, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [workspaceMemberships.workspaceId],
    references: [workspaces.id],
  }),
  user: one(users, { fields: [workspaceMemberships.userId], references: [users.id] }),
}));
