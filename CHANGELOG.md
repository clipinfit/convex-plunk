# Changelog

## 0.0.2 — 2026-12-19

- Added Plunk contact search, pagination, creation, updates and deletion. New contacts start unsubscribed when created with `upsertContact`.
- Added opt-in and opt-out actions and custom event tracking with stable event keys. Tracking requires a subscribed contact and both project keys.
- Added optional project routes, configurable attempt limits and a 23-hour retry deadline. Long Retry-After values are honored. HTTP 408 and conflicting provider IDs require review.
- Added `bounced` and `complained` message states and typed status results. Earlier and later webhooks follow the same precedence.
- When upgrading, regenerate Convex bindings, update status validators and keep the original worker on its unnamed route. No changes to existing scheduled arguments are needed.

## 0.0.1 — 2026-11-01

Initial implementation with a transactional outbox, safe offline mode, scheduling, dispatch pacing, suppression, webhook ingestion, and uncertain-outcome tracking.
