# Phase 2: Multiple Users with Personal Workspaces

Status: ready-for-agent

## Goal

Enable multiple Users in one Instance while keeping each User's content inside that User's own Personal Workspace. This phase does not introduce Team Workspaces, invitations, shared memberships, or cross-user collaboration.

## Basis

The parent product spec (`.scratch/voice-notes-mvp/spec.md`, “产品范围与阶段”) defines multiple Users with Personal Workspaces as phase 2 and Team Workspaces/invitations as phase 3. The MVP already models Users, Workspaces, and Memberships; initialization currently creates the single first User and one Personal Workspace.

## Invariants

- Each User has their own Personal Workspace; another User does not gain access to it by being in the same Instance.
- Every operation remains scoped through Workspace Access; no fixed User ID, Workspace ID, or singleton-row assumptions.
- The initial Instance Administrator and one-time instance initialization remain intact.
- No Team Workspace, invitations, or shared workspace membership UI is introduced.
- Provider defaults and Instance administration remain distinct from workspace ownership.

## Provisioning policy

System Administrators can create Users and control whether open self-registration is enabled. When self-registration is disabled, only System Administrators may add Users; when enabled, a person may register and receives an independent Personal Workspace. Disabling self-registration affects future registrations only; existing Users retain access subject to normal account status. See issue 01.

## Out of scope

Team collaboration, Workspace invitations, workspace switching among shared workspaces, public API tokens, and changes to the existing personal-workspace content model.
