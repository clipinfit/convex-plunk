# @clipin/convex-plunk

Queue transactional mail in Convex, track Plunk workflow events, manage contacts and sync subscription preferences.

[Website](https://convex-plunk.vercel.app) · [Documentation](https://convex-plunk.vercel.app/docs) · [Example backend](https://github.com/clipinfit/convex-plunk/blob/main/packages/example-backend/convex/emails.ts) · [Source](https://github.com/clipinfit/convex-plunk)

## Install

```sh
npm install @clipin/convex-plunk
```

Requires Convex 1.49 or later within major version 1.

## Mount the component

```ts
import { defineApp } from "convex/server";
import plunk from "@clipin/convex-plunk/convex.config.js";
const app = defineApp();
app.use(plunk);
export default app;
```

## Define the host worker and enqueue a message

```ts
import { Plunk } from "@clipin/convex-plunk";
import { components, internal } from "./_generated/api.js";
import { internalMutation } from "./_generated/server.js";

const plunk = new Plunk(components.plunk); // testMode defaults to true
export const deliver = plunk.worker();

export const welcome = internalMutation({
  args: {},
  handler: async (ctx): Promise<string> =>
    plunk.sendEmail(ctx, {
      idempotencyKey: "welcome:user-123:v1",
      worker: internal.emails.deliver,
      from: "hello@example.com",
      to: "reader@example.com",
      subject: "Welcome",
      html: "<p>Welcome.</p>",
    }),
});
```

Use a real business event identifier, not the static example key. Protect any host public mutation with application authorization. Component methods are trusted server APIs, not public user endpoints.

`testMode: true` records a `test` result without HTTP or credentials. To send real email, use `new Plunk(components.plunk, { testMode: false })` and set `PLUNK_API_KEY` in the host Convex deployment. The default API base is `https://next-api.useplunk.com`; `apiBaseUrl` can override it with an HTTPS URL. Confirm the endpoint for your provider account before live use.

Credentials remain in the host worker runtime. They are not stored in outbox records or scheduled arguments. For multiple Plunk projects, assign a stable `route` per project and use distinct credentials, workers and webhook endpoints. Keep queueing and worker configuration on the same instance.

The accepted message fields are plain-address `from`, one `to`, `subject`, `html`, optional single `replyTo`, and optional header map. React Email can render the HTML in a Node action before queueing. Local React Email previews are independent of the provider. Plunk generates the text alternative; there is no `text` override here. Attachments, display-name senders, provider templates, and campaigns are not implemented by this component.

## Scheduling and results

Pass a future Unix timestamp in milliseconds as `scheduledAt`. Local Convex scheduling has one owner; the adapter does not also schedule with the provider. `sendEmail` returns a component record ID, not proof of delivery.

- `plunk.getStatus(ctx, id)` reads the record.
- `plunk.cancel(ctx, id)` cancels queued work only.
- `components.plunk.lib.list` provides paginated server-side inspection.
- `components.plunk.lib.resolveUncertain` records verified provider acceptance or a confirmed failure. It does not resend.

Default spacing is 1,000 milliseconds. The minimum is 100 milliseconds. Set a slower `intervalMs` if your project requires it. Admission reservations and a dispatch gate spread sends. Concurrent calls cannot claim the same row. This does not override provider quotas or guarantee a specific delivery delay.

HTTP 429 retries keep the same record and provider key. The worker honors Retry-After with a one-second minimum and stops before 23 hours. Set `maxAttempts` from 1 to 20 (default 5), including the first claim. HTTP 408 and 409 are uncertain. Other HTTP 4xx errors stop. Network failures, 5xx, malformed success responses, and crashed claimed workers become uncertain. No automatic retry or cross-provider fallback occurs for these cases. The watchdog retries a worker that failed before claiming the message, up to five recovery schedules. Monitor queued age and uncertain outcomes.

## Contacts, subscriptions and workflow events

Use trusted **internal actions** for these direct calls. Only email delivery goes through the queue. Live calls require the project secret `PLUNK_API_KEY` (`apiKey`). Tracking also needs the same project's `PLUNK_PUBLIC_KEY` (`publicKey`) for [Plunk events](https://docs.useplunk.com/api-reference/public-api/trackEvent).

```ts
import { internalAction } from "./_generated/server.js";
import { v } from "convex/values";

// Reuse the Plunk instance above.
export const purchase = internalAction({
  args: { email: v.string(), orderId: v.string() },
  handler: (ctx, { email, orderId }) =>
    plunk.track(ctx, {
      email,
      event: "purchase",
      idempotencyKey: `purchase:${orderId}`,
      data: { orderId: { value: orderId, persistent: false } },
    }),
});
```

| Call                                                             | Effect                                                                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `plunk.upsertContact(ctx, { email, data })`                      | Create unsubscribed or patch an exact match without changing its preference. Data is optional.                        |
| `plunk.updateContact(ctx, { id, data })`                         | Patch fields by ID. A null value removes a field.                                                                     |
| `plunk.getContact(ctx, { id })`                                  | Read a contact by ID.                                                                                                 |
| `plunk.findContact(ctx, { email })`                              | Find an exact match across pages or return a null value.                                                              |
| `plunk.listContacts(ctx, { search, subscribed, cursor, limit })` | Optional filters. Read `contacts`, `cursor` and `hasMore`. Limit is 1–100.                                            |
| `plunk.deleteContact(ctx, { id })`                               | Permanently delete in Plunk. Local restrictions and jobs remain.                                                      |
| `plunk.subscribe(ctx, { email, consent: true })`                 | Record a verified opt-in. The host checks consent first. A block prevents this operation.                             |
| `plunk.unsubscribe(ctx, { email })`                              | Record a local marketing denial first, then opt out in Plunk.                                                         |
| `plunk.track(ctx, { email, event, idempotencyKey, data })`       | Trigger a custom workflow event. Data is optional. Use a unique key of 1–200 visible ASCII characters without spaces. |

Test mode returns `{ kind: "test" }` without HTTP or preference changes. Live success returns `{ kind: "ok", value }`. Tracking returns the contact and event IDs or `{ kind: "suppressed", reason }` for missing, restricted, unsubscribed or snoozed recipients. Ordinary event data can persist on a contact. Use the one-time format above for transient fields.

Serialize changes per address. Provider writes and Convex changes are separate. A failed opt-out leaves the local denial in place. A confirmed opt-in can clear an earlier marketing denial only if local restrictions have not changed during the request. Provider failures throw `PlunkError` with an HTTP status when available. Check both systems before retrying, including after a duplicate key (409). Direct calls have no automatic retry.

## Upgrade from 0.0.1

Keep the original worker, mount and unnamed route. Existing records keep working without a data migration. Regenerate Convex bindings. Allow `bounced` and `complained` in host validators. With a matching recipient, route and provider ID, complaints take precedence over permanent bounces, which take precedence over delivery. Conflicting provider IDs stop for manual review.

A new route starts with its own pacing, restrictions and provider IDs. Import restrictions before switching a sender. Never reassign a route to another account. Business keys, the administrative list and cleanup span the whole mount. Use separate mounts when you need separate access boundaries.

## Suppression and consent

`plunk.setRestriction(ctx, { email, blocked, marketingUnsubscribed })` imports local restrictions. A block suppresses queued transactional delivery. A marketing-only opt-out does not block an essential transactional message. This API does not change provider contacts.

Keep historical hard bounces and complaints blocked. Ordinary sends omit Plunk's `subscribed` property and never opt a contact into marketing. A subscribe webhook is recorded but cannot clear a local denial. Only an authorized host operation with evidence may clear a block.

The host owns consent evidence, campaign selection, unsubscribe links and reconciliation.

## Workflow webhooks

Route an HTTP action to `plunk.handleWebhook(ctx, request)`. Set `PLUNK_WEBHOOK_SECRET`, then configure the same `Authorization: Bearer ...` header on each Plunk workflow webhook step.

The handler accepts a normalized envelope with `type`, `contact.email`, and `event`. Configure a separate workflow for each supported trigger and add its literal `type` to the custom body. Plunk's default body does not include an event type.

```json
{
  "type": "email.bounce",
  "contact": { "email": "{{email}}" },
  "event": {
    "emailId": "{{event.emailId}}",
    "bounceType": "{{event.bounceType}}"
  }
}
```

Supported types are `email.delivery`, `email.bounce`, `email.complaint`, `contact.unsubscribed`, and `contact.subscribed`. Include `event.emailId` for message correlation. Contact events can use `{}` for `event`. Soft bounces are acknowledged without a permanent block. Hard bounces and complaints block the address. An unsubscribe caused by a bounce or complaint must include the matching email event workflow as well.

The receiver uses body hashes for replay deduplication per route. An identical opt-out after a new subscription restores the denial. It stores selected fields, not full message content. Plunk does not automatically retry failed workflow webhooks. Arrange periodic provider reconciliation before production use. The component does not supply that polling job.

## Retention

Jobs contain the full HTML message. Protect access to `getStatus` and list queries. Invitation links and other sensitive content remain readable until the job is deleted.

`components.plunk.lib.cleanup({ before })` deletes bounded batches of completed outbox records. It retains uncertain records and requires a cutoff at least 24 hours old. Keep records longer than your application's replay horizon: deleting a business key permits that key to enqueue again. Restrictions are never deleted by email cleanup. Event cleanup and automatic scheduling are not included yet.

## Tests

```ts
import { register } from "@clipin/convex-plunk/test";
register(t); // t is a convex-test instance
```

The test helper registers the component under `plunk`, or an explicit custom name. See the repository tests for host worker execution and fault cases.
