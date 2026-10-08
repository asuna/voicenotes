# Enforce user isolation across workspace-scoped operations

Status: ready-for-agent

## Goal

Prove and close any authorization gaps that become reachable when more than one User exists in an Instance.

## Scope

Audit all user-facing read/write paths, background work and derived-data operations for explicit Workspace Access context. Review Voice Sessions, Recordings, Transcripts, Notes, Action Items, Tags, Shares, exports, search, provider settings, notifications, and lifecycle operations. Preserve intentionally Instance-scoped operations behind System Administrator authorization.

## Acceptance criteria

- Every User-facing resource operation derives Workspace context from the authenticated User's Memberships and constrains resource reads/writes to the authorized Workspace.
- Cross-User resource IDs cannot be used to read or mutate content, including through search, media, exports, Share management, and asynchronous processing paths.
- Instance-wide administration is checked independently from Workspace ownership.
- Application-level tests create two Users and verify access denial for representative content and all uncovered paths found during the audit.
- No authorization decisions rely on a fixed User ID, fixed Workspace ID, or there being exactly one database row.
