# Voice Notes

A workspace-based product that turns uploaded spoken-media recordings into editable transcripts and notes that can be shared safely.

## Language

### Tenancy

**User（用户）**:
A person who authenticates to the product and may participate in multiple workspaces.
_Avoid_: Account

**Workspace（工作空间）**:
The ownership and access boundary for voice sessions, notes, provider settings, and members. Every owned resource belongs to exactly one workspace.
_Avoid_: Tenant, Organization

**Instance（实例）**:
One deployed installation of the product, containing users, workspaces, instance-wide policies, and default provider configuration.
_Avoid_: Workspace, Server

**Personal Workspace（个人工作空间）**:
A workspace created for one user’s individual work. It uses the same ownership model as a team workspace.
_Avoid_: Personal Account

**Team Workspace（团队工作空间）**:
A workspace in which multiple users collaborate through memberships.
_Avoid_: Organization, Team Account

**Membership（成员关系）**:
The relationship granting a user access and a role within a workspace.
_Avoid_: Workspace User

**API Token（个人访问令牌）**:
A credential a user creates for non-browser clients. It acts as its owner — read-only or with full access — and is independent of any browser session: it carries an optional expiry, is rotated by issuing a new secret that kills the old one immediately, and is revoked rather than deleted. Only its hash is stored; the secret is shown once.
_Avoid_: API Key, Session, Password

**Auth Identity（登录身份）**:
One way a User proves who they are: a local password, or a linked Google account. A Google identity is keyed by the provider's stable subject (`sub`) rather than the email address, and stores no local secret; one User may hold both.
_Avoid_: Login Method, Account

**System Administrator（系统管理员）**:
A user responsible for the whole deployed instance, including registration policy and instance-wide provider defaults. This authority is separate from workspace ownership.
_Avoid_: Superuser, Workspace Owner

**Workspace Owner（工作空间所有者）**:
The membership role with ultimate authority over a workspace, including ownership transfer and workspace deletion.
_Avoid_: System Administrator

**Workspace Administrator（工作空间管理员）**:
The membership role that manages workspace members and provider settings without owning the workspace.
_Avoid_: Workspace Owner

**Workspace Member（工作空间成员）**:
The membership role that creates and manages shared workspace content without administrative authority.
_Avoid_: User Role

### Speech content

**Voice Session（语音会话）**:
The lifecycle container for one uploaded spoken-media event, from its source recording through transcript and note.
_Avoid_: Meeting, Job

**Recording（录音）**:
The source audio or video media attached to a voice session.
_Avoid_: Audio File, Upload

**Transcript（转录稿）**:
The editable textual representation of a recording, organized into timed segments and attributed to speakers.
_Avoid_: Raw Text, Captions

**Transcript Segment（转录片段）**:
A time-bounded portion of a transcript attributed to one speaker.
_Avoid_: Chunk, Subtitle

**Speaker（说话人）**:
A participant label assigned to transcript segments, optionally named from the transcript text by the summary model and renamed by a user. A user's name is final: later model guesses only fill in speakers that are still unnamed.
_Avoid_: Voice

**Session Title（会话标题）**:
The human-facing name of a voice session. It starts as the source filename, is rewritten to the model's suggestion whenever a note is generated, and becomes final once a user edits it.
_Avoid_: Filename

**Note（摘要）**:
An editable summary document generated from a transcript and refined by a user.
_Avoid_: Summary, Minutes

**Note Preview（摘要预览）**:
An uncommitted candidate generated from the current transcript for a user to accept or discard without overwriting the current note.
_Avoid_: Draft, Note Version

**Image Summary（图片总结）**:
A shareable, poster-style summary card rendered as an image from terse poster content the summary model produces alongside the note, laid out as an editorial print: warm paper stock, serif masthead, numbered contents, hairline rules and a full-bleed footer band. Its content is five blocks: the **topic** (headline), the **outline** (chapter names lifted from the sections), the **golden lines** (verbatim transcript quotes), the **points** (the sections' items, each with a one-line supporting detail) and the **action items** (with owners or deadlines only when the transcript states them). Only the structured content is stored; the image is rendered from it, and regeneration replaces the card rather than stacking new rows. Each card also carries a **layout** (stacked, split with big-number tiles, timeline, spotlight band) and an accent **palette**; the summarizer picks them per card and the server steps both forward when they would repeat the stored card, so every regeneration produces a differently laid-out poster.
_Avoid_: Mind Map, Screenshot, Poster Image

**Artifact Version（历史版本）**:
An immutable snapshot of the transcript, note, mind map or image summary, taken whenever that artifact is written — transcription, generation, a manual edit, an accepted preview, or a restore. A voice session keeps its newest 20 snapshots per artifact; restoring writes an old snapshot back and records that write as a new version.
_Avoid_: Revision (the transcript's own compare-and-swap counter), Draft

**Action Item（待办事项）**:
A structured commitment associated with a note, carrying text, completion state, optional due date, and either a workspace-member assignee or a free-text name.
_Avoid_: Checklist Text, Task

**Tag（标签）**:
A user-defined workspace label applied to voice sessions for organization and filtering.
_Avoid_: Folder, Project

**Share（分享）**:
A revocable read-only publication outside normal workspace membership containing a note and, when explicitly selected, its transcript. Each share has independent password, expiry, and revocation settings. Its link is a secret credential: the owner can read and copy it again from the share list, but it is never stored in plaintext and never returned by a public read.
_Avoid_: Public Note, Shared Session

### Authentication

**Multi-Factor Authentication（多因素认证 / MFA）**:
An optional second factor for password sign-in using a TOTP authenticator app. Recovery codes are one-time fallbacks stored only as hashes, and a System Administrator can reset another user's MFA when their device is lost.

### Ask AI

**Ask AI（问答）**:
A grounded answer generated from numbered transcript and note passages the asker can already read. Session ask reads one voice session; workspace ask reads the whole workspace knowledge base. Answers are never saved as domain content. Retrieval hands the model more passages than it cites, and only the passages an answer marks with `[n]` are listed as its **Cited Sources** — the list never claims more than the text uses, falls back to the full retrieval set when the answer cites nothing, and keeps the remaining passages one toggle away. Text and recording are separate actions: a citation opens the text, while each source's audio chip plays the moment it came from — note passages carry the transcript moment they paraphrase, matched mechanically and never interpolated.
_Avoid_: Chatbot, Assistant

**Knowledge Base（知识库）**:
The workspace-scoped, derived retrieval view of transcripts and notes used by workspace Ask AI. It is rebuildable and never authoritative: content tables stay the source of truth.
_Avoid_: Vector Store, Index

**Retrieval Mode（检索方式）**:
A workspace setting choosing how workspace Ask AI finds passages: keyword over the search projection (default) or vector over embedded chunks.
_Avoid_: Search Engine

**Embedding Provider（嵌入供应商）**:
A model service that turns text into vectors for vector retrieval. It is resolved independently and only needed when the workspace selects vector retrieval.
_Avoid_: LLM, Summary Provider

### Processing and lifecycle

**Transcription Provider（转录供应商）**:
An external service selected to turn a recording into a transcript.
_Avoid_: Speech Engine, ASR Vendor

**Fallback Provider（备用供应商）**:
The second provider an instance or workspace sets aside for transcription or summary. Processing hands a run over to it automatically after the primary provider keeps failing, and the transcript, note, mind map or summary card records the provider that actually ran.
_Avoid_: Backup Engine, Secondary Key

**Workspace Terms（术语与热词）**:
A per-workspace list of names, product words, and jargon. It is read at the moment a pipeline stage runs, so it biases later transcriptions, is used by the summary model to proofread recognition mistakes after transcription, and guides every note generation or regeneration — including sessions transcribed before the terms existed — but it never rewrites an existing transcript on its own.
_Avoid_: Global Dictionary, User Vocabulary

**Summary Provider（摘要供应商）**:
An external model service selected to produce a note from a transcript.
_Avoid_: LLM, AI Provider

**Provider Configuration（供应商配置）**:
A capability-specific selection of provider, model, credentials, and options defined for an instance or workspace. Workspace configuration may override instance defaults without exposing instance credentials.
_Avoid_: API Key, Integration

**Processing Stage（处理阶段）**:
One independently retryable part of a voice session’s processing lifecycle: transcription or note generation.
_Avoid_: Job, Pipeline Task

**Audit Event（审计事件）**:
An append-only record of a user action: who did what, in which workspace, and when. It carries identifiers and a safe summary only — never note, transcript, or credential content.
_Avoid_: Log line, Activity Feed

**Request Log（运行日志）**:
The System Administrator's operational trail: one row per finished API request (level, method, path, status, latency, request id, actor, workspace, stable error code) plus the durable provider/stage failures. Paths only — a query string can carry tokens — and no bodies or credentials. It is best-effort, pruned after the retention window, and readable from the ops page.
_Avoid_: Server Log, Debug Log

**Retention Policy（保留策略）**:
A workspace rule defining when recordings become eligible for automatic permanent deletion while derived text remains.
_Avoid_: Expiry

**Recycle Bin（回收站）**:
The temporary state for a deleted voice session before permanent deletion; entering it revokes all associated shares immediately.
_Avoid_: Archive, Trash Folder
