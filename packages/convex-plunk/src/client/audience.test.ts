/// <reference types="vite/client" />
import { defineSchema } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import {
  components,
  internal,
} from "../../../example-backend/convex/_generated/api.js";
import { register } from "../test.js";
import { Plunk, PlunkError } from "./index.js";

const modules = import.meta.glob("../../../example-backend/convex/**/*.ts");
const email = "reader+demo@example.com";
const contact = { id: "c1", email, subscribed: true, data: { plan: "pro" } };
const event = {
  email,
  event: "purchase",
  idempotencyKey: "purchase:1",
  data: { order: { value: 1, persistent: false } },
};
const lib = components.plunk.lib;
function setup(testMode = false) {
  const t = convexTest(defineSchema({}), modules);
  register(t);
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetcher);
  const plunk = new Plunk(components.plunk, {
    testMode,
    apiKey: "sk_test",
    publicKey: "pk_test",
    route: "app",
    apiBaseUrl: "https://api.example.com/base/",
  });
  return {
    t,
    plunk,
    fetcher,
    restriction: () => t.query(lib.restriction, { email, route: "app" }),
  };
}
const page = (...data: unknown[]) => Response.json({ data, hasMore: false });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("validates all actions offline without writing preferences or calling Plunk", async () => {
  const { t, plunk, restriction, fetcher } = setup(true);
  await t.action(async (ctx) => {
    const results = await Promise.all([
      plunk.listContacts(ctx),
      plunk.findContact(ctx, { email }),
      plunk.getContact(ctx, { id: "c1" }),
      plunk.upsertContact(ctx, { email }),
      plunk.updateContact(ctx, { id: "c1", data: {} }),
      plunk.deleteContact(ctx, { id: "c1" }),
      plunk.track(ctx, event),
      plunk.subscribe(ctx, { email, consent: true }),
      plunk.unsubscribe(ctx, { email }),
    ]);
    expect(results.every((r) => r.kind === "test")).toBe(true);
  });
  expect(await restriction()).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
it("runs the example backend in default offline mode", async () => {
  const { t, fetcher } = setup();
  vi.stubEnv("PLUNK_TEST_MODE", "true");
  expect(
    await t.action(internal.emails.syncContact, { email, plan: "pro" }),
  ).toEqual({ kind: "test" });
  expect(
    await t.action(internal.emails.preferences, {
      email,
      change: { subscribed: false },
    }),
  ).toEqual({ kind: "test" });
  expect(
    await t.action(internal.emails.trackPurchase, { email, orderId: "123" }),
  ).toEqual({ kind: "test" });
  expect(fetcher).not.toHaveBeenCalled();
});
it("creates unsubscribed contacts and verifies the returned preference", async () => {
  const { t, plunk, fetcher } = setup();
  fetcher
    .mockResolvedValueOnce(page())
    .mockResolvedValueOnce(
      Response.json({ ...contact, subscribed: false }, { status: 201 }),
    );
  const result = await t.action((ctx) =>
    plunk.upsertContact(ctx, {
      email: email.toUpperCase(),
      data: contact.data,
    }),
  );
  expect(result).toMatchObject({ kind: "ok", value: { subscribed: false } });
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
    email,
    subscribed: false,
    data: contact.data,
  });
});
it("matches the exact email across pages and patches only custom fields", async () => {
  const { t, plunk, fetcher } = setup();
  fetcher
    .mockResolvedValueOnce(
      Response.json({
        data: [{ ...contact, email: `other${email}` }],
        cursor: "x/y",
        hasMore: true,
      }),
    )
    .mockResolvedValueOnce(page(contact))
    .mockResolvedValueOnce(Response.json(contact));
  await t.action((ctx) =>
    plunk.upsertContact(ctx, { email, data: { oldPlan: null } }),
  );
  const params = new URL(String(fetcher.mock.calls[1][0])).searchParams;
  expect(params.get("search")).toBe(email);
  expect(params.get("cursor")).toBe("x/y");
  expect(fetcher.mock.calls[2]).toMatchObject([
    "https://api.example.com/base/contacts/c1",
    { method: "PATCH", body: JSON.stringify({ data: { oldPlan: null } }) },
  ]);
});
it("lists, reads, updates and removes a provider contact without erasing a local denial", async () => {
  const { t, plunk, fetcher, restriction } = setup();
  await t.mutation((ctx) =>
    plunk.setRestriction(ctx, {
      email,
      blocked: true,
      marketingUnsubscribed: true,
    }),
  );
  fetcher
    .mockResolvedValueOnce(page(contact))
    .mockResolvedValueOnce(Response.json(contact))
    .mockResolvedValueOnce(Response.json(contact))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await t.action(async (ctx) => {
    expect(
      await plunk.listContacts(ctx, { subscribed: false, limit: 10 }),
    ).toMatchObject({
      kind: "ok",
      value: { contacts: [{ id: "c1" }], hasMore: false },
    });
    expect(await plunk.getContact(ctx, { id: "c1" })).toMatchObject({
      kind: "ok",
      value: { email },
    });
    await plunk.updateContact(ctx, { id: "c1", data: { plan: "pro" } });
    expect(await plunk.deleteContact(ctx, { id: "c1" })).toEqual({
      kind: "ok",
      value: null,
    });
  });
  expect(String(fetcher.mock.calls[0][0])).toContain(
    "limit=10&subscribed=false",
  );
  expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual([
    "GET",
    "GET",
    "PATCH",
    "DELETE",
  ]);
  expect(await restriction()).toMatchObject({ blocked: true });
});
it("stops a broken cursor instead of creating a duplicate", async () => {
  const { t, plunk, fetcher } = setup();
  fetcher.mockImplementation(async () =>
    Response.json({ data: [], hasMore: true, cursor: "same" }),
  );
  await expect(
    t.action((ctx) => plunk.upsertContact(ctx, { email })),
  ).rejects.toThrow("Unexpected");
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("preserves blocks and saves opt-outs before a failing provider write", async () => {
  const { t, plunk, restriction, fetcher } = setup();
  await t.mutation((ctx) =>
    plunk.setRestriction(ctx, {
      email,
      blocked: true,
      marketingUnsubscribed: false,
    }),
  );
  await expect(
    t.action((ctx) => plunk.subscribe(ctx, { email, consent: true })),
  ).rejects.toThrow("Blocked");
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(new Response("secret", { status: 429 }));
  await expect(
    t.action((ctx) => plunk.unsubscribe(ctx, { email })),
  ).rejects.toMatchObject({ status: 429 });
  expect(await restriction()).toMatchObject({
    blocked: true,
    marketingUnsubscribed: true,
  });
});
it("only clears an opt-out after explicit confirmation and honors repeated unsubscribe webhooks", async () => {
  const { t, plunk, fetcher, restriction } = setup();
  const denial = {
    route: "app",
    email,
    key: "same",
    type: "contact.unsubscribed",
  };
  await t.mutation(lib.event, denial);
  fetcher
    .mockResolvedValueOnce(Response.json({ ...contact, subscribed: false }))
    .mockResolvedValueOnce(Response.json(contact));
  await expect(
    t.action((ctx) => plunk.subscribe(ctx, { email, consent: true })),
  ).rejects.toThrow("Unexpected");
  expect(await restriction()).toMatchObject({ marketingUnsubscribed: true });
  await t.action((ctx) => plunk.subscribe(ctx, { email, consent: true }));
  expect(await restriction()).toMatchObject({ marketingUnsubscribed: false });
  await t.mutation(lib.event, denial);
  expect(await restriction()).toMatchObject({ marketingUnsubscribed: true });
  expect(await t.query(lib.restriction, { email })).toBeNull();
});
it("does not overwrite a complaint arriving during opt-in", async () => {
  const { t, plunk, fetcher, restriction } = setup();
  fetcher.mockImplementationOnce(async () => {
    await t.mutation(lib.event, {
      email,
      route: "app",
      type: "email.complaint",
      key: "concurrent",
    });
    return Response.json(contact);
  });
  await expect(
    t.action((ctx) => plunk.subscribe(ctx, { email, consent: true })),
  ).rejects.toThrow("Restrictions changed");
  expect(await restriction()).toMatchObject({
    blocked: true,
    marketingUnsubscribed: true,
  });
});
it("tracks with a stable key, a public credential and no subscription override", async () => {
  const { t, plunk, fetcher } = setup();
  fetcher
    .mockResolvedValueOnce(page(contact))
    .mockResolvedValueOnce(
      Response.json({ success: true, data: { contact: "c1", event: "e1" } }),
    );
  expect(await t.action((ctx) => plunk.track(ctx, event))).toEqual({
    kind: "ok",
    value: { eventId: "e1", contactId: "c1" },
  });
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({
    Authorization: "Bearer sk_test",
  });
  expect(fetcher.mock.calls[1]).toMatchObject([
    "https://api.example.com/base/v1/track",
    {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer pk_test",
        "Idempotency-Key": "convex-plunk:track:purchase:1",
      },
    },
  ]);
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
    email,
    event: "purchase",
    data: event.data,
  });
});
it("checks local restrictions before triggering a workflow", async () => {
  const { t, plunk, fetcher } = setup();
  await t.mutation((ctx) =>
    plunk.setRestriction(ctx, {
      email,
      blocked: false,
      marketingUnsubscribed: true,
    }),
  );
  expect(await t.action((ctx) => plunk.track(ctx, event))).toEqual({
    kind: "suppressed",
    reason: "restricted",
  });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([
  { reason: "missing", rows: [] },
  {
    reason: "snoozed",
    rows: [{ ...contact, snoozedUntil: "2027-01-01", subscribed: false }],
  },
  { reason: "unsubscribed", rows: [{ ...contact, subscribed: false }] },
])("skips workflow events for $reason contacts", async ({ reason, rows }) => {
  const { t, plunk, fetcher } = setup();
  fetcher.mockResolvedValueOnce(page(...rows));
  expect(await t.action((ctx) => plunk.track(ctx, event))).toEqual({
    kind: "suppressed",
    reason,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it.each(["", "email.delivery", "contact.subscribed", "segment.leads.exit"])(
  "rejects reserved or empty events %j",
  async (name) => {
    const { t, plunk, fetcher } = setup();
    await expect(
      t.action((ctx) => plunk.track(ctx, { ...event, event: name })),
    ).rejects.toThrow("Invalid");
    expect(fetcher).not.toHaveBeenCalled();
  },
);
it("rejects invalid input even in test mode", async () => {
  const { t, plunk } = setup(true);
  await expect(
    t.action((ctx) => plunk.getContact(ctx, { id: "../secrets" })),
  ).rejects.toThrow("Invalid");
  await expect(
    t.action((ctx) => plunk.listContacts(ctx, { limit: 101 })),
  ).rejects.toThrow("limit");
  await expect(
    t.action((ctx) =>
      plunk.track(ctx, { ...event, idempotencyKey: "bad\nheader" }),
    ),
  ).rejects.toThrow("ASCII");
  await expect(
    t.action((ctx) =>
      plunk.upsertContact(ctx, { email, data: { n: Number.NaN } }),
    ),
  ).rejects.toThrow("JSON");
  await expect(
    t.action((ctx) => plunk.findContact(ctx, { email: "bad" })),
  ).rejects.toThrow("Invalid");
});
it("reports ambiguous event responses without retrying or disclosing response bodies", async () => {
  const { t, plunk, fetcher } = setup();
  fetcher
    .mockResolvedValueOnce(page(contact))
    .mockResolvedValueOnce(new Response("secret", { status: 409 }));
  await expect(
    t.action((ctx) => plunk.track(ctx, event)),
  ).rejects.toMatchObject({
    status: 409,
    message: expect.not.stringContaining("secret"),
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("sanitizes network failures and rejects malformed successes", async () => {
  const { t, plunk, fetcher } = setup();
  fetcher
    .mockRejectedValueOnce(new Error("secret"))
    .mockResolvedValueOnce(Response.json({ ...contact, id: "different" }));
  await expect(
    t.action((ctx) => plunk.getContact(ctx, { id: "c1" })),
  ).rejects.toThrow(PlunkError);
  await expect(
    t.action((ctx) => plunk.getContact(ctx, { id: "c1" })),
  ).rejects.toThrow("Unexpected");
});

it("rechecks consent after a slow contact search", async () => {
  const { t, plunk, fetcher } = setup();
  fetcher.mockImplementationOnce(async () => {
    await t.mutation(lib.event, {
      email,
      route: "app",
      type: "contact.unsubscribed",
      key: "during-search",
    });
    return page(contact);
  });
  expect(await t.action((ctx) => plunk.track(ctx, event))).toEqual({
    kind: "suppressed",
    reason: "restricted",
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("never substitutes a secret key for the public tracking key", async () => {
  const { t, fetcher } = setup();
  const plunk = new Plunk(components.plunk, {
    testMode: false,
    apiKey: "sk_test",
    publicKey: "sk_wrong",
  });
  fetcher.mockResolvedValueOnce(page(contact));
  await expect(t.action((ctx) => plunk.track(ctx, event))).rejects.toThrow(
    "PLUNK_PUBLIC_KEY",
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
});
