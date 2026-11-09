# Browser Microphone Recording (网页录音/麦克风)

Status: resolved
## Goal

Add microphone recording to the same home-page capture surface: record the
user's voice with `getUserMedia`, stream it through the identical
resume-upload pipeline, and land in a Voice Session like any other recording.

## Approach

- The home-page "内录系统声音" card is refactored into a unified **录音
  (Record audio)** card with two actions: 录麦克风 (microphone) and 录系统声音
  (system loopback). Both share one phase machine, one live uploader, and the
  same UI (timer, uploaded bytes, pause/resume, discard, stop-and-transcribe).
- Mic capture uses `getUserMedia({ audio: … })` with browser DSP **enabled**
  (echo cancellation, noise suppression, auto gain) — unlike loopback, where
  the feed is already a final mix.
- Per-source filename prefixes: 语音录音/Voice recording (mic),
  系统内录/System loopback (loopback).
- Per-source error mapping: mic permission denial gets its own hint;
  loopback keeps the existing no-audio / denied hints.
- Capability detection is per source: browsers without `getDisplayMedia`
  (Firefox, mobile) can still record the microphone; the system-audio button
  is disabled individually.

## Out of scope

- Mic + system mixing (deferred from the loopback ticket).
- Input-device picker (BlackHole / multi-mic selection) — a later addition if
  requested.
