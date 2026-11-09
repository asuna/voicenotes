# Browser Loopback Recording (系统环回内录)

Status: resolved

## Goal

Let the user capture what the system is playing (loopback / 内录) from the browser and turn it into a Voice Session that runs the normal transcribe → note pipeline — without installing any desktop software.

## Approach

- Capture via `getDisplayMedia({ video: true, audio: … })`; video tracks are dropped immediately, only the loopback audio track is kept.
- Record with `MediaRecorder` (`audio/webm;codecs=opus`, falling back to `audio/ogg;codecs=opus`), 5 s timeslice.
- Stream to the existing resumable upload API while recording: each chunk is a `PUT /api/uploads/sessions/:id/parts?offset=N` part, strictly ordered, 3 retries with backoff; `sizeBytes` unknown at creation (optional field), completion omits the client checksum (server computes SHA-256 from stored bytes).
- Completion calls `POST /api/uploads/sessions/:id/complete` and navigates to the new Voice Session.
- Pause/resume via `MediaRecorder.pause()/resume()`; the browser's own "Stop sharing" affordance behaves like stop.
- Processing options default to automatic (`transcriptLanguage` selectable, `speakerMode: auto`, `autoNote: true`); the compact UI keeps start latency low.
- Cancel deletes the open upload session and discards the recording.

## Amendment (found during implementation)

One API change was required after all: Chrome's MediaRecorder emits WebM without a
container Duration, and `probeMedia` treated any unknown duration as
`media_corrupt`, so completion of every browser recording failed. `probeMedia`
now falls back to stream duration and, when that is also absent, measures by
stream-copying into a throwaway Matroska file (no re-encode, explicit timeouts)
before declaring corruption. The recorded fixture lives at
`apps/api/test/fixtures/loopback-live-recording.webm`.

## Platform reality (browser capture)

- Chrome/Edge on Windows: true system audio ("Entire screen" + share system audio).
- Chrome on Linux (PipeWire/portal): monitor of the output device.
- Chrome 141+ on macOS 14.2+ (Feb 2026): system audio via Core Audio taps, no virtual device needed; older macOS/Chrome builds fall back to tab audio only (BlackHole remained the workaround before that).
- Non-Chromium browsers and non-secure contexts: unsupported → visible hint, feature disabled.

## Invariants

- No API changes: the loopback path only uses existing upload-session endpoints; the server keeps sniffing real bytes (`webm`/`ogg` both supported).
- Workspace scoping, CSRF, and rate limiting are inherited from the existing endpoints.
- Uploaded bytes are never re-sent from memory; chunks are dropped after server confirmation (bounded memory).

## Out of scope

- Microphone mixing (loopback only, per decision).
- Resume-after-page-reload of an in-flight recording (the MediaRecorder stream dies with the page; the open upload session simply expires via its normal TTL).
- Native desktop recorder agent (possible later phase; see Comments).
