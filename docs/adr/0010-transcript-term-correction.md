# Correct transcript wording with workspace terms after transcription

After a transcription provider returns segments and before the transcript is
written or snapshotted, the pipeline runs an optional proofreading pass with the
workspace's configured Summary Provider (primary, then fallback) when the
workspace has terms or hotwords. The model receives the numbered segment texts
and the workspace term list and returns only changed segments, so timestamps,
speaker labels and segment boundaries stay untouched.

The pass is best-effort: a missing summary provider, an unreachable model or an
unusable response leaves the raw transcript in place instead of failing the
transcription stage. The corrected text is what the transcript and version
history store, and retranscription reads the current term list again.
