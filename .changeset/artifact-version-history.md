---
'voicenotes': minor
---

Keep a version history for the transcript, note and mind map. Every write of
one of those artifacts — transcription, generation, a manual edit, an accepted
preview, or a restore — leaves an immutable snapshot behind (newest 20 per
artifact), and each panel's **History** button lets you read an earlier version
and restore it. Restoring is itself recorded as a new version, so it can be
undone the same way.

Migration: `artifact_versions` is a new table with no backfill — history starts
at the first write after upgrading. Existing transcripts, notes and mind maps
are untouched.
