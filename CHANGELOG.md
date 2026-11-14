# voicenotes

## 0.1.3

### Patch Changes

- c850457: Group the system administration page into shadcn tabs — users, audit log and
  system status — so the page no longer stacks every admin panel at once. The
  active tab lives in `?tab=` and only that tab's data is read and rendered.
- bdb354c: Replace the placeholder "VN" lettering with a real product mark — a waveform
  resolving into note lines — as the sidebar, sign-in and public-share badge and
  as the favicon. The master artwork is `apps/web/public/logo.svg`.

## 0.1.2

### Patch Changes

- The sidebar footer now shows the product version; clicking it opens the changelog,
  and every release entry names the commit that shipped it (the running build's hash
  is shown too). Regenerate the data with `pnpm release:info` — it runs automatically
  after `pnpm changeset:version`.

## 0.1.1

### Patch Changes

- Recordings stay playable when the media volume moves between releases: reads fall
  back to `VN_MEDIA_LEGACY_ROOTS`, a new `media:repair` command scans the database
  against the disk and re-links misplaced files, and the player reports a missing
  recording instead of a bare 404.
  
  Migration: for an environment affected by a moved volume, set
  `VN_MEDIA_LEGACY_ROOTS=/old/media` (comma separated) to restore playback
  immediately, then run
  `pnpm --filter @voicenotes/api media:repair --search /old/media --fix` to move the
  files back into `MEDIA_ROOT`.
- Fix playback and downloads of recordings that live in a Team Workspace. Requests
  that cannot carry a header — the audio stream, native export downloads — now
  resolve the workspace from the `vn_ws` cookie; previously they fell back to the
  Personal Workspace and answered "Recording not found." No configuration change
  is needed.
- UI refresh: native dropdowns became shadcn comboboxes, settings are grouped into
  tabs, the sessions sidebar uploads in the background with an in-place progress
  row, tags can be deleted from their chips, speaker renaming moved onto the speaker
  filters (double-click, with a tooltip), transcript search is collapsed by default,
  the mind map gained full-page and fullscreen modes, and phone layouts no longer
  scroll sideways.
