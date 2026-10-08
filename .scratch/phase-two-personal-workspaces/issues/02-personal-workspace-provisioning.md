# Provision additional Users with isolated Personal Workspaces

Status: ready-for-agent

## Goal

Establish the domain and persistence path that creates an additional User and exactly one Personal Workspace with an owner Membership, without altering existing Users or the one-time first-run initialization path.

## Scope

- Reuse the existing User, Workspace, Membership, and identity domain concepts.
- Make User plus Personal Workspace plus owner Membership creation atomic and safe under concurrent requests/retries.
- Preserve canonicalized unique email behavior and the existing first-user System Administrator bootstrap.
- Ensure a Personal Workspace cannot accidentally be shared or duplicated for the same User.
- Do not add the public entry point until issue 01 resolves how Users are provisioned.

## Acceptance criteria

- A tested application/domain interface can provision an additional User and their Personal Workspace atomically.
- Duplicate email and repeated/concurrent creation fail safely without partial or duplicate records.
- The existing initialization and login behavior remains unchanged.
- Tests demonstrate two distinct Users receive distinct Personal Workspaces and owner Memberships.
- No Team Workspace, invitation, or cross-user membership is created.

## Dependencies

The external provisioning entry point depends on issue 01. This ticket covers the invariant-preserving capability independently of that policy.
