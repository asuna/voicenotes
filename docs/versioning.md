# Versioning

Voice Notes ships **one product version**. It lives in the root `package.json`
and is managed by [Changesets](https://github.com/changesets/changesets); the app
and library packages are private, resolve through `workspace:*` and are listed
under `ignore`, so they never carry a version of their own.

```bash
pnpm changeset            # describe a change + pick its release level
pnpm changeset status     # what would the next release contain?
pnpm release              # changesets -> "chore(release): vX" -> follow-up commit that
                          # records that commit's hash in the changelog data
pnpm changeset:version    # manual variant: bump + CHANGELOG + release.generated.ts
pnpm changeset:tag        # tag the release commit (optional)
pnpm release:info         # regenerate apps/web/src/release.generated.ts on demand
```

`release.generated.ts` is committed: the sidebar reads it for the version chip and
the changelog panel, and it carries each release's commit hash plus the running
build. A release is two commits (the bump, then the annotation that records its
hash), because a commit cannot contain its own hash. Run `pnpm release` from a
clean tree; it refuses to start otherwise.

Agents must **never** edit `package.json` versions or `CHANGELOG.md` by hand —
`pnpm changeset:version` writes both.

## Version Impact Classification

This project uses a pragmatic product versioning policy based on Semantic
Versioning. The goal is to avoid unnecessary MINOR version increments for small
enhancements.

### MAJOR

Use `major` only for breaking changes that require users to modify existing
integrations, configurations or workflows.

Examples:

- Remove an existing public API.
- Change an incompatible configuration format.
- Change existing API contracts incompatibly.
- Remove supported functionality.

### MINOR

Use `minor` only for significant product capabilities or major feature
milestones.

Examples:

- Introduce a new major product module.
- Add a significant new business capability.
- Introduce a major CLI capability.
- Introduce a major API capability.

A minor release should represent meaningful product evolution, not every small
feature addition.

### PATCH

Use `patch` for backward-compatible improvements and maintenance.

Examples:

- Bug fixes.
- Performance improvements.
- Security fixes without breaking changes.
- Small feature enhancements.
- Optional configuration additions.
- Non-breaking API extensions.
- UI/UX improvements.
- CLI parameter additions.

### NONE

Do not create a changeset for:

- Documentation-only changes.
- Test-only changes.
- Internal refactoring without behavior changes.
- Code formatting.
- CI configuration changes.
- Development tooling changes.

### Decision Rules

1. Prefer PATCH for incremental improvements.
2. Reserve MINOR for meaningful product capabilities.
3. Use MAJOR only for actual breaking changes.
4. Never increase the version based on code size, number of files or
   development effort.
5. When uncertain between PATCH and MINOR, prefer PATCH unless the change
   represents a significant new product capability.
6. When uncertain about compatibility, explicitly report the risk instead of
   guessing.

### Changeset Requirements

Every user-visible change that requires a release must have a changeset.

Each changeset must contain:

- The correct release level.
- A concise user-facing description.
- The description in both UI languages: a `zh:` line followed by an indented
  `en:` line. The changelog panel shows the variant matching the UI language,
  so an English-only entry leaks English into the Chinese interface (untagged
  entries deliberately show in both).
- Relevant compatibility or migration information.

### Audience

The changelog is read by the person using the product, not by the person who
maintains it. A release note says what they can now do, or what stopped going
wrong — one or two sentences, no more.

Belongs in the **commit message**, never in the changeset:

- How it was done, and why it used to be broken: root causes, hypotheses, the
  internal sequence of events.
- Internal identifiers: log event names, stage/error codes, function, table and
  column names, file paths, feature flags used only in development.
- Development artifacts: tests added, migrations written, files touched.

Allowed, because the reader has to act on it:

- What the change does for a deployment in one plain sentence — a new setting,
  a required mount, a restore step. Keep it to the action, not its internals.
- A stable API error code or HTTP status when an integrator has to branch on it.

If a sentence would only make sense with the diff open, it belongs in the commit.

## Voice Notes specifics

- The versioned package is the workspace root (`voicenotes`), so the changelog
  lives at `CHANGELOG.md` in the repository root.
- Changesets that only move code around (renames, test reorganisations, docs)
  are skipped per NONE above; a bug fix that users notice is a `patch`.
- Database migrations do not change the version by themselves — version the
  user-visible capability they belong to.
- Deployment notes that operators must act on (env vars, mounts, restore steps)
  belong in the changeset description so they reach the changelog — the action
  only, in plain words, per **Audience** above.
