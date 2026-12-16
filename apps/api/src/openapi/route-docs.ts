/**
 * Documentation for the HTTP API, keyed by the real route (`GET /api/sessions`).
 *
 * The OpenAPI document is assembled from Fastify's own route table, so a route
 * that exists always appears in the reference. This file adds the parts Fastify
 * cannot know: the sidebar tag, a summary, and — for the flows an integrator
 * actually calls — request and response schemas. `test/openapi.test.ts` fails
 * when a registered route has no entry here, so the reference cannot silently
 * drift behind the code.
 *
 * Schemas are plain JSON Schema objects in the shape @fastify/swagger reads
 * (`body`, `querystring`, `params`, `response`); they feed the document only and
 * never touch Fastify's own validation — routes keep validating with zod.
 */

type JsonSchema = Record<string, unknown>;

export interface RouteDoc {
  tag: string;
  summary: string;
  description?: string;
  params?: JsonSchema;
  query?: JsonSchema;
  /** JSON request body. Multipart routes document their parts in `description`. */
  body?: JsonSchema;
  /** Request content type, e.g. `multipart/form-data` for the upload. */
  consumes?: string[];
  /** Response content type for the download endpoints. */
  produces?: string[];
  /** Status code → response schema (with an OpenAPI `description`). */
  response?: Record<number, JsonSchema>;
}

export const API_TAGS: Array<{ name: string; description: string }> = [
  { name: 'Health', description: 'Liveness and readiness probes for operators.' },
  {
    name: 'Auth',
    description:
      'Instance bootstrap and the session cookie every other call rides on. Sign in, then send `vn_session`; state-changing calls also need the `x-csrf-token` header (double-submit of the `vn_csrf` cookie).',
  },
  { name: 'Sessions', description: 'Voice Sessions: list, filter, rename, move and delete.' },
  { name: 'Uploads', description: 'Streaming media upload and its resumable session.' },
  { name: 'Transcripts', description: 'Transcript revisions, speaker names and retranscription.' },
  { name: 'Notes', description: 'Notes, note previews, summary regeneration and mind maps.' },
  { name: 'Shares', description: 'Read-only share links with optional password and expiry.' },
  { name: 'Exports', description: 'Download the saved note and transcript as files.' },
  { name: 'Media', description: 'Streaming the recording and freeing its bytes.' },
  { name: 'Versions', description: 'Snapshot history of the transcript, note and mind map.' },
  { name: 'Tags', description: 'Workspace vocabulary and the tags on a session.' },
  { name: 'Workspaces', description: 'Team workspaces, members, terms and retention.' },
  { name: 'Notifications', description: 'In-app notifications for failed or expiring work.' },
  { name: 'Providers', description: 'Transcription and summary provider configuration.' },
  { name: 'Settings', description: 'Workspace-level settings outside provider configs.' },
  { name: 'Ask', description: 'Grounded question answering over one transcript or the whole workspace.' },
  { name: 'Tokens', description: 'Personal API tokens for non-browser clients.' },
  { name: 'Ops', description: 'System Administrator surfaces: users, policy and health.' },
];

const error: JsonSchema = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Stable machine code, e.g. `csrf_invalid`.' },
        message: { type: 'string' },
        details: { type: 'object', additionalProperties: true },
        requestId: { type: 'string' },
      },
      required: ['code', 'message'],
    },
  },
  required: ['error'],
};

function failure(description: string): JsonSchema {
  return { ...error, description };
}

const ok: JsonSchema = { description: 'Success.' };
const accepted: JsonSchema = { type: 'object', description: 'Queued for background processing.', properties: { queued: { type: 'boolean' } } };
const noContent: JsonSchema = { description: 'Nothing to return.' };
const sessionId = {
  type: 'object',
  properties: { id: { type: 'string', format: 'uuid' } },
  required: ['id'],
};
const sessionParams: JsonSchema = sessionId;

const notFound = failure('The workspace does not own that resource.');
const unauthorized = failure('Sign in required.');
const forbidden = failure('The role does not allow this action.');
const conflict = failure('Conflicting state, e.g. a stale revision.');
const validation = failure('The request body or query is invalid.');

export const ROUTE_DOCS: Record<string, RouteDoc> = {
  // ---------------------------------------------------------------- Health
  'GET /health/live': { tag: 'Health', summary: 'Liveness probe', description: 'Answers while the process can serve requests.' },
  'GET /health/ready': {
    tag: 'Health',
    summary: 'Readiness probe',
    description: 'Checks PostgreSQL, Redis and the media root. `503` when any dependency is unavailable.',
  },

  // ------------------------------------------------------------------ Auth
  'GET /api/instance/status': {
    tag: 'Auth',
    summary: 'Is the instance initialized?',
    description:
      'Public. The only call an uninitialized instance answers besides `/api/instance/init` and health. `googleOAuthEnabled` lets the login page decide whether to offer Google sign-in.',
    response: {
      200: {
        type: 'object',
        properties: {
          initialized: { type: 'boolean' },
          registrationEnabled: { type: 'boolean' },
          googleOAuthEnabled: { type: 'boolean' },
        },
      },
    },
  },
  'POST /api/instance/init': {
    tag: 'Auth',
    summary: 'Create the first System Administrator',
    description:
      'Public, one-shot. Creates the user, their Personal Workspace, the owner Membership and the System Administrator flag in one transaction, then signs them in.',
    body: {
      type: 'object',
      required: ['displayName', 'email', 'password'],
      properties: {
        displayName: { type: 'string', maxLength: 80 },
        email: { type: 'string', format: 'email' },
        password: { type: 'string', minLength: 12 },
        locale: { type: 'string', enum: ['zh', 'en'] },
      },
    },
    response: { 201: ok, 409: failure('The instance is already initialized.'), 400: validation },
  },
  'POST /api/auth/login': {
    tag: 'Auth',
    summary: 'Sign in',
    description: 'Sets the `vn_session` cookie. Rate limited per client.',
    body: {
      type: 'object',
      required: ['email', 'password'],
      properties: { email: { type: 'string', format: 'email' }, password: { type: 'string' } },
    },
    response: { 200: ok, 401: failure('Wrong email or password.'), 429: failure('Too many attempts.') },
  },
  'POST /api/auth/login/mfa': {
    tag: 'Auth',
    summary: 'Complete MFA sign-in',
    description:
      'Verifies a 6-digit TOTP code or a one-time recovery code for the short-lived challenge returned by password sign-in, then sets the `vn_session` cookie.',
    body: {
      type: 'object',
      required: ['challengeToken', 'code'],
      properties: {
        challengeToken: { type: 'string' },
        code: { type: 'string', description: 'TOTP code or recovery code.' },
      },
    },
    response: { 200: ok, 401: failure('Invalid verification code or expired challenge.'), 429: failure('Too many attempts.') },
  },
  'POST /api/auth/logout': {
    tag: 'Auth',
    summary: 'Sign out',
    description: 'Revokes the current session and clears the cookie.',
    response: { 204: noContent },
  },
  'GET /api/auth/me': {
    tag: 'Auth',
    summary: 'Current session',
    description: 'The signed-in user, the active workspace (from `x-workspace-id` or the `vn_ws` cookie) and every membership.',
    response: {
      200: {
        type: 'object',
        properties: {
          user: { type: 'object', properties: { id: { type: 'string' }, email: { type: 'string' }, displayName: { type: 'string' }, locale: { type: 'string' }, isSystemAdmin: { type: 'boolean' } } },
          workspace: { $ref: '#/components/schemas/Workspace' },
          workspaces: { type: 'array', items: { $ref: '#/components/schemas/Workspace' } },
        },
      },
      401: unauthorized,
    },
  },
  'POST /api/auth/register': {
    tag: 'Auth',
    summary: 'Self-register',
    description: 'Only when a System Administrator has opened public registration. Creates a Personal Workspace.',
    body: {
      type: 'object',
      required: ['displayName', 'email', 'password'],
      properties: {
        displayName: { type: 'string' },
        email: { type: 'string', format: 'email' },
        password: { type: 'string', minLength: 12 },
        locale: { type: 'string', enum: ['zh', 'en'] },
      },
    },
    response: { 201: ok, 403: failure('Public registration is closed.'), 409: failure('Email already in use.') },
  },
  'GET /api/auth/google/start': {
    tag: 'Auth',
    summary: 'Start Google sign-in',
    description:
      'Public browser redirect. Sets the short-lived OAuth state and PKCE cookies and answers `302` to Google. When Google sign-in is not configured, redirects to `/login?error=google_not_configured` instead.',
    response: { 302: { type: 'object', description: 'Redirect to Google or back to the login page.' } },
  },
  'GET /api/auth/google/callback': {
    tag: 'Auth',
    summary: 'Finish Google sign-in',
    description:
      'Public browser redirect from Google. Verifies the state cookie, exchanges the code, and sets `vn_session` before redirecting to `/home`. Failures redirect to `/login?error=<code>` (`google_state_invalid`, `google_exchange_failed`, `google_email_unverified`, `google_registration_disabled`, `google_account_disabled`).',
    query: {
      type: 'object',
      properties: { code: { type: 'string' }, state: { type: 'string' }, error: { type: 'string' } },
    },
    response: { 302: { type: 'object', description: 'Redirect to `/home`, or back to the login page with an error code.' } },
  },


  // ------------------------------------------------------------------ Tokens
  'GET /api/settings/api-tokens': {
    tag: 'Tokens',
    summary: 'List API tokens',
    description:
      'The signed-in user’s live tokens. Revoked and expired tokens are omitted. The secret is never returned — only the readable prefix.',
    response: {
      200: {
        type: 'object',
        properties: { tokens: { type: 'array', items: { $ref: '#/components/schemas/ApiToken' } } },
      },
      401: unauthorized,
    },
  },
  'POST /api/settings/api-tokens': {
    tag: 'Tokens',
    summary: 'Create an API token',
    description:
      'Browser sessions only. Returns the secret once; only its hash is stored. `scope: "read"` restricts the token to safe requests; `scope: "full"` acts as the user. `expiresAt` is optional — omit it for a token that never expires. At most 20 live tokens per user.',
    body: {
      type: 'object',
      required: ['name', 'scope'],
      properties: {
        name: { type: 'string', maxLength: 60, description: 'Shown in the token list; pick something recognisable.' },
        scope: { type: 'string', enum: ['read', 'full'] },
        expiresAt: { type: 'string', format: 'date-time', description: 'Must be in the future.' },
      },
    },
    response: {
      201: {
        type: 'object',
        properties: {
          secret: { type: 'string', description: 'The raw token. Shown once.' },
          apiToken: { $ref: '#/components/schemas/ApiToken' },
        },
      },
      403: failure('A browser session is required.'),
      409: failure('The per-user token limit is reached.'),
      400: validation,
    },
  },
  'POST /api/settings/api-tokens/:id/rotate': {
    tag: 'Tokens',
    summary: 'Rotate an API token',
    description:
      'Browser sessions only. Issues a new secret for the same token and invalidates the old one immediately; name, scope and creation date stay. Omit `expiresAt` to keep the current expiry, send `null` for one that never expires.',
    params: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', format: 'uuid' } },
    },
    body: {
      type: 'object',
      properties: {
        expiresAt: { type: ['string', 'null'], format: 'date-time' },
      },
    },
    response: {
      200: {
        type: 'object',
        properties: {
          secret: { type: 'string', description: 'The new raw token. Shown once.' },
          apiToken: { $ref: '#/components/schemas/ApiToken' },
        },
      },
      403: failure('A browser session is required.'),
      404: failure('No such token belongs to the user.'),
      400: validation,
    },
  },
  'DELETE /api/settings/api-tokens/:id': {
    tag: 'Tokens',
    summary: 'Revoke an API token',
    description:
      'Browser sessions only. Revocation is immediate and permanent: the secret stops authenticating and the token leaves the list.',
    params: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', format: 'uuid' } },
    },
    response: { 204: noContent, 403: failure('A browser session is required.'), 404: notFound },
  },
  // -------------------------------------------------------------- Sessions
  'GET /api/sessions': {
    tag: 'Sessions',
    summary: 'List and search Voice Sessions',
    description: 'Newest first. Recycle-bin and purged sessions are never listed.',
    query: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Matches the title, transcript and note text.' },
        tagId: { type: 'string', format: 'uuid' },
        status: { type: 'string', enum: ['all', 'completed', 'failed', 'processing'] },
        dateFrom: { type: 'string', description: '`YYYY-MM-DD`' },
        dateTo: { type: 'string', description: '`YYYY-MM-DD`' },
      },
    },
    response: {
      200: {
        type: 'object',
        properties: {
          sessions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                status: { type: 'string', description: 'Derived processing status, never stored.' },
                createdAt: { type: 'string', format: 'date-time' },
                durationMs: { type: 'integer', nullable: true },
                speakers: { type: 'array', items: { type: 'object' } },
                tags: { type: 'array', items: { type: 'object' } },
              },
            },
          },
        },
      },
      401: unauthorized,
    },
  },
  'GET /api/sessions/:id': {
    tag: 'Sessions',
    summary: 'One Voice Session',
    description: 'The session with its recording, transcript, note, mind map, shares and stage statuses.',
    params: sessionParams,
    response: { 200: ok, 401: unauthorized, 404: notFound },
  },
  'PATCH /api/sessions/:id': {
    tag: 'Sessions',
    summary: 'Rename a session',
    params: sessionParams,
    body: { type: 'object', required: ['title'], properties: { title: { type: 'string', maxLength: 180 } } },
    response: { 200: ok, 400: validation, 404: notFound },
  },
  'POST /api/sessions/:id/move': {
    tag: 'Sessions',
    summary: 'Move a session to another workspace',
    description: 'Requires membership in both workspaces; the recording and every derived row move with it.',
    params: sessionParams,
    body: { type: 'object', required: ['targetWorkspaceId'], properties: { targetWorkspaceId: { type: 'string', format: 'uuid' } } },
    response: { 200: ok, 403: forbidden, 404: notFound },
  },
  'GET /api/recycle-bin': {
    tag: 'Sessions',
    summary: 'List deleted sessions',
    response: { 200: ok, 401: unauthorized },
  },
  'POST /api/sessions/:id/delete': {
    tag: 'Sessions',
    summary: 'Move a session to the recycle bin',
    params: sessionParams,
    response: { 200: ok, 404: notFound },
  },
  'POST /api/sessions/:id/restore': {
    tag: 'Sessions',
    summary: 'Restore a session from the recycle bin',
    params: sessionParams,
    response: { 200: ok, 404: notFound },
  },
  'POST /api/sessions/:id/purge': {
    tag: 'Sessions',
    summary: 'Permanently delete a session',
    description: 'Deletes rows and media immediately. There is no undo.',
    params: sessionParams,
    response: { 200: ok, 404: notFound },
  },

  // --------------------------------------------------------------- Uploads
  'POST /api/uploads': {
    tag: 'Uploads',
    summary: 'Upload audio or video',
    description:
      '`multipart/form-data` with a `file` part (the media) and an optional `options` part (JSON). The container is sniffed from the bytes, so the extension and MIME type are ignored. Creates the Voice Session and Recording, then queues transcription.',
    consumes: ['multipart/form-data'],
    body: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        options: {
          type: 'object',
          properties: {
            transcriptLanguage: { type: 'string', enum: ['auto', 'zh', 'en'] },
            speakerMode: { type: 'string', enum: ['auto', 'on', 'off'] },
            expectedSpeakers: { type: 'integer', minimum: 1, maximum: 12, nullable: true },
            noteLanguage: { type: 'string', enum: ['zh', 'en'], nullable: true },
            autoNote: { type: 'boolean', description: 'Queue the summary once transcription succeeds.' },
          },
        },
      },
      required: ['file'],
    },
    response: {
      201: {
        type: 'object',
        properties: {
          voiceSessionId: { type: 'string' },
          recordingId: { type: 'string' },
          title: { type: 'string' },
          durationMs: { type: 'integer' },
          sizeBytes: { type: 'integer' },
        },
      },
      400: failure('Unsupported container, corrupt media, or larger/longer than the limits.'),
      401: unauthorized,
      429: failure('Upload rate limit reached.'),
    },
  },
  'POST /api/uploads/sessions': {
    tag: 'Uploads',
    summary: 'Start a resumable upload',
    description:
      'Reserves the bytes for a chunked upload by describing the file first. `PUT …/parts` appends chunks, `POST …/complete` validates the assembled container.',
    body: {
      type: 'object',
      required: ['filename'],
      properties: {
        filename: { type: 'string', maxLength: 255 },
        sizeBytes: { type: 'integer', description: 'Optional; the final size is verified on completion.' },
        options: {
          type: 'object',
          properties: {
            transcriptLanguage: { type: 'string', enum: ['auto', 'zh', 'en'] },
            speakerMode: { type: 'string', enum: ['auto', 'on', 'off'] },
            expectedSpeakers: { type: 'integer', minimum: 1, maximum: 12, nullable: true },
            noteLanguage: { type: 'string', enum: ['zh', 'en'], nullable: true },
            autoNote: { type: 'boolean' },
          },
        },
      },
    },
    response: { 201: ok, 400: validation, 401: unauthorized },
  },
  'PUT /api/uploads/sessions/:id/parts': {
    tag: 'Uploads',
    summary: 'Append a chunk',
    description: 'The body is the raw bytes (`application/octet-stream`); `offset` is where they belong. Re-sending an offset is idempotent.',
    params: sessionParams,
    query: { type: 'object', required: ['offset'], properties: { offset: { type: 'integer', minimum: 0 } } },
    consumes: ['application/octet-stream'],
    response: { 200: ok, 400: failure('Missing offset or empty body.'), 404: notFound },
  },
  'POST /api/uploads/sessions/:id/complete': {
    tag: 'Uploads',
    summary: 'Finish a resumable upload',
    description: 'Assembles and validates the container, creates the Voice Session and queues transcription.',
    params: sessionParams,
    body: {
      type: 'object',
      properties: { checksum: { type: 'string', description: 'Optional SHA-256 hex, verified against the received bytes.' } },
    },
    response: {
      201: ok,
      400: failure('Unsupported container, corrupt media, size/checksum mismatch, or over the limits.'),
      404: notFound,
    },
  },
  'POST /api/uploads/sessions/:id/cancel': {
    tag: 'Uploads',
    summary: 'Abandon a resumable upload',
    description: 'Discards the bytes received so far.',
    params: sessionParams,
    response: { 200: ok, 404: notFound },
  },
  'GET /api/uploads/sessions/:id': {
    tag: 'Uploads',
    summary: 'Upload session state',
    description: 'Where a resumable upload stands: received bytes, expected size and expiry.',
    params: sessionParams,
    response: { 200: ok, 404: notFound },
  },

  // ----------------------------------------------------------------- Media
  'GET /api/sessions/:id/recording': {
    tag: 'Media',
    summary: 'Stream the recording',
    description:
      'Range-capable stream for the player and downloads. A media element cannot send headers, so the workspace comes from the `vn_ws` cookie.',
    params: sessionParams,
    produces: ['application/octet-stream'],
    response: {
      200: { type: 'string', format: 'binary', description: 'The media bytes.' },
      206: { type: 'string', format: 'binary', description: 'The requested byte range.' },
      404: failure('No recording, or it lives in another workspace.'),
    },
  },
  'POST /api/sessions/:id/recording/delete': {
    tag: 'Media',
    summary: 'Delete the recording, keep the text',
    description: 'Frees the media file. Transcript, note and shares stay readable; playback reports a missing recording.',
    params: sessionParams,
    response: { 200: ok, 404: notFound },
  },

  // ----------------------------------------------------------- Transcripts
  'PATCH /api/sessions/:id/transcript': {
    tag: 'Transcripts',
    summary: 'Save transcript segment edits',
    description: 'Compare-and-swap on `expectedRevision`: a stale revision answers `409` instead of overwriting other edits.',
    params: sessionParams,
    body: {
      type: 'object',
      required: ['expectedRevision', 'segments'],
      properties: {
        expectedRevision: { type: 'integer', minimum: 1 },
        segments: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          items: {
            type: 'object',
            required: ['id', 'text'],
            properties: { id: { type: 'string', format: 'uuid' }, text: { type: 'string', maxLength: 10000 } },
          },
        },
      },
    },
    response: { 200: ok, 400: validation, 404: notFound, 409: conflict },
  },
  'PATCH /api/sessions/:id/speakers/:speakerId': {
    tag: 'Transcripts',
    summary: 'Rename a speaker',
    params: {
      type: 'object',
      required: ['id', 'speakerId'],
      properties: { id: { type: 'string', format: 'uuid' }, speakerId: { type: 'string', format: 'uuid' } },
    },
    body: {
      type: 'object',
      required: ['expectedRevision', 'displayName'],
      properties: { expectedRevision: { type: 'integer' }, displayName: { type: 'string', maxLength: 80 } },
    },
    response: { 200: ok, 404: notFound, 409: conflict },
  },
  'POST /api/sessions/:id/transcript/merge': {
    tag: 'Transcripts',
    summary: 'Merge two adjacent segments',
    params: sessionParams,
    body: {
      type: 'object',
      required: ['expectedRevision', 'segmentIds'],
      properties: {
        expectedRevision: { type: 'integer' },
        segmentIds: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', format: 'uuid' } },
      },
    },
    response: { 200: ok, 400: failure('The segments are not adjacent.'), 409: conflict },
  },
  'POST /api/sessions/:id/transcription/retranscribe': {
    tag: 'Transcripts',
    summary: 'Queue a fresh transcription',
    description: 'Uses the provider and terms configured right now. The current transcript stays until the new one succeeds.',
    params: sessionParams,
    response: { 202: accepted, 409: failure('A transcription is already running.') },
  },
  'POST /api/sessions/:id/stages/:stage/retry': {
    tag: 'Transcripts',
    summary: 'Retry a failed stage',
    description: '`stage` is `transcription` or `summary`.',
    params: {
      type: 'object',
      required: ['id', 'stage'],
      properties: { id: { type: 'string', format: 'uuid' }, stage: { type: 'string', enum: ['transcription', 'summary'] } },
    },
    response: { 202: accepted, 409: failure('The stage is not in a retryable state.') },
  },
  'POST /api/sessions/:id/stages/:stage/cancel': {
    tag: 'Transcripts',
    summary: 'Cancel an active stage',
    params: {
      type: 'object',
      required: ['id', 'stage'],
      properties: { id: { type: 'string', format: 'uuid' }, stage: { type: 'string', enum: ['transcription', 'summary'] } },
    },
    response: { 200: ok, 409: conflict },
  },

  // ----------------------------------------------------------------- Notes
  'PATCH /api/sessions/:id/note': {
    tag: 'Notes',
    summary: 'Save the note',
    description: 'Compare-and-swap on `expectedVersion`. Optional fields keep their stored value.',
    params: sessionParams,
    body: {
      type: 'object',
      required: ['expectedVersion'],
      properties: {
        title: { type: 'string', maxLength: 180 },
        blocks: { type: 'array', maxItems: 2000, items: { type: 'object' } },
        expectedVersion: { type: 'integer', minimum: 1 },
      },
    },
    response: { 200: ok, 400: validation, 404: notFound, 409: conflict },
  },
  'POST /api/sessions/:id/stages/summary/generate': {
    tag: 'Notes',
    summary: 'Queue a note regeneration',
    description: 'Reads the workspace terms at execution time, so newly added terms apply without retranscribing.',
    params: sessionParams,
    response: {
      202: accepted,
      409: failure('A note already exists, no transcript yet, or generation is already running.'),
    },
  },
  'POST /api/sessions/:id/note-preview': {
    tag: 'Notes',
    summary: 'Draft a note preview',
    description: 'Generates a candidate note without touching the saved one; accept it to replace the note.',
    params: sessionParams,
    response: { 200: ok, 409: failure('Preview generation is already running.'), 404: notFound },
  },
  'GET /api/sessions/:id/note-preview/latest': {
    tag: 'Notes',
    summary: 'Latest note preview',
    params: sessionParams,
    response: { 200: ok, 404: notFound },
  },
  'POST /api/sessions/:id/note-preview/:previewId/accept': {
    tag: 'Notes',
    summary: 'Accept a note preview',
    description: 'Replaces the saved note inside one transaction and clears a failed summary stage.',
    params: {
      type: 'object',
      required: ['id', 'previewId'],
      properties: { id: { type: 'string', format: 'uuid' }, previewId: { type: 'string', format: 'uuid' } },
    },
    response: { 200: ok, 404: notFound, 409: conflict },
  },
  'POST /api/sessions/:id/note-preview/:previewId/reject': {
    tag: 'Notes',
    summary: 'Reject a note preview',
    params: {
      type: 'object',
      required: ['id', 'previewId'],
      properties: { id: { type: 'string', format: 'uuid' }, previewId: { type: 'string', format: 'uuid' } },
    },
    response: { 200: ok, 404: notFound },
  },
  'POST /api/sessions/:id/mindmap/generate': {
    tag: 'Notes',
    summary: 'Regenerate the mind map',
    description: 'Rebuilds the map from the saved note and re-anchors every node to a transcript timestamp.',
    params: sessionParams,
    response: {
      200: ok,
      404: notFound,
      409: failure('A note is required first.'),
      502: failure('The summary provider failed: the provider message, with `details.reason` holding its stable stage code.'),
    },
  },
  'POST /api/sessions/:id/image-summary/generate': {
    tag: 'Notes',
    summary: 'Regenerate the summary card',
    description: 'Rebuilds the poster content of the shareable summary-card image from the current transcript.',
    params: sessionParams,
    response: {
      200: ok,
      404: notFound,
      409: failure('A transcript is required first.'),
      502: failure('The summary provider failed: the provider message, with `details.reason` holding its stable stage code.'),
    },
  },
  // -------------------------------------------------------------- Versions
  'GET /api/sessions/:id/versions': {
    tag: 'Versions',
    summary: 'List snapshots of one artifact',
    description:
      'Newest first, at most 20 per kind. Snapshots are written whenever the transcript, note or mind map is written (transcription, generation, edits, accepted previews, restores).',
    params: sessionParams,
    query: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: ['transcript', 'note', 'mindmap', 'imgsummary'] } } },
    response: {
      200: {
        type: 'object',
        properties: {
          kind: { type: 'string' },
          versions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                revision: { type: 'integer', description: 'Snapshot sequence for this artifact.' },
                source: { type: 'string', enum: ['transcribed', 'generated', 'edited', 'accepted', 'restored'] },
                provider: { type: 'string', nullable: true },
                model: { type: 'string', nullable: true },
                createdAt: { type: 'string', format: 'date-time' },
              },
            },
          },
        },
      },
      400: validation,
      404: notFound,
    },
  },
  'GET /api/sessions/:id/versions/:versionId': {
    tag: 'Versions',
    summary: 'Read one snapshot',
    description: 'Payload shape by kind: transcript `{ language, segments }`, note `{ title, blocks }`, mind map `{ root }`.',
    params: {
      type: 'object',
      required: ['id', 'versionId'],
      properties: { id: { type: 'string', format: 'uuid' }, versionId: { type: 'string', format: 'uuid' } },
    },
    response: { 200: ok, 404: failure('Unknown session, or a snapshot from another workspace.') },
  },
  'POST /api/sessions/:id/versions/:versionId/restore': {
    tag: 'Versions',
    summary: 'Restore a snapshot',
    description:
      'Writes the snapshot back as the current artifact and records that write as a new `restored` version, so a restore is itself undoable. Transcript/speaker revisions are bumped.',
    params: {
      type: 'object',
      required: ['id', 'versionId'],
      properties: { id: { type: 'string', format: 'uuid' }, versionId: { type: 'string', format: 'uuid' } },
    },
    response: {
      200: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['transcript', 'note', 'mindmap', 'imgsummary'] },
          revision: { type: 'integer', description: 'The artifact revision/version after the restore.' },
        },
      },
      404: notFound,
      409: failure('The artifact no longer exists (e.g. the note was deleted).'),
    },
  },


  // ---------------------------------------------------------------- Shares
  'GET /api/shares': {
    tag: 'Shares',
    summary: 'Active shares in the workspace',
    response: { 200: ok, 401: unauthorized },
  },
  'GET /api/sessions/:id/shares': {
    tag: 'Shares',
    summary: 'Shares of one session',
    description:
      'Owner-only. Each live share carries `urlToken`, the composite token that rebuilds its public link (`/share/{id}?token={urlToken}`); it is null for shares created before links became re-displayable.',
    params: sessionParams,
    response: { 200: ok, 404: notFound },
  },
  'POST /api/sessions/:id/shares': {
    tag: 'Shares',
    summary: 'Create a share link',
    description:
      'The raw token is returned once. Its SHA-256 hash validates access and an AES-GCM copy is stored so the owner can copy the link again later; neither ever appears in a public read. `password` and `expiresAt` are optional.',
    params: sessionParams,
    body: {
      type: 'object',
      required: ['includeTranscript'],
      properties: {
        includeTranscript: { type: 'boolean' },
        includeAudio: { type: 'boolean', description: 'Allow the share to stream the original recording. Defaults to false.' },
        password: { type: 'string', minLength: 4, nullable: true },
        expiresAt: { type: 'string', format: 'date-time', nullable: true },
      },
    },
    response: { 201: ok, 400: validation, 404: notFound },
  },
  'POST /api/shares/:shareId/revoke': {
    tag: 'Shares',
    summary: 'Revoke a share',
    params: {
      type: 'object',
      required: ['shareId'],
      properties: { shareId: { type: 'string', format: 'uuid' } },
    },
    response: { 200: ok, 404: notFound },
  },
  'PATCH /api/shares/:shareId': {
    tag: 'Shares',
    summary: 'Update share settings',
    description: 'Currently only the audio opt-in is editable. Revoked shares answer 404.',
    params: {
      type: 'object',
      required: ['shareId'],
      properties: { shareId: { type: 'string', format: 'uuid' } },
    },
    body: {
      type: 'object',
      required: ['includeAudio'],
      properties: { includeAudio: { type: 'boolean' } },
    },
    response: { 200: ok, 400: validation, 404: notFound },
  },
  'GET /api/public/shares/:id': {
    tag: 'Shares',
    summary: 'Read a share (no session)',
    description: 'Public: the token in the URL is the credential. A password-protected share answers `401` until unlocked.',
    params: sessionId,
    response: { 200: ok, 401: failure('Password required.'), 404: failure('Unknown, revoked or expired share.') },
  },
  'GET /api/public/shares/:id/audio': {
    tag: 'Shares',
    summary: 'Stream the shared recording (no session)',
    description:
      'Public: only when the share was created with `includeAudio`. Supports Range requests; a password-protected share answers `401` until unlocked.',
    params: sessionId,
    query: {
      type: 'object',
      required: ['token'],
      properties: {
        token: { type: 'string' },
        password: { type: 'string', nullable: true },
      },
    },
    produces: ['audio/*', 'video/*'],
    response: {
      200: { type: 'string', format: 'binary', description: 'The recording stream.' },
      206: { type: 'string', format: 'binary', description: 'Partial content.' },
      401: failure('Password required.'),
      404: failure('Unknown, revoked, expired share or audio not included.'),
    },
  },

  // --------------------------------------------------------------- Exports
  'GET /api/sessions/:id/export': {
    tag: 'Exports',
    summary: 'Export the saved note and/or transcript',
    description: 'Exports the saved versions only; unsaved editor state never leaks into a file.',
    produces: ['application/octet-stream'],
    params: sessionParams,
    query: {
      type: 'object',
      required: ['format', 'content'],
      properties: {
        format: { type: 'string', enum: ['md', 'txt', 'pdf', 'docx', 'html', 'srt'] },
        content: { type: 'string', enum: ['note', 'transcript', 'both'] },
        timestamps: { type: 'string', enum: ['true', '1'] },
      },
    },
    response: {
      200: { type: 'string', format: 'binary', description: 'The exported file.' },
      400: validation,
      404: failure('The selected content does not exist.'),
    },
  },
  'GET /api/sessions/:id/export/note.md': {
    tag: 'Exports',
    summary: 'Download the note as Markdown',
    params: sessionParams,
    produces: ['text/markdown'],
    response: { 200: { type: 'string', format: 'binary', description: 'Markdown file.' }, 404: notFound },
  },
  'GET /api/sessions/:id/export/session.json': {
    tag: 'Exports',
    summary: 'Download the session as structured JSON',
    description:
      'Session metadata, the saved note (Markdown plus blocks) and the transcript segments with millisecond offsets and resolved speaker names. No audio and no media URLs. `schemaVersion` is 1.',
    params: sessionParams,
    produces: ['application/json'],
    response: {
      200: { type: 'string', format: 'binary', description: 'JSON document.' },
      401: unauthorized,
      404: notFound,
    },
  },
  'GET /api/sessions/:id/export/transcript.txt': {
    tag: 'Exports',
    summary: 'Download the transcript as text',
    params: sessionParams,
    produces: ['text/plain'],
    response: { 200: { type: 'string', format: 'binary', description: 'Plain-text file.' }, 404: notFound },
  },
  'GET /api/sessions/:id/export/note.pdf': {
    tag: 'Exports',
    summary: 'Download the note as PDF',
    params: sessionParams,
    produces: ['application/pdf'],
    response: { 200: { type: 'string', format: 'binary', description: 'PDF file.' }, 404: notFound },
  },
  'GET /api/sessions/:id/export/note.docx': {
    tag: 'Exports',
    summary: 'Download the note as Word',
    params: sessionParams,
    produces: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    response: { 200: { type: 'string', format: 'binary', description: 'Word file.' }, 404: notFound },
  },

  // ------------------------------------------------------------------ Tags
  'GET /api/tags': { tag: 'Tags', summary: 'List workspace tags', response: { 200: ok, 401: unauthorized } },
  'POST /api/tags': {
    tag: 'Tags',
    summary: 'Create a tag',
    body: { type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 60 } } },
    response: { 201: ok, 409: failure('A tag with that name exists.') },
  },
  'PATCH /api/tags/:tagId': {
    tag: 'Tags',
    summary: 'Rename a tag',
    description: 'Reindexes the sessions that carry it.',
    params: { type: 'object', required: ['tagId'], properties: { tagId: { type: 'string', format: 'uuid' } } },
    body: { type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 60 } } },
    response: { 200: ok, 404: notFound, 409: conflict },
  },
  'DELETE /api/tags/:tagId': {
    tag: 'Tags',
    summary: 'Delete a tag',
    params: { type: 'object', required: ['tagId'], properties: { tagId: { type: 'string', format: 'uuid' } } },
    response: { 200: ok, 404: notFound },
  },
  'GET /api/sessions/:id/tags': { tag: 'Tags', summary: 'Tags on a session', params: sessionParams, response: { 200: ok, 404: notFound } },
  'PUT /api/sessions/:id/tags': {
    tag: 'Tags',
    summary: 'Replace the tags on a session',
    params: sessionParams,
    body: {
      type: 'object',
      required: ['tagIds'],
      properties: { tagIds: { type: 'array', maxItems: 50, items: { type: 'string', format: 'uuid' } } },
    },
    response: { 200: ok, 400: validation, 404: notFound },
  },

  // ------------------------------------------------------------ Workspaces
  'GET /api/workspaces': { tag: 'Workspaces', summary: 'Workspaces the caller belongs to', response: { 200: ok } },
  'POST /api/workspaces': {
    tag: 'Workspaces',
    summary: 'Create a team workspace',
    body: { type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 80 } } },
    response: { 201: ok, 400: validation },
  },
  'GET /api/workspaces/:id': { tag: 'Workspaces', summary: 'One workspace', params: sessionId, response: { 200: ok, 404: notFound } },
  'PATCH /api/workspaces/:id': {
    tag: 'Workspaces',
    summary: 'Rename a workspace',
    params: sessionId,
    body: { type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 80 } } },
    response: { 200: ok, 403: forbidden, 404: notFound },
  },
  'POST /api/workspaces/:id/members': {
    tag: 'Workspaces',
    summary: 'Invite a member',
    description: 'Adds an existing user by email. Requires the workspace `owner` or `admin` role.',
    params: sessionId,
    body: {
      type: 'object',
      required: ['email', 'role'],
      properties: { email: { type: 'string', format: 'email' }, role: { type: 'string', enum: ['admin', 'member'] } },
    },
    response: { 201: ok, 403: forbidden, 404: failure('No user with that email.'), 409: conflict },
  },
  'GET /api/workspaces/:id/members/search': {
    tag: 'Workspaces',
    summary: 'Search addable users',
    params: sessionId,
    query: {
      type: 'object',
      required: ['q'],
      properties: { q: { type: 'string', maxLength: 100 }, limit: { type: 'integer', minimum: 1, maximum: 20 } },
    },
    response: { 200: ok, 403: forbidden },
  },
  'PATCH /api/workspaces/:id/members/:userId': {
    tag: 'Workspaces',
    summary: 'Change a member role',
    params: {
      type: 'object',
      required: ['id', 'userId'],
      properties: { id: { type: 'string', format: 'uuid' }, userId: { type: 'string', format: 'uuid' } },
    },
    body: { type: 'object', required: ['role'], properties: { role: { type: 'string', enum: ['owner', 'admin', 'member'] } } },
    response: { 200: ok, 403: forbidden, 404: notFound, 409: conflict },
  },
  'DELETE /api/workspaces/:id/members/:userId': {
    tag: 'Workspaces',
    summary: 'Remove a member',
    params: {
      type: 'object',
      required: ['id', 'userId'],
      properties: { id: { type: 'string', format: 'uuid' }, userId: { type: 'string', format: 'uuid' } },
    },
    response: { 200: ok, 403: forbidden, 404: notFound, 409: failure('A workspace must keep an owner.') },
  },
  'GET /api/workspace/hotwords': { tag: 'Workspaces', summary: 'Workspace terms and hotwords', response: { 200: ok, 401: unauthorized } },
  'PUT /api/workspace/hotwords': {
    tag: 'Workspaces',
    summary: 'Save workspace terms and hotwords',
    description: 'Read at processing time, so a rerun picks up the current list without retranscribing by hand.',
    body: { type: 'object', required: ['hotwords'], properties: { hotwords: { type: 'string', maxLength: 4000 } } },
    response: { 200: ok, 403: forbidden },
  },
  'PUT /api/workspace/retention': {
    tag: 'Workspaces',
    summary: 'Save recording retention',
    body: {
      type: 'object',
      required: ['retentionDays'],
      properties: { retentionDays: { type: 'integer', enum: [0, 7, 30, 90, 180], description: '`0` keeps recordings forever.' } },
    },
    response: { 200: ok, 403: forbidden },
  },

  // ------------------------------------------------------------------- Ask
  'POST /api/sessions/:id/ask': {
    tag: 'Ask',
    summary: 'Ask AI about one voice session',
    description:
      'Server-sent events: `status` (retrieving), `sources` (numbered transcript/note passages), `delta` (answer text), then `done`, or `error` with a stable code. Answers cite sources as `[n]`; nothing outside the session is used.',
    params: sessionId,
    body: {
      type: 'object',
      required: ['question'],
      properties: {
        question: { type: 'string', minLength: 1, maxLength: 2000 },
        history: {
          type: 'array',
          maxItems: 12,
          description: 'Earlier turns for follow-up questions; never persisted.',
          items: {
            type: 'object',
            required: ['role', 'content'],
            properties: {
              role: { type: 'string', enum: ['user', 'assistant'] },
              content: { type: 'string', maxLength: 4000 },
            },
          },
        },
      },
    },
    produces: ['text/event-stream'],
    response: { 200: { description: 'SSE stream', content: { 'text/event-stream': { schema: { type: 'string' } } } }, 404: notFound, 409: conflict },
  },
  'POST /api/ask': {
    tag: 'Ask',
    summary: 'Ask AI across the workspace',
    description:
      'Same SSE contract as the session endpoint. Retrieval follows the workspace setting: keyword over the search projection, or vector over the indexed knowledge base.',
    body: {
      type: 'object',
      required: ['question'],
      properties: {
        question: { type: 'string', minLength: 1, maxLength: 2000 },
        history: { type: 'array', maxItems: 12, items: { type: 'object' } },
      },
    },
    produces: ['text/event-stream'],
    response: { 200: { description: 'SSE stream', content: { 'text/event-stream': { schema: { type: 'string' } } } }, 409: conflict },
  },
  'POST /api/ask/export': {
    tag: 'Ask',
    summary: 'Export the Ask conversation as a document',
    description:
      'The chat lives in the browser, so the client posts it back. Formats match the transcript export minus subtitles; nothing is read from the database and the payload is capped.',
    produces: ['application/octet-stream'],
    query: {
      type: 'object',
      required: ['format'],
      properties: { format: { type: 'string', enum: ['md', 'txt', 'pdf', 'docx', 'html'] } },
    },
    body: {
      type: 'object',
      required: ['messages'],
      properties: {
        title: { type: 'string', maxLength: 200 },
        messages: {
          type: 'array',
          minItems: 1,
          maxItems: 200,
          items: {
            type: 'object',
            required: ['role', 'text'],
            properties: {
              role: { type: 'string', enum: ['user', 'assistant'] },
              text: { type: 'string', maxLength: 20000 },
              sources: { type: 'array', maxItems: 24, items: { type: 'string', maxLength: 300 } },
            },
          },
        },
      },
    },
    response: {
      200: { type: 'string', format: 'binary', description: 'The exported file.' },
      400: validation,
    },
  },
  'GET /api/workspace/ask-settings': {
    tag: 'Ask',
    summary: 'Workspace Ask AI settings',
    response: { 200: ok },
  },
  'PUT /api/workspace/ask-settings': {
    tag: 'Ask',
    summary: 'Save the retrieval mode',
    description: '`keyword` needs no extra infrastructure; `vector` requires a pgvector database and an embedding provider.',
    body: {
      type: 'object',
      required: ['retrievalMode'],
      properties: { retrievalMode: { type: 'string', enum: ['keyword', 'vector'] } },
    },
    response: { 200: ok, 403: forbidden },
  },
  'POST /api/workspace/ask-reindex': {
    tag: 'Ask',
    summary: 'Drop the workspace vector index',
    description: 'The next workspace ask rebuilds it with the current embedding provider and model.',
    response: { 200: ok, 403: forbidden, 409: conflict },
  },

  // --------------------------------------------------------- Notifications
  'GET /api/notifications': { tag: 'Notifications', summary: 'Unread notifications', response: { 200: ok, 401: unauthorized } },
  'POST /api/notifications/:id/read': { tag: 'Notifications', summary: 'Mark one notification read', params: sessionId, response: { 200: ok, 404: notFound } },
  'POST /api/notifications/read-all': { tag: 'Notifications', summary: 'Mark every notification read', response: { 200: ok } },
  'PUT /api/settings/notifications': {
    tag: 'Settings',
    summary: 'Save notification preferences',
    body: {
      type: 'object',
      required: ['completionEmails'],
      properties: { completionEmails: { type: 'boolean', description: 'Email me when processing finishes.' } },
    },
    response: { 200: ok, 400: validation },
  },
  'PUT /api/settings/password': {
    tag: 'Settings',
    summary: 'Change your own password',
    description:
      'Requires the current password. Keeps the session that made the change signed in and revokes every other active session for the user. The new secret is never stored in plaintext or written to the audit trail.',
    body: {
      type: 'object',
      required: ['currentPassword', 'newPassword'],
      properties: {
        currentPassword: { type: 'string', maxLength: 200 },
        newPassword: { type: 'string', minLength: 10, maxLength: 200 },
      },
    },
    response: { 200: ok, 400: validation, 401: unauthorized },
  },
  'GET /api/settings/mfa': {
    tag: 'Settings',
    summary: 'MFA status',
    description: 'Whether TOTP MFA is enabled, how many one-time recovery codes remain, and whether the account has a password identity.',
    response: { 200: ok, 401: unauthorized },
  },
  'POST /api/settings/mfa/setup': {
    tag: 'Settings',
    summary: 'Start MFA enrollment',
    description: 'Returns a one-time TOTP secret and otpauth URI for an authenticator app. Confirm with a code before MFA becomes active.',
    response: { 200: ok, 401: unauthorized, 409: conflict },
  },
  'POST /api/settings/mfa/confirm': {
    tag: 'Settings',
    summary: 'Confirm MFA enrollment',
    description: 'Verifies the first TOTP code, activates MFA, and returns the one-time recovery codes shown only once.',
    body: { type: 'object', required: ['code'], properties: { code: { type: 'string', pattern: '^[0-9]{6}$' } } },
    response: { 200: ok, 401: failure('Invalid verification code.'), 409: conflict },
  },
  'POST /api/settings/mfa/disable': {
    tag: 'Settings',
    summary: 'Disable MFA',
    description: 'Requires the current password and a valid TOTP or recovery code. Keeps the current session and revokes other browser sessions.',
    body: {
      type: 'object',
      required: ['password', 'code'],
      properties: { password: { type: 'string' }, code: { type: 'string' } },
    },
    response: { 200: ok, 401: failure('Invalid password or verification code.'), 409: conflict },
  },
  'POST /api/settings/rebuild-search': {
    tag: 'Settings',
    summary: 'Rebuild the search projection',
    description: 'Content tables stay authoritative; this recreates the derived search index for the workspace.',
    response: { 202: accepted, 403: forbidden },
  },

  // ------------------------------------------------------------- Providers
  'GET /api/settings/provider-configs': {
    tag: 'Providers',
    summary: 'Provider configuration',
    description: 'Credentials are never echoed; only whether one is stored.',
    query: { type: 'object', properties: { scope: { type: 'string', enum: ['instance', 'workspace'] } } },
    response: { 200: ok, 403: forbidden },
  },
  'GET /api/settings/effective': {
    tag: 'Providers',
    summary: 'Effective provider config',
    description: 'The configuration a new job would use for the active workspace, including inherited instance defaults.',
    response: { 200: ok },
  },
  'POST /api/settings/provider-configs/validate': {
    tag: 'Providers',
    summary: 'Validate credentials without saving',
    body: {
      type: 'object',
      properties: {
        capability: { type: 'string', enum: ['transcription', 'summary', 'embedding'] },
        provider: { type: 'string' },
        model: { type: 'string' },
        baseUrl: { type: 'string' },
        credential: { type: 'string' },
      },
    },
    response: { 200: ok, 400: failure('The provider rejected these credentials.') },
  },
  'PUT /api/settings/provider-configs': {
    tag: 'Providers',
    summary: 'Save provider configuration',
    body: { type: 'object', properties: { capability: { type: 'string', enum: ['transcription', 'summary', 'embedding'] }, provider: { type: 'string' }, model: { type: 'string' }, baseUrl: { type: 'string' }, credential: { type: 'string' }, scope: { type: 'string', enum: ['instance', 'workspace'] } } },
    response: { 200: ok, 403: forbidden, 400: validation },
  },
  'DELETE /api/settings/provider-configs': {
    tag: 'Providers',
    summary: 'Remove provider configuration',
    query: { type: 'object', required: ['capability'], properties: { capability: { type: 'string', enum: ['transcription', 'summary', 'embedding'] }, scope: { type: 'string', enum: ['instance', 'workspace'] } } },
    response: { 200: ok, 403: forbidden },
  },

  // ------------------------------------------------------------------- Ops
  'GET /api/ops/users': { tag: 'Ops', summary: 'List users (System Administrator)', response: { 200: ok, 403: forbidden } },
  'POST /api/ops/users': {
    tag: 'Ops',
    summary: 'Provision a user',
    description: 'Creates the user and their Personal Workspace; the initial password is handed over out of band.',
    body: {
      type: 'object',
      required: ['displayName', 'email', 'password'],
      properties: {
        displayName: { type: 'string' },
        email: { type: 'string', format: 'email' },
        password: { type: 'string', minLength: 12 },
        locale: { type: 'string', enum: ['zh', 'en'] },
      },
    },
    response: { 201: ok, 403: forbidden, 409: failure('Email already in use.') },
  },
  'GET /api/ops/registration': {
    tag: 'Ops',
    summary: 'Public registration policy',
    description: 'Also the access check for the administration page: non-administrators get `403`.',
    response: { 200: { type: 'object', properties: { enabled: { type: 'boolean' } } }, 403: forbidden },
  },
  'PUT /api/ops/registration': {
    tag: 'Ops',
    summary: 'Open or close public registration',
    body: { type: 'object', required: ['enabled'], properties: { enabled: { type: 'boolean' } } },
    response: { 200: ok, 403: forbidden },
  },
  'GET /api/ops/provider-debug': {
    tag: 'Ops',
    summary: 'Provider diagnostics switch',
    description:
      'Whether provider calls log a diagnostic line (with a redacted excerpt of a failure body) to the process log. `setting` is the stored switch; `null` follows `VN_DEBUG_PROVIDER`. `enabled` is what this process is doing now; the worker follows within about 5 seconds. Nothing is written to the database or shown in the UI.',
    response: {
      200: {
        type: 'object',
        properties: {
          setting: { type: ['boolean', 'null'] },
          envEnabled: { type: 'boolean' },
          enabled: { type: 'boolean' },
        },
      },
      403: forbidden,
    },
  },
  'PUT /api/ops/provider-debug': {
    tag: 'Ops',
    summary: 'Turn provider diagnostics on or off',
    description: '`enabled: null` drops the stored switch and follows `VN_DEBUG_PROVIDER` again.',
    body: {
      type: 'object',
      required: ['enabled'],
      properties: { enabled: { type: ['boolean', 'null'] } },
    },
    response: { 200: ok, 403: forbidden },
  },
  'GET /api/ops/google-oauth': {
    tag: 'Ops',
    summary: 'Google sign-in configuration',
    description:
      'Effective configuration, where it came from (`database`, `environment`, or `none`), whether a client secret exists, and the redirect URI to register in the Google console. The secret itself is never returned.',
    response: {
      200: {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          source: { type: 'string', enum: ['database', 'environment', 'none'] },
          clientId: { type: 'string' },
          hasClientSecret: { type: 'boolean' },
          enabledOverride: { type: ['boolean', 'null'] },
          environmentConfigured: { type: 'boolean' },
          redirectUri: { type: 'string' },
        },
      },
      403: forbidden,
    },
  },
  'PUT /api/ops/google-oauth': {
    tag: 'Ops',
    summary: 'Configure Google sign-in',
    description:
      'Saves an override; omitted fields keep their current value and an empty string clears one. `enabled: null` follows credential presence. The secret is encrypted before storage.',
    body: {
      type: 'object',
      properties: {
        enabled: { type: ['boolean', 'null'] },
        clientId: { type: 'string' },
        clientSecret: { type: 'string' },
      },
    },
    response: { 200: ok, 400: validation, 403: forbidden },
  },
  'PUT /api/ops/users/:userId/disabled': {
    tag: 'Ops',
    summary: 'Disable or enable a user',
    description: 'Disabling ends that user’s sessions immediately. A System Administrator cannot disable themselves.',
    params: { type: 'object', required: ['userId'], properties: { userId: { type: 'string', format: 'uuid' } } },
    body: { type: 'object', required: ['disabled'], properties: { disabled: { type: 'boolean' } } },
    response: { 200: ok, 403: forbidden, 409: conflict },
  },
  'POST /api/ops/users/:userId/password-reset': {
    tag: 'Ops',
    summary: 'Reset a user password with a random secret',
    description:
      'Generates a 20-character random password, installs it, revokes every active session for the user, and returns the plaintext exactly once. The secret is never stored in plaintext or written to the audit trail. A System Administrator cannot reset their own password this way.',
    params: { type: 'object', required: ['userId'], properties: { userId: { type: 'string', format: 'uuid' } } },
    response: {
      200: {
        type: 'object',
        properties: {
          userId: { type: 'string', format: 'uuid' },
          password: { type: 'string', description: 'Shown once; never stored in plaintext.' },
        },
      },
      403: forbidden,
      404: notFound,
      409: conflict,
    },
  },
  'POST /api/ops/users/:userId/mfa-reset': {
    tag: 'Ops',
    summary: 'Reset a user’s MFA',
    description:
      'Clears TOTP MFA and recovery codes and revokes every active session for the target user, allowing them to sign in and enroll a new authenticator. A System Administrator cannot reset their own MFA this way.',
    params: { type: 'object', required: ['userId'], properties: { userId: { type: 'string', format: 'uuid' } } },
    response: { 200: ok, 403: forbidden, 404: notFound, 409: conflict },
  },
  'GET /api/ops/health': { tag: 'Ops', summary: 'Instance health snapshot', response: { 200: ok, 403: forbidden } },
  'GET /api/ops/processing': { tag: 'Ops', summary: 'Queue depth and failed stages', response: { 200: ok, 403: forbidden } },
  'POST /api/ops/processing/:stageId/retry': {
    tag: 'Ops',
    summary: 'Retry a failed stage from the operations view',
    params: { type: 'object', required: ['stageId'], properties: { stageId: { type: 'string', format: 'uuid' } } },
    response: { 202: accepted, 403: forbidden, 404: notFound },
  },
  'GET /api/ops/audit-events': {
    tag: 'Ops',
    summary: 'Audit events',
    description: 'Server-paged. Summaries only — never transcript, note or credential content.',
    query: {
      type: 'object',
      properties: {
        q: { type: 'string' },
        action: { type: 'string' },
        page: { type: 'integer', minimum: 0 },
        pageSize: { type: 'integer', enum: [10, 25, 50, 100] },
        sort: { type: 'string', enum: ['time-asc', 'time-desc'] },
      },
    },
    response: { 200: ok, 403: forbidden },
  },
  'GET /api/ops/logs': {
    tag: 'Ops',
    summary: 'Request log for the System Administrator',
    description:
      'One row per finished API request: level, method, path (no query string), status, latency, request id, actor and workspace ids, and the stable error code. Bodies and credentials are never stored. Paging, sorting and filters run in SQL; rows are pruned after the retention window.',
    query: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1 },
        pageSize: { type: 'integer', enum: [10, 25, 50, 100] },
        order: { type: 'string', enum: ['asc', 'desc'] },
        level: { type: 'string', enum: ['info', 'warn', 'error'] },
        method: { type: 'string' },
        status: { type: 'string', enum: ['2xx', '3xx', '4xx', '5xx'] },
        path: { type: 'string', description: 'Path prefix.' },
        errorCode: { type: 'string' },
        workspaceId: { type: 'string', format: 'uuid' },
        from: { type: 'string', format: 'date-time' },
        to: { type: 'string', format: 'date-time' },
        q: { type: 'string', description: 'Matches path, request id, actor email and message.' },
      },
    },
    response: { 200: ok, 403: forbidden },
  },
  'GET /api/ops/failures': {
    tag: 'Ops',
    summary: 'Failed provider/stage attempts',
    description:
      'The durable failure record: stage, attempt number, provider and model, stable error code and safe summary, with the session and workspace it belongs to. Server-paged and filterable.',
    query: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1 },
        pageSize: { type: 'integer', enum: [10, 25, 50, 100] },
        order: { type: 'string', enum: ['asc', 'desc'] },
        stage: { type: 'string', enum: ['transcription', 'summary'] },
        provider: { type: 'string' },
        errorCode: { type: 'string' },
        workspaceId: { type: 'string', format: 'uuid' },
        from: { type: 'string', format: 'date-time' },
        to: { type: 'string', format: 'date-time' },
        q: { type: 'string', description: 'Matches session title, error code and summary.' },
      },
    },
    response: { 200: ok, 403: forbidden },
  },
  'GET /api/ops/usage': { tag: 'Ops', summary: 'Usage counters', response: { 200: ok, 403: forbidden } },
};

/**
 * Tag used when a route is registered but not yet described above. Keeps the
 * reference readable instead of dumping every new route into one group.
 */
export function fallbackTag(url: string): string {
  if (url.startsWith('/api/ops/')) return 'Ops';
  if (url.startsWith('/api/public/shares')) return 'Shares';
  if (url.startsWith('/api/sessions/') && url.includes('/export')) return 'Exports';
  if (url.startsWith('/api/sessions')) return 'Sessions';
  if (url.startsWith('/api/uploads')) return 'Uploads';
  if (url.startsWith('/api/tags')) return 'Tags';
  if (url.startsWith('/api/workspaces') || url.startsWith('/api/workspace/')) return 'Workspaces';
  if (url.startsWith('/api/notifications')) return 'Notifications';
  if (url.startsWith('/api/settings/provider')) return 'Providers';
  if (url.startsWith('/api/settings')) return 'Settings';
  if (url.startsWith('/health')) return 'Health';
  return 'Sessions';
}
