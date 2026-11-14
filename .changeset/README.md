# Changesets

The product carries **one version**, and it lives in the root `package.json`.
Changesets owns it:

- `pnpm changeset` — describe a user-visible change and pick `major` / `minor` /
  `patch` (see `docs/versioning.md` for the policy).
- `pnpm version` — apply the pending changesets: bump the root version, rewrite
  `CHANGELOG.md`, delete the consumed changeset files.
- `pnpm changeset status` — list what a release would contain (CI friendly).

The app and library packages (`apps/*`, `packages/*`, `e2e`) are listed under
`ignore`: they are private and resolved through `workspace:*`, so they never
carry their own version. Never edit `package.json` versions or `CHANGELOG.md` by
hand — let `pnpm version` write them.
