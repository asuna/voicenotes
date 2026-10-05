import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('users_email_key').on(table.email)],
);

export const authMethodEnum = pgEnum('auth_method', ['password']);

export const authIdentities = pgTable(
  'auth_identities',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    method: authMethodEnum('method').notNull(),
    identifier: text('identifier').notNull(),
    secretHash: text('secret_hash').notNull(),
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
  (table) => [index('workspaces_created_by_idx').on(table.createdBy)],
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
export const capabilityEnum = pgEnum('provider_capability', ['transcription', 'summary']);

/**
 * Capability-specific provider configuration. `configKey` is 'instance' for
 * instance defaults or the workspace id for workspace overrides; credentials
 * are stored only as AEAD ciphertext.
 */
export const providerConfigs = pgTable(
  'provider_configs',
  {
    id: uuid('id').primaryKey(),
    configKey: text('config_key').notNull(),
    scope: configScopeEnum('scope').notNull(),
    capability: capabilityEnum('capability').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    baseUrl: text('base_url'),
    options: jsonb('options').notNull().default({}),
    credentialCiphertext: text('credential_ciphertext'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('provider_configs_key_capability_key').on(table.configKey, table.capability)],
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

export const usersRelations = relations(users, ({ many }) => ({
  identities: many(authIdentities),
  sessions: many(authSessions),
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
