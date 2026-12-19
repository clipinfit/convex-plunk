import type { GenericActionCtx, GenericDataModel } from "convex/server";
import type { ComponentApi } from "../component/_generated/component.js";
import {
  type ActionResult,
  address,
  type Contact,
  type ContactData,
  type ContactFilter,
  type ContactPage,
  contactPath,
  listPath,
  PlunkApi,
  PlunkError,
  type TrackArgs,
  type TrackResult,
  validateData,
  validateTrack,
} from "./contacts.js";

type ActionCtx = Pick<
  GenericActionCtx<GenericDataModel>,
  "runMutation" | "runQuery" | "runAction"
>;
type Options = {
  testMode: boolean;
  apiBaseUrl: string;
  apiKey?: string;
  publicKey?: string;
  route?: string;
};

export class PlunkAudience {
  private readonly api: PlunkApi;
  private readonly route?: string;
  private readonly offline: boolean;
  constructor(
    public readonly component: ComponentApi,
    options: Options,
  ) {
    this.api = new PlunkApi(options);
    this.route = options.route;
    this.offline = options.testMode;
  }

  async listContacts(
    _ctx: ActionCtx,
    filter: ContactFilter = {},
  ): Promise<ActionResult<ContactPage>> {
    const path = listPath(filter);
    if (this.offline) return { kind: "test" };
    return { kind: "ok", value: await this.api.page(path) };
  }
  async getContact(
    _ctx: ActionCtx,
    { id }: { id: string },
  ): Promise<ActionResult<Contact>> {
    contactPath(id);
    if (this.offline) return { kind: "test" };
    return { kind: "ok", value: await this.api.get(id) };
  }
  async findContact(
    _ctx: ActionCtx,
    args: { email: string },
  ): Promise<ActionResult<Contact | null>> {
    const email = address(args.email);
    if (this.offline) return { kind: "test" };
    return { kind: "ok", value: await this.api.find(email) };
  }
  async updateContact(
    _ctx: ActionCtx,
    { id, data }: { id: string; data: ContactData },
  ): Promise<ActionResult<Contact>> {
    contactPath(id);
    validateData(data);
    if (this.offline) return { kind: "test" };
    return { kind: "ok", value: await this.api.update(id, data) };
  }
  async upsertContact(
    _ctx: ActionCtx,
    args: { email: string; data?: ContactData },
  ): Promise<ActionResult<Contact>> {
    const email = address(args.email);
    if (args.data !== undefined) validateData(args.data);
    if (this.offline) return { kind: "test" };
    const existing = await this.api.find(email);
    // Plunk subscribes new contacts by default. PATCH preserves existing preferences.
    if (!existing)
      return { kind: "ok", value: await this.api.put(email, false, args.data) };
    const contact = args.data
      ? await this.api.update(existing.id, args.data)
      : existing;
    if (contact.email !== email)
      throw new PlunkError("Contact address changed during update");
    return { kind: "ok", value: contact };
  }
  async deleteContact(
    _ctx: ActionCtx,
    { id }: { id: string },
  ): Promise<ActionResult<null>> {
    contactPath(id);
    if (this.offline) return { kind: "test" };
    await this.api.remove(id);
    return { kind: "ok", value: null };
  }

  async unsubscribe(
    ctx: ActionCtx,
    args: { email: string },
  ): Promise<ActionResult<Contact>> {
    const email = address(args.email);
    if (this.offline) return { kind: "test" };
    // Preserve a denial even if the provider is unavailable.
    await ctx.runMutation(this.component.lib.subscription, {
      route: this.route,
      email,
      change: { subscribed: false },
    });
    return { kind: "ok", value: await this.api.put(email, false) };
  }
  async subscribe(
    ctx: ActionCtx,
    args: { email: string; consent: true },
  ): Promise<ActionResult<Contact>> {
    const email = address(args.email);
    if (args.consent !== true) throw new Error("Explicit consent required");
    if (this.offline) return { kind: "test" };
    const route = this.route;
    const row = await ctx.runQuery(this.component.lib.restriction, {
      email,
      route,
    });
    if (row?.blocked) throw new PlunkError("Blocked recipient");
    const contact = await this.api.put(email, true);
    const confirmed = await ctx.runMutation(this.component.lib.subscription, {
      email,
      route,
      change: { subscribed: true, revision: row?.updatedAt ?? null },
    });
    if (!confirmed)
      throw new PlunkError(
        "Restrictions changed during opt-in. Reconcile Plunk before continuing.",
      );
    return { kind: "ok", value: contact };
  }

  async track(ctx: ActionCtx, args: TrackArgs): Promise<TrackResult> {
    const email = address(args.email);
    validateTrack(args);
    if (this.offline) return { kind: "test" };
    const restricted = async () => {
      const row = await ctx.runQuery(this.component.lib.restriction, {
        email,
        route: this.route,
      });
      return row?.blocked || row?.marketingUnsubscribed;
    };
    if (await restricted()) return { kind: "suppressed", reason: "restricted" };
    const contact = await this.api.find(email);
    if (!contact) return { kind: "suppressed", reason: "missing" };
    if (contact.snoozedUntil) return { kind: "suppressed", reason: "snoozed" };
    if (!contact.subscribed)
      return { kind: "suppressed", reason: "unsubscribed" };
    // A paginated lookup may outlast an opt-out or a complaint webhook.
    if (await restricted()) return { kind: "suppressed", reason: "restricted" };
    return { kind: "ok", value: await this.api.track(args, contact) };
  }
}
