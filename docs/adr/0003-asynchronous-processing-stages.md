# Persist transcription and note generation as asynchronous stages

Transcription and note generation run as separate persisted, idempotent processing stages with child attempts, leases, cancellation requests, and independent retries. This is more machinery than executing work inside an HTTP request, but it supports multi-hour media, external API failures, crash recovery, accurate status, and retrying summary generation without paying to transcribe again.
