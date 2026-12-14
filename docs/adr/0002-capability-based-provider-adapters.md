# Integrate AI providers through capability-specific adapters

Transcription and note generation use separate provider contracts, with instance defaults and optional workspace overrides resolved independently. Provider-specific adapters normalize results into domain objects, and failures never trigger automatic cross-provider fallback, preserving explicit control over cost, privacy boundaries, and output quality while leaving room for future local transcription.

_Superseded in part by ADR-0007 (transcription) and ADR-0008 (summary): both capabilities may hand over to a configured fallback provider automatically._
