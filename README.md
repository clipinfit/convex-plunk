# Convex Plunk

Queue transactional email, manage contacts and subscriptions, and trigger [Plunk](https://www.useplunk.com/) workflows from Convex.

```sh
npm install @clipin/convex-plunk convex
```

[Website](https://convex-plunk.vercel.app) · [Documentation](https://convex-plunk.vercel.app/docs) · [Installation and API](packages/convex-plunk/README.md) · [Example backend](packages/example-backend/convex/emails.ts) · [Changelog](CHANGELOG.md)

## Features

- Store email jobs and delivery states in Convex.
- Schedule messages and cancel queued jobs.
- Prevent duplicate queue entries with stable business keys.
- Control dispatch spacing and retry rate-limited requests.
- Record deliveries, permanent bounces and complaints from authenticated webhooks.
- Update contact fields and record verified opt-ins and opt-outs.
- Track custom events with stable keys for Plunk workflows.
- Keep scheduling and restrictions separate for each Plunk project.
- Render templates with React Email and keep your existing preview workflow.

Test mode is enabled by default and makes no provider requests. Live sends require a Plunk API key and a verified sending domain.

See the [package guide](packages/convex-plunk/README.md) for setup and API usage. The [documentation source](apps/web/content/docs) covers scheduling, delivery states, restrictions, and webhooks.

## Scope

The component sends one transactional email per job. Contact and event methods run directly in host actions. Your application controls consent and reconciliation. Campaigns, segments, attachments and provider templates remain outside the component. Plunk generates the plain-text alternative from the supplied HTML.

An accepted API request does not prove delivery. Network failures and ambiguous responses produce an `uncertain` record for inspection. The component does not automatically resend these messages.

## Plunk workflows

Call these methods from trusted internal actions. The default test mode makes no provider requests. For live events use `PLUNK_API_KEY` and `PLUNK_PUBLIC_KEY` from the same project.

```ts
// Update fields without enrolling a new contact in marketing.
await plunk.upsertContact(ctx, { email, data: { plan: "pro" } });

// A verified subscription is required for workflow events.
const result = await plunk.track(ctx, {
  email,
  event: "purchase",
  idempotencyKey: `purchase:${orderId}`,
  data: { orderId: { value: orderId, persistent: false } },
});
```

See the [contact and subscription guide](apps/web/content/docs/contacts.mdx) for `subscribe`, `unsubscribe`, event suppression and error handling. For a common transactional queue across Plunk and Resend, see [Convex Emails](https://www.convex.dev/components/clipin/convex-emails).

## Development

Use Node.js 22 or later and Bun 1.4.0.

```sh
bun install --frozen-lockfile
bun run build
bun run typecheck
bun run test
bun run lint
bun run pack:check
```

These checks need no provider credentials. The package check installs a temporary tarball in a fresh consumer and verifies its exports, types, and test helper.

To run the example backend, keep this command active:

```sh
CONVEX_AGENT_MODE=anonymous bunx convex dev
```

The example defaults to offline mode. Queue a message from another terminal:

```sh
bunx convex run emails:enqueue '{"key":"example:001","to":"reader@example.com"}'
```

Use the returned ID with `emails:status`. A completed offline job has `state: "test"`.

To regenerate component types:

```sh
bun run --cwd packages/convex-plunk codegen
bun run build
```

## Website

Run `bun run dev` and open <http://localhost:3016>. The homepage is at `/` and documentation is at `/docs`. The website needs no provider credentials or running Convex backend.

## Repository structure

- `packages/convex-plunk`: component, host client, and tests.
- `packages/example-backend`: example Convex application.
- `apps/web`: website and searchable documentation.
- `scripts/check-package.mjs`: package installation check.

See [Contributing](CONTRIBUTING.md) and [Releasing](RELEASING.md) for maintenance instructions.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

This is an independent component. It is not an official Convex or Plunk integration.
