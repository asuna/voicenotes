# Add the approved multi-User entry and account lifecycle flow

Status: ready-for-agent

## Goal

Implement both administrator provisioning and the registration policy selected in issue 01, then allow each User to authenticate into their own Personal Workspace.

## Scope

- Add System Administrator controls to create Users and enable/disable open self-registration.
- When registration is enabled, provide a public registration flow; when disabled, reject new public registrations while preserving existing Users' login access.
- Newly created or registered Users receive an independent Personal Workspace and owner Membership.
- Open self-registration is disabled by default; a System Administrator must explicitly enable it.
- Define account validation, rate limiting, initial password handling, account disable behavior, localization, and browser tests.
- Do not add Team Workspace invitations or shared memberships.

## Acceptance criteria

- System Administrators can create Users and control open self-registration.
- Public registration works only while enabled; switching it off blocks future registrations but does not disable existing Users.
- Every new User is provisioned atomically with exactly one independent Personal Workspace and owner Membership.
- Existing User sessions and one-time Instance initialization continue to work.
- Abuse controls and account lifecycle behavior are tested.
- Browser-level tests prove separate Users remain isolated.
