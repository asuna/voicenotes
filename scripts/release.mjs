// One-step release: apply the pending changesets, commit the version bump, then
// annotate the changelog with the release commit's hash.
//
// A commit cannot contain its own hash, so the annotation lands in a small
// follow-up commit: release commit -> regenerate -> "annotate" commit. The
// changelog panel then names a stable commit for every release.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function git(args, { capture = false } = {}) {
  return execFileSync('git', args, {
    cwd: repoRoot,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  })
    ?.toString()
    .trim();
}

const dirty = git(['status', '--porcelain'], { capture: true });
if (dirty) {
  console.error('release: the working tree has uncommitted changes.\n' + dirty);
  process.exit(1);
}

// 1) Apply the changesets (bumps package.json, rewrites CHANGELOG.md).
execFileSync('pnpm', ['changeset:version'], { cwd: repoRoot, stdio: 'inherit' });

const version = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).version;
git(['add', 'package.json', 'CHANGELOG.md', '.changeset', 'apps/web/src/release.generated.ts']);

// 2) The release commit itself.
git(['commit', '-m', `chore(release): v${version}`]);

// 3) Regenerate from the now-committed changelog and record that commit.
const releaseHash = git(['rev-parse', '--short', 'HEAD'], { capture: true });
execFileSync(process.execPath, [join(repoRoot, 'scripts', 'write-release-info.mjs')], {
  cwd: repoRoot,
  stdio: 'inherit',
});
git(['add', 'apps/web/src/release.generated.ts']);
git(['commit', '-m', `chore(release): annotate v${version} with ${releaseHash}`]);

console.log(`\nrelease: v${version} committed as ${releaseHash}`);
console.log('next: push, then optionally `pnpm changeset:tag`');
