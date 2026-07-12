# Field Notes: Migrating the Billing Service

Last quarter we finally moved the billing service off the legacy monolith.
This document sumarizes what went well, what went sideways, and what we
would do diferently next time.

## What went well

The strangler-fig approach paid off. We routed read traffic through the new
service for three weeks before touching writes, which surfaced two schema
mismatches while they were still harmless. Rollbacks were boring, and boring
is exactly what you want from a rollback.

Feature flags kept the blast radius small. Every cutover step could be
reversed in under a minute without a deploy.

## What went sideways

The invoice PDF renderer depended on a font that only existed on the old
hosts. Nobody noticed until a customer forwarded us an invoice full of
tofu characters. The lesson: render pipelines are part of the migration
surface, even when they feel like an afterthought.

We also underestimated the retry storm. When the queue drained after the
cutover pause, thousands of webhooks fired at once and briefly tipped over
a downstream partner. A simple jittered backoff would have prevented it.

## Next time

1. Inventory every asset the service touches, including fonts and templates.
2. Add jittered backoff to queue consumers before the migration, not after.
3. Keep the read-only shadow period at three weeks. It earned its keep.

The migration took eleven weeks end to end, two longer than planned, and
we would still call it a success.
