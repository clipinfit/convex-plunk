import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
export const message = v.object({
  from: v.string(),
  to: v.string(),
  subject: v.string(),
  html: v.string(),
  replyTo: v.optional(v.string()),
  headers: v.optional(v.record(v.string(), v.string())),
});
export const state = v.union(
  v.literal("queued"),
  v.literal("processing"),
  v.literal("accepted"),
  v.literal("delivered"),
  v.literal("bounced"),
  v.literal("complained"),
  v.literal("failed"),
  v.literal("uncertain"),
  v.literal("cancelled"),
  v.literal("suppressed"),
  v.literal("test"),
);
export const route = v.optional(v.string());
export const restrictionFields = {
  route,
  email: v.string(),
  blocked: v.boolean(),
  marketingUnsubscribed: v.boolean(),
  updatedAt: v.number(),
};
export const emailFields = {
  key: v.string(),
  message,
  route,
  maxAttempts: v.optional(v.number()),
  worker: v.string(),
  intervalMs: v.number(),
  testMode: v.boolean(),
  state,
  attempts: v.number(),
  recoveries: v.optional(v.number()),
  createdAt: v.number(),
  updatedAt: v.number(),
  scheduledAt: v.number(),
  firstAttemptAt: v.optional(v.number()),
  providerId: v.optional(v.string()),
  error: v.optional(v.string()),
  jobId: v.optional(v.id("_scheduled_functions")),
  token: v.optional(v.number()),
};
export default defineSchema({
  emails: defineTable(emailFields)
    .index("by_key", ["key"])
    .index("by_route_provider", ["route", "providerId"])
    .index("by_state_updated", ["state", "updatedAt"]),
  restrictions: defineTable(restrictionFields).index("by_route_email", [
    "route",
    "email",
  ]),
  dispatch: defineTable({ route, nextAt: v.number() }).index("by_route", [
    "route",
  ]),
  slots: defineTable({ route, nextAt: v.number() }).index("by_route", [
    "route",
  ]),
  events: defineTable({
    route,
    key: v.string(),
    type: v.string(),
    providerId: v.optional(v.string()),
    email: v.string(),
    receivedAt: v.number(),
  })
    .index("by_route_key", ["route", "key"])
    .index("by_delivery", ["route", "providerId", "email", "type"]),
});
