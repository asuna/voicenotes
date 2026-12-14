# Hand a failing transcription run to a configured fallback provider

ADR-0002 deliberately avoided automatic cross-provider fallback so an operator
keeps explicit control over cost, privacy boundaries, and output quality. This
ADR supersedes that clause for transcription only.

A workspace or instance may configure a second Transcription Provider — the
fallback. When the primary provider fails, the processing stage retries it up to
the configured budget; once that budget is spent, or immediately for a failure
the same provider will repeat (bad credential, rejected request, inaudible
audio), the stage re-queues with the fallback's snapshot. Only a fallback that
also fails ends the stage and notifies the user.

Provenance stays explicit: each processing attempt records the provider that
actually ran, the stage snapshot records the active slot, and the transcript and
version surface name the provider and model that produced the text. Selecting a
fallback is therefore an explicit cost and residency decision, not a silent one.

_Superseded in part by ADR-0008: summary may now hand over to a configured fallback provider automatically._

Summary and embedding keep the explicit-failure behavior of ADR-0002: their
output is derived text and vectors where a silent provider change is harder to
justify and cheap to retry manually.
