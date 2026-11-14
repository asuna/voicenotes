---
'voicenotes': patch
---

Add an API reference at `/docs`, rendered by Scalar. The OpenAPI 3.1 document
is generated from the API's own route table and served to signed-in users at
`/api/openapi.json`, so it always matches what this instance can do; the API
tests fail when a route ships without a description. No new configuration.
