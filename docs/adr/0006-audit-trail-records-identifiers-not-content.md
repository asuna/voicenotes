# Record identifiers and safe summaries in the audit trail

User actions that change content, configuration, or membership append a row to `audit_events`: actor, workspace, action name, resource kind and id, timestamp, and a short safe summary (a tag name, a version number, a term count). Note bodies, transcript text, credentials, and provider secrets never enter the trail, so an administrator can answer "who changed this, and when" without the audit table becoming a second copy of the product's private content.

The trail is written synchronously by the route that performs the change (not by a background job), which keeps the record aligned with the mutation and avoids a queue dependency for security-relevant evidence. The System Administrator reads it through a server-paged data table on /ops; paging, filtering, and sorting run in SQL because the log is append-only and unbounded.
