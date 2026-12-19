import { Plunk } from "@clipin/convex-plunk";
import { v } from "convex/values";
import { components, internal } from "./_generated/api.js";
import {
  httpAction,
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server.js";
export const plunk = new Plunk(components.plunk, {
  testMode: process.env.PLUNK_TEST_MODE !== "false",
});
export const deliver = plunk.worker();
export const enqueue = internalMutation({
  args: {
    key: v.string(),
    to: v.string(),
    scheduledAt: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<string> =>
    plunk.sendEmail(ctx, {
      idempotencyKey: args.key,
      worker: internal.emails.deliver,
      from: process.env.PLUNK_FROM ?? "hello@example.com",
      to: args.to,
      subject: "Convex Plunk example",
      html: "<h1>Hello from Convex Plunk</h1><p>Your email queue is working.</p>",
      scheduledAt: args.scheduledAt,
    }),
});
export const webhook = httpAction(async (ctx, req) =>
  plunk.handleWebhook(ctx, req),
);

// Keep recipient records accessible only through trusted server functions.
export const status = internalQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => plunk.getStatus(ctx, id),
});

export const cancel = internalMutation({
  args: { id: v.string() },
  handler: (ctx, { id }) => plunk.cancel(ctx, id),
});
export const restrict = internalMutation({
  args: {
    email: v.string(),
    blocked: v.boolean(),
    marketingUnsubscribed: v.boolean(),
  },
  handler: (ctx, args) => plunk.setRestriction(ctx, args),
});
export const restriction = internalQuery({
  args: { email: v.string() },
  handler: (ctx, args) => ctx.runQuery(components.plunk.lib.restriction, args),
});

// These are server-only examples. The host must verify consent before opt-in.
export const syncContact = internalAction({
  args: { email: v.string(), plan: v.string() },
  handler: (ctx, { email, plan }) =>
    plunk.upsertContact(ctx, { email, data: { plan } }),
});
export const preferences = internalAction({
  args: {
    email: v.string(),
    change: v.union(
      v.object({ subscribed: v.literal(true), consent: v.literal(true) }),
      v.object({ subscribed: v.literal(false) }),
    ),
  },
  handler: (ctx, { email, change }) =>
    change.subscribed
      ? plunk.subscribe(ctx, { email, consent: change.consent })
      : plunk.unsubscribe(ctx, { email }),
});
export const trackPurchase = internalAction({
  args: { email: v.string(), orderId: v.string() },
  handler: (ctx, { email, orderId }) =>
    plunk.track(ctx, {
      email,
      event: "purchase",
      idempotencyKey: `purchase:${orderId}`,
      data: { orderId: { value: orderId, persistent: false } },
    }),
});
