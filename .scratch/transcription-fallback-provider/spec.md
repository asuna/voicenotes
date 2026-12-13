# Transcription Fallback Provider

## What

Transcription currently fails as soon as the selected provider fails once; the
user has to notice the failure and retry manually. This feature adds an optional
second transcription provider (the fallback) that processing switches to when
the primary provider keeps failing, and adds AssemblyAI as a transcription
provider so it can serve as that fallback.

## Requirements

- A provider configuration can be saved in the `primary` or `fallback` role;
  the fallback role exists only for the transcription capability.
- The fallback is resolved per role: workspace override first, then instance
  default, independently from the primary.
- AssemblyAI is registered for transcription: upload → submit → poll, normalized
  into the same transcript segments as the existing adapters.
- A failed transcription attempt automatically retries the primary. After the
  configured attempt budget (default 2) the run hands over to the configured
  fallback. A failure the same provider will repeat (bad credential, rejected
  request, no speech) skips the retries and hands over immediately.
- Once the fallback itself fails — or no fallback is configured — the stage
  fails as before, and only then is the failure notification created.
- Attempts record the provider that actually ran; the transcript and version
  snapshot record it too.
- A manual retry or retranscription starts a fresh run with the primary and a
  fresh retry budget.
