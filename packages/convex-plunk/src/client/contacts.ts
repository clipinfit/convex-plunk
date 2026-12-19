import { isEmail, record } from "./transport.js";

export type Field =
  | string
  | number
  | boolean
  | null
  | Field[]
  | { [key: string]: Field };
export type ContactData = Record<string, Field>;
export type Contact = {
  id: string;
  email: string;
  subscribed: boolean;
  snoozedUntil: string | null;
  data: ContactData;
};
export type ContactFilter = {
  limit?: number;
  cursor?: string;
  search?: string;
  subscribed?: boolean;
};
export type ContactPage = {
  contacts: Contact[];
  cursor: string | null;
  hasMore: boolean;
};
export type TrackArgs = {
  email: string;
  event: string;
  idempotencyKey: string;
  data?: ContactData;
};
export type ActionResult<T> = { kind: "test" } | { kind: "ok"; value: T };
export type TrackResult =
  | ActionResult<{ contactId: string; eventId: string }>
  | {
      kind: "suppressed";
      reason: "restricted" | "missing" | "unsubscribed" | "snoozed";
    };

export class PlunkError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "PlunkError";
  }
}
export function address(input: string) {
  const email = input.trim().toLowerCase();
  if (!isEmail(email)) throw new Error("Invalid contact email");
  return email;
}
export function contactPath(id: string) {
  if (!identifier(id)) throw new Error("Invalid contact ID");
  return `/contacts/${id}`;
}

function isField(value: unknown, depth: number): value is Field {
  if (depth > 32) return false;
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    Number.isFinite(value)
  )
    return true;
  if (Array.isArray(value))
    return value.every((item) => isField(item, depth + 1));
  return (
    record(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null) &&
    Object.values(value).every((item) => isField(item, depth + 1))
  );
}
export function validateData(value: unknown): asserts value is ContactData {
  if (!record(value) || !isField(value, 0))
    throw new PlunkError("Expected plain JSON contact data");
}
function malformed(): never {
  throw new PlunkError(
    "Unexpected Plunk response. Check provider state before retrying.",
  );
}
function identifier(input: unknown): input is string {
  return typeof input === "string" && /^[a-zA-Z0-9_-]+$/.test(input);
}
function parseContact(raw: unknown): Contact {
  if (
    !record(raw) ||
    !identifier(raw.id) ||
    typeof raw.email !== "string" ||
    !isEmail(raw.email) ||
    typeof raw.subscribed !== "boolean" ||
    (raw.snoozedUntil != null && typeof raw.snoozedUntil !== "string")
  )
    return malformed();
  const data = raw.data ?? {};
  validateData(data);
  return {
    id: raw.id,
    email: raw.email.toLowerCase(),
    subscribed: raw.subscribed,
    snoozedUntil: raw.snoozedUntil ?? null,
    data,
  };
}

export function listPath(filter: ContactFilter) {
  const params = new URLSearchParams();
  if (filter.limit !== undefined) {
    if (
      !Number.isInteger(filter.limit) ||
      filter.limit < 1 ||
      filter.limit > 100
    )
      throw new Error("limit must be 1–100");
    params.set("limit", String(filter.limit));
  }
  if (filter.cursor !== undefined) params.set("cursor", filter.cursor);
  if (filter.search !== undefined) params.set("search", filter.search);
  if (filter.subscribed !== undefined)
    params.set("subscribed", String(filter.subscribed));
  return params.size ? `/contacts?${params}` : "/contacts";
}
export function validateTrack(args: TrackArgs) {
  if (
    !args.event.trim() ||
    args.event !== args.event.trim() ||
    /^(email\.|contact\.(subscribed|unsubscribed)$|segment\..+\.(entry|exit)$)/i.test(
      args.event,
    )
  )
    throw new Error("Invalid or reserved Plunk event");
  if (!/^[!-~]{1,200}$/.test(args.idempotencyKey))
    throw new Error("Use 1–200 visible ASCII characters for the event key");
  if (args.data !== undefined) validateData(args.data);
}

type RequestOptions =
  | { method: "GET" | "DELETE"; path: string }
  | { method: "POST" | "PATCH"; path: string; body: object }
  | { method: "POST"; path: "/v1/track"; body: object; key: string };

export class PlunkApi {
  constructor(
    private readonly options: {
      apiBaseUrl: string;
      apiKey?: string;
      publicKey?: string;
    },
  ) {}
  private async request(args: RequestOptions): Promise<unknown> {
    const tracking = "key" in args;
    const apiKey = tracking
      ? (this.options.publicKey ?? process.env.PLUNK_PUBLIC_KEY)
      : (this.options.apiKey ?? process.env.PLUNK_API_KEY);
    if (
      !apiKey?.trim() ||
      (tracking ? !apiKey.startsWith("pk_") : apiKey.startsWith("pk_"))
    )
      throw new PlunkError(
        tracking
          ? "Set PLUNK_PUBLIC_KEY to the project public key"
          : "Set PLUNK_API_KEY to the project secret key",
      );
    let response: Response;
    try {
      response = await fetch(this.options.apiBaseUrl + args.path, {
        method: args.method,
        redirect: "error",
        signal: AbortSignal.timeout(20000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          ...(tracking
            ? { "Idempotency-Key": `convex-plunk:track:${args.key}` }
            : {}),
        },
        body: "body" in args ? JSON.stringify(args.body) : undefined,
      });
    } catch {
      throw new PlunkError(
        "Plunk network error or timeout. Check provider state before retrying.",
      );
    }
    if (!response.ok)
      throw new PlunkError(
        "Plunk HTTP " +
          response.status +
          ". Check provider state before retrying.",
        response.status,
      );
    if (args.method === "DELETE") {
      if (response.status !== 204) return malformed();
      return null;
    }
    try {
      return await response.json();
    } catch {
      return malformed();
    }
  }

  async page(path: string): Promise<ContactPage> {
    const raw = await this.request({ method: "GET", path });
    if (
      !record(raw) ||
      !Array.isArray(raw.data) ||
      typeof raw.hasMore !== "boolean" ||
      (raw.cursor != null && typeof raw.cursor !== "string") ||
      (raw.hasMore && !raw.cursor)
    )
      return malformed();
    return {
      contacts: raw.data.map(parseContact),
      hasMore: raw.hasMore,
      cursor: raw.cursor ?? null,
    };
  }
  async find(email: string) {
    // Search is a substring match. A partial match must never select a contact.
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = await this.page(
        listPath({ limit: 100, search: email, cursor }),
      );
      const contact = result.contacts.find((item) => item.email === email);
      if (contact || !result.hasMore) return contact ?? null;
      if (!result.cursor || seen.has(result.cursor)) return malformed();
      cursor = result.cursor;
      seen.add(cursor);
    }
    throw new PlunkError("Contact search exceeded 20 pages");
  }
  async get(id: string) {
    const contact = parseContact(
      await this.request({ method: "GET", path: contactPath(id) }),
    );
    if (contact.id !== id) return malformed();
    return contact;
  }
  async remove(id: string) {
    await this.request({ method: "DELETE", path: contactPath(id) });
  }
  async update(id: string, data: ContactData) {
    const contact = parseContact(
      await this.request({
        method: "PATCH",
        path: contactPath(id),
        body: { data },
      }),
    );
    if (contact.id !== id) return malformed();
    return contact;
  }
  async put(email: string, subscribed: boolean, data?: ContactData) {
    const contact = parseContact(
      await this.request({
        method: "POST",
        path: "/contacts",
        body: { email, subscribed, data },
      }),
    );
    if (contact.email !== email || contact.subscribed !== subscribed)
      return malformed();
    return contact;
  }
  async track(args: TrackArgs, contact: Contact) {
    const raw = await this.request({
      method: "POST",
      path: "/v1/track",
      key: args.idempotencyKey,
      body: { email: contact.email, event: args.event, data: args.data },
    });
    if (
      !record(raw) ||
      raw.success !== true ||
      !record(raw.data) ||
      raw.data.contact !== contact.id ||
      !identifier(raw.data.event)
    )
      return malformed();
    return { contactId: contact.id, eventId: raw.data.event };
  }
}
