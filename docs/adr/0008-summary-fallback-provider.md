# Hand a failing summary run to a configured fallback provider

ADR-0007 added a fallback provider for transcription while keeping summary on
ADR-0002's explicit-failure behavior. This ADR supersedes that restriction for
summary.

A workspace or instance may configure a second Summary Provider — the fallback.
When the primary provider fails, the summary stage retries it up to the
configured budget (`VN_SUMMARY_FALLBACK_AFTER`, default 2) and then re-queues
with the fallback's snapshot. Failures the same provider will repeat (bad
credential, rejected request) skip straight to the fallback. Manual mind-map
and image-summary generation follow the same policy. A fallback that also fails
ends the stage and notifies the user.

Provenance stays explicit: processing attempts and the stage snapshot record the
active slot, and notes, mind maps and image summaries name the provider and
model that actually produced them. Summary and transcription resolve their
primary and fallback slots independently by role, workspace override before
instance default.

Embedding keeps the explicit-failure behavior of ADR-0002.
