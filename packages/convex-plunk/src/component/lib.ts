import type { FunctionHandle } from "convex/server";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

function workerHandle(value: string): FunctionHandle<"action", { id: string }> {
  if (!value.startsWith("function://"))
    throw new Error("Invalid worker function handle");
  // Convex serializes handles as strings. Validate the prefix at this framework boundary.
  return value as FunctionHandle<"action", { id: string }>;
}

import { isEmail, validateMessage } from "../client/transport.js";
import { internal } from "./_generated/api.js";
import {
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from "./_generated/server.js";
import { emailFields, message, restrictionFields, route } from "./schema.js";

function normalize(email: string) {
  return email.trim().toLowerCase();
}
const retryWindow = 23 * 60 * 60 * 1000;
function findRestriction(ctx: QueryCtx, email: string, route?: string) {
  return ctx.db
    .query("restrictions")
    .withIndex("by_route_email", (q) => q.eq("route", route).eq("email", email))
    .unique();
}

async function saveRestriction(
  ctx: MutationCtx,
  args: {
    email: string;
    route?: string;
    blocked: boolean;
    marketingUnsubscribed: boolean;
  },
) {
  const row = await findRestriction(ctx, args.email, args.route);
  // Keep a monotonic revision even for writes in the same millisecond.
  const value = {
    ...args,
    updatedAt: Math.max(Date.now(), (row?.updatedAt ?? 0) + 1),
  };
  if (row) await ctx.db.patch(row._id, value);
  else await ctx.db.insert("restrictions", value);
}

function byProvider(ctx: QueryCtx, providerId: string, route?: string) {
  return ctx.db
    .query("emails")
    .withIndex("by_route_provider", (q) =>
      q.eq("route", route).eq("providerId", providerId),
    )
    .first();
}

async function deliveryState(
  ctx: QueryCtx,
  providerId: string,
  email: string,
  route?: string,
) {
  for (const [type, state] of [
    ["email.complaint", "complained"],
    ["email.bounce", "bounced"],
    ["email.delivery", "delivered"],
  ] as const) {
    const event = await ctx.db
      .query("events")
      .withIndex("by_delivery", (q) =>
        q
          .eq("route", route)
          .eq("providerId", providerId)
          .eq("email", email)
          .eq("type", type),
      )
      .first();
    if (event) return state;
  }
  return "accepted";
}

const idArg = { id: v.id("emails") };
export const enqueue = mutation({
  returns: v.id("emails"),
  args: {
    key: v.string(),
    message,
    route,
    maxAttempts: v.optional(v.number()),
    worker: v.string(),
    testMode: v.boolean(),
    scheduledAt: v.number(),
    intervalMs: v.number(),
  },
  handler: async (ctx, args) => {
    validateMessage(args.message);
    const maxAttempts = args.maxAttempts ?? 5;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20)
      throw new Error("maxAttempts must be an integer from 1 to 20");
    if (args.route !== undefined && !args.route.trim())
      throw new Error("Invalid route");
    if (!args.key.trim() || args.key.length > 200)
      throw new Error("Provide a key of 1–200 characters");
    if (
      !Number.isFinite(args.scheduledAt) ||
      !Number.isFinite(args.intervalMs) ||
      args.intervalMs < 100
    )
      throw new Error("Invalid scheduling configuration");
    const existing = await ctx.db
      .query("emails")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();
    const normalized = { ...args.message, to: normalize(args.message.to) };
    if (existing) {
      if (
        JSON.stringify(existing.message) !== JSON.stringify(normalized) ||
        existing.testMode !== args.testMode ||
        existing.worker !== args.worker ||
        existing.route !== args.route
      )
        throw new Error("Idempotency key conflicts with another message");
      return existing._id;
    }
    const now = Date.now();
    const slot = await ctx.db
      .query("slots")
      .withIndex("by_route", (q) => q.eq("route", args.route))
      .unique();
    const scheduledAt =
      args.scheduledAt > now
        ? args.scheduledAt
        : Math.max(now, slot?.nextAt ?? 0);
    // A future notification must not reserve today's entire dispatch queue.
    if (args.scheduledAt <= now) {
      if (slot)
        await ctx.db.patch(slot._id, { nextAt: scheduledAt + args.intervalMs });
      else
        await ctx.db.insert("slots", {
          route: args.route,
          nextAt: scheduledAt + args.intervalMs,
        });
    }
    const id = await ctx.db.insert("emails", {
      key: args.key,
      message: normalized,
      route: args.route,
      maxAttempts,
      worker: args.worker,
      intervalMs: args.intervalMs,
      testMode: args.testMode,
      state: "queued",
      attempts: 0,
      createdAt: now,
      updatedAt: now,
      scheduledAt,
    });
    const jobId = await ctx.scheduler.runAt(
      scheduledAt,
      workerHandle(args.worker),
      { id },
    );
    await ctx.db.patch(id, { jobId });
    await ctx.scheduler.runAt(scheduledAt + 60000, internal.lib.recover, {
      id,
      attempts: 0,
    });
    return id;
  },
});
const storedEmail = {
  ...emailFields,
  _id: v.id("emails"),
  _creationTime: v.number(),
};
export const get = query({
  args: { ...idArg, route },
  returns: v.union(v.null(), v.object(storedEmail)),
  handler: async (ctx, { id, route }) => {
    const row = await ctx.db.get(id);
    return row?.route === route ? row : null;
  },
});
export const claim = mutation({
  returns: v.union(v.null(), v.object({ ...storedEmail, token: v.number() })),
  args: { ...idArg, route },
  handler: async (ctx, { id, route }) => {
    const row = await ctx.db.get(id);
    if (row?.state !== "queued" || row.scheduledAt > Date.now()) return null;
    if (row.route !== route)
      throw new Error("Worker route does not match queued message");
    if (
      row.firstAttemptAt !== undefined &&
      Date.now() >= row.firstAttemptAt + retryWindow
    ) {
      await ctx.db.patch(id, {
        state: "failed",
        error: "Retry window expired",
        updatedAt: Date.now(),
      });
      return null;
    }
    const restriction = await findRestriction(ctx, row.message.to, route);
    if (restriction?.blocked) {
      await ctx.db.patch(id, { state: "suppressed", updatedAt: Date.now() });
      return null;
    }
    const dispatch = await ctx.db
      .query("dispatch")
      .withIndex("by_route", (q) => q.eq("route", route))
      .unique();
    if (dispatch && dispatch.nextAt > Date.now()) {
      const jobId = await ctx.scheduler.runAt(
        dispatch.nextAt,
        workerHandle(row.worker),
        { id },
      );
      await ctx.db.patch(id, { scheduledAt: dispatch.nextAt, jobId });
      await ctx.scheduler.runAt(dispatch.nextAt + 60000, internal.lib.recover, {
        id,
        attempts: row.attempts,
      });
      return null;
    }
    if (dispatch)
      await ctx.db.patch(dispatch._id, { nextAt: Date.now() + row.intervalMs });
    else
      await ctx.db.insert("dispatch", {
        route,
        nextAt: Date.now() + row.intervalMs,
      });
    const token = row.attempts + 1;
    await ctx.db.patch(id, {
      state: "processing",
      attempts: token,
      token,
      firstAttemptAt: row.firstAttemptAt ?? Date.now(),
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(60000, internal.lib.expire, { id, token });
    return { ...row, token };
  },
});
export const expire = internalMutation({
  args: { ...idArg, token: v.number() },
  handler: async (ctx, { id, token }) => {
    const row = await ctx.db.get(id);
    if (row?.state === "processing" && row.token === token)
      await ctx.db.patch(id, {
        state: "uncertain",
        error: "Worker lease expired; reconcile before resending",
        updatedAt: Date.now(),
      });
  },
});
export const finish = mutation({
  args: {
    ...idArg,
    token: v.number(),
    outcome: v.union(
      v.object({ kind: v.literal("accepted"), providerId: v.string() }),
      v.object({ kind: v.literal("test") }),
      v.object({ kind: v.literal("retry"), delayMs: v.number() }),
      v.object({ kind: v.literal("failed"), error: v.string() }),
      v.object({ kind: v.literal("uncertain"), error: v.string() }),
    ),
  },
  handler: async (ctx, { id, token, outcome }) => {
    const row = await ctx.db.get(id);
    if (!row || row.token !== token || row.state !== "processing") return;
    const now = Date.now();
    if (outcome.kind === "retry") {
      const at =
        now +
        (Number.isFinite(outcome.delayMs)
          ? Math.max(outcome.delayMs, 1000)
          : 30000);
      if (
        row.attempts >= (row.maxAttempts ?? 5) ||
        at >= (row.firstAttemptAt ?? now) + retryWindow
      ) {
        await ctx.db.patch(id, {
          state: "failed",
          error: "Rate-limit retry budget exhausted",
          updatedAt: now,
        });
        return;
      }
      const jobId = await ctx.scheduler.runAt(at, workerHandle(row.worker), {
        id,
      });
      await ctx.db.patch(id, {
        state: "queued",
        scheduledAt: at,
        jobId,
        updatedAt: now,
      });
      await ctx.scheduler.runAt(at + 60000, internal.lib.recover, {
        id,
        attempts: row.attempts,
      });
      return;
    }
    if (outcome.kind === "accepted") {
      const existing = await byProvider(ctx, outcome.providerId, row.route);
      if (!outcome.providerId.trim() || (existing && existing._id !== id)) {
        await ctx.db.patch(id, {
          state: "uncertain",
          error: "Invalid or conflicting provider ID",
          updatedAt: now,
        });
        return;
      }
    }
    await ctx.db.patch(id, {
      state:
        outcome.kind === "accepted"
          ? await deliveryState(
              ctx,
              outcome.providerId,
              row.message.to,
              row.route,
            )
          : outcome.kind,
      updatedAt: now,
      ...(outcome.kind === "accepted"
        ? { providerId: outcome.providerId }
        : {}),
      ...("error" in outcome ? { error: outcome.error } : {}),
    });
  },
});
export const cancel = mutation({
  args: { ...idArg, route },
  returns: v.boolean(),
  handler: async (ctx, { id, route }) => {
    const row = await ctx.db.get(id);
    if (row?.state !== "queued" || row.route !== route) return false;
    if (row.jobId) await ctx.scheduler.cancel(row.jobId);
    await ctx.db.patch(id, { state: "cancelled", updatedAt: Date.now() });
    return true;
  },
});
export const restrict = mutation({
  args: {
    email: v.string(),
    route,
    blocked: v.boolean(),
    marketingUnsubscribed: v.boolean(),
  },
  handler: async (ctx, args) => {
    const email = normalize(args.email);
    if (!isEmail(email)) throw new Error("Invalid recipient email");
    await saveRestriction(ctx, { ...args, email });
  },
});
export const restriction = query({
  args: { email: v.string(), route },
  returns: v.union(
    v.null(),
    v.object({
      ...restrictionFields,
      _id: v.id("restrictions"),
      _creationTime: v.number(),
    }),
  ),
  handler: (ctx, args) =>
    findRestriction(ctx, normalize(args.email), args.route),
});

// Only an explicit, confirmed opt-in may remove a marketing denial.
// A concurrent complaint, bounce or opt-out wins over a stale response.
export const subscription = mutation({
  args: {
    email: v.string(),
    route,
    change: v.union(
      v.object({ subscribed: v.literal(false) }),
      v.object({
        subscribed: v.literal(true),
        revision: v.union(v.null(), v.number()),
      }),
    ),
  },
  returns: v.boolean(),
  handler: async (ctx, { email: input, route, change }) => {
    const email = normalize(input);
    if (!isEmail(email)) throw new Error("Invalid recipient email");
    const row = await findRestriction(ctx, email, route);
    if (
      change.subscribed &&
      (row?.blocked || change.revision !== (row?.updatedAt ?? null))
    )
      return false;
    await saveRestriction(ctx, {
      email,
      route,
      blocked: row?.blocked ?? false,
      marketingUnsubscribed: !change.subscribed,
    });
    return true;
  },
});

export const event = mutation({
  args: {
    key: v.string(),
    route,
    type: v.string(),
    providerId: v.optional(v.string()),
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const { type, providerId, route, key } = args;
    const email = normalize(args.email);
    if (
      !isEmail(email) ||
      !key.trim() ||
      ![
        "email.delivery",
        "email.complaint",
        "email.bounce",
        "contact.subscribed",
        "contact.unsubscribed",
      ].includes(type) ||
      (providerId !== undefined && !providerId.trim()) ||
      (type === "email.delivery" && !providerId)
    )
      throw new Error("Invalid Plunk event");
    const duplicate = await ctx.db
      .query("events")
      .withIndex("by_route_key", (q) => q.eq("route", route).eq("key", key))
      .unique();
    if (duplicate && type !== "contact.unsubscribed") return false;
    if (!duplicate)
      await ctx.db.insert("events", { ...args, email, receivedAt: Date.now() });
    if (
      type === "email.complaint" ||
      type === "email.bounce" ||
      type === "contact.unsubscribed"
    ) {
      const existing = await findRestriction(ctx, email, route);
      // Identical unsubscribe payloads can recur after a fresh opt-in.
      if (duplicate && existing?.marketingUnsubscribed) return false;
      await saveRestriction(ctx, {
        email,
        route,
        blocked: existing?.blocked === true || type !== "contact.unsubscribed",
        marketingUnsubscribed: true,
      });
    }
    if (providerId && type.startsWith("email.")) {
      const row = await byProvider(ctx, providerId, route);
      if (row && row.message.to === email) {
        const state = await deliveryState(ctx, providerId, email, route);
        if (state !== row.state)
          await ctx.db.patch(row._id, { state, updatedAt: Date.now() });
      }
    }
    return true;
  },
});
export const cleanup = mutation({
  args: { before: v.number() },
  handler: async (ctx, { before }) => {
    if (!Number.isFinite(before) || before > Date.now() - 86400000)
      throw new Error("Retain deduplication records for at least 24 hours");
    let removed = 0;
    for (const state of [
      "accepted",
      "delivered",
      "bounced",
      "complained",
      "failed",
      "test",
      "cancelled",
      "suppressed",
    ] as const) {
      const rows = await ctx.db
        .query("emails")
        .withIndex("by_state_updated", (q) =>
          q.eq("state", state).lt("updatedAt", before),
        )
        .take(50);
      for (const row of rows) {
        await ctx.db.delete(row._id);
        removed++;
      }
    }
    return removed;
  },
});

export const recover = internalMutation({
  args: { ...idArg, attempts: v.number() },
  handler: async (ctx, { id, attempts }) => {
    const row = await ctx.db.get(id);
    if (
      row?.state !== "queued" ||
      row.attempts !== attempts ||
      row.scheduledAt + 60000 > Date.now()
    )
      return;
    if ((row.recoveries ?? 0) >= 5) {
      await ctx.db.patch(id, {
        state: "failed",
        error: "Worker did not claim after five recoveries",
        updatedAt: Date.now(),
      });
      return;
    }
    // Scheduled actions can fail before their first mutation. No claim means no send occurred.
    const at = Date.now() + 1000;
    const jobId = await ctx.scheduler.runAt(at, workerHandle(row.worker), {
      id,
    });
    await ctx.db.patch(id, {
      jobId,
      scheduledAt: at,
      recoveries: (row.recoveries ?? 0) + 1,
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAt(at + 60000, internal.lib.recover, {
      id,
      attempts,
    });
  },
});
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) =>
    ctx.db.query("emails").order("desc").paginate(args.paginationOpts),
});
export const resolveUncertain = mutation({
  args: {
    ...idArg,
    resolution: v.union(
      v.object({ kind: v.literal("accepted"), providerId: v.string() }),
      v.object({ kind: v.literal("failed"), reason: v.string() }),
    ),
  },
  handler: async (ctx, { id, resolution }) => {
    const row = await ctx.db.get(id);
    if (row?.state !== "uncertain")
      throw new Error("Only uncertain records can be reconciled");
    if (resolution.kind === "accepted") {
      if (!resolution.providerId.trim())
        throw new Error("Provide a provider ID");
      const existing = await byProvider(ctx, resolution.providerId, row.route);
      if (existing && existing._id !== id)
        throw new Error("Provider ID belongs to another record");
      await ctx.db.patch(id, {
        state: await deliveryState(
          ctx,
          resolution.providerId,
          row.message.to,
          row.route,
        ),
        providerId: resolution.providerId,
        error: undefined,
        updatedAt: Date.now(),
      });
    } else
      await ctx.db.patch(id, {
        state: "failed",
        error: resolution.reason,
        updatedAt: Date.now(),
      });
  },
});
