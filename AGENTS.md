## Agent skills

### Issue tracker

Issues are tracked as local Markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default canonical triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Use a single-context domain-doc layout. See `docs/agents/domain.md`.

## Versioning

The product carries one version, managed by Changesets (`docs/versioning.md`).

- Every user-visible change needs a changeset: `pnpm changeset` (major / minor /
  patch per the classification in `docs/versioning.md`; prefer `patch`).
- A changeset is read by users, not by us: say what they can now do or what
  stopped going wrong. Root causes, log event names, table/function names, file
  paths, tests and migrations belong in the commit message
  (`docs/versioning.md#audience`).
- Never edit `package.json` versions or `CHANGELOG.md` directly —
  `pnpm changeset:version` writes them.
- Docs, tests, formatting, CI and internal refactors get no changeset.
