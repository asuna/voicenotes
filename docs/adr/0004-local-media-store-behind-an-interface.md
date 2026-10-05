# Put local media storage behind an opaque-key interface

The first release stores uploads in a Docker-mounted local volume and therefore targets one application node, but business tables retain only opaque storage keys and all media operations go through `MediaStore`. This avoids premature S3 complexity while preserving a credible path to an S3-compatible implementation without changing domain ownership or media references.
