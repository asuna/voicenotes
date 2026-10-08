# Decide additional User provisioning policy

Status: resolved

## Decision

System Administrators can create Users and control whether open self-registration is enabled. When self-registration is disabled, only System Administrators may add Users; when enabled, a person may register and receives an independent Personal Workspace. Disabling self-registration affects future registrations only; existing Users retain access subject to normal account status.

## Acceptance criteria

- The policy is recorded in this issue and the phase-2 spec.
- The policy preserves one-time first-run Instance initialization and does not introduce Team Workspace invitations.
- The implementation ticket covers administrator provisioning, the registration toggle, public registration behavior, validation, rate limiting, and account lifecycle behavior.

## Comments

- Decision supplied by the user: administrators may create Users and control whether open registration is enabled.
