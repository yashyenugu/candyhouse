# 0001: Cursor pagination for list endpoints

## Context
Lists used `page` and `limit` with `skip()`. MongoDB walks every skipped row, so deep pages get slower,
and a row added or removed between two requests shifts the window: rows repeat or go missing.

## Decision
List endpoints take `cursor` and `limit` and return `{ items, nextCursor }`, newest first, ordered by
`(createdAt, _id)`. The cursor is an opaque base64url of those two values from the last row returned.
`_id` breaks ties. Rows without `createdAt` sort last and are still reachable.

Each list query has a compound index ending in `createdAt, _id`, so it is answered from the index with no
in-memory sort. Tests assert this with `explain()`.

order-service and product-service each keep their own copy of the helper: services do not share code.

## Consequences
- Page cost does not grow with depth.
- There is no "jump to page N" and no total count. The UI keeps a stack of cursors for Previous/Next.
- `page` is still accepted on candy and order lists for one release, then should be removed.
