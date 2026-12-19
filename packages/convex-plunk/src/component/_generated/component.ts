/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    lib: {
      cancel: FunctionReference<
        "mutation",
        "internal",
        { id: string; route?: string },
        boolean,
        Name
      >;
      claim: FunctionReference<
        "mutation",
        "internal",
        { id: string; route?: string },
        null | {
          _creationTime: number;
          _id: string;
          attempts: number;
          createdAt: number;
          error?: string;
          firstAttemptAt?: number;
          intervalMs: number;
          jobId?: string;
          key: string;
          maxAttempts?: number;
          message: {
            from: string;
            headers?: Record<string, string>;
            html: string;
            replyTo?: string;
            subject: string;
            to: string;
          };
          providerId?: string;
          recoveries?: number;
          route?: string;
          scheduledAt: number;
          state:
            | "queued"
            | "processing"
            | "accepted"
            | "delivered"
            | "bounced"
            | "complained"
            | "failed"
            | "uncertain"
            | "cancelled"
            | "suppressed"
            | "test";
          testMode: boolean;
          token: number;
          updatedAt: number;
          worker: string;
        },
        Name
      >;
      cleanup: FunctionReference<
        "mutation",
        "internal",
        { before: number },
        any,
        Name
      >;
      enqueue: FunctionReference<
        "mutation",
        "internal",
        {
          intervalMs: number;
          key: string;
          maxAttempts?: number;
          message: {
            from: string;
            headers?: Record<string, string>;
            html: string;
            replyTo?: string;
            subject: string;
            to: string;
          };
          route?: string;
          scheduledAt: number;
          testMode: boolean;
          worker: string;
        },
        string,
        Name
      >;
      event: FunctionReference<
        "mutation",
        "internal",
        {
          email: string;
          key: string;
          providerId?: string;
          route?: string;
          type: string;
        },
        any,
        Name
      >;
      finish: FunctionReference<
        "mutation",
        "internal",
        {
          id: string;
          outcome:
            | { kind: "accepted"; providerId: string }
            | { kind: "test" }
            | { delayMs: number; kind: "retry" }
            | { error: string; kind: "failed" }
            | { error: string; kind: "uncertain" };
          token: number;
        },
        any,
        Name
      >;
      get: FunctionReference<
        "query",
        "internal",
        { id: string; route?: string },
        null | {
          _creationTime: number;
          _id: string;
          attempts: number;
          createdAt: number;
          error?: string;
          firstAttemptAt?: number;
          intervalMs: number;
          jobId?: string;
          key: string;
          maxAttempts?: number;
          message: {
            from: string;
            headers?: Record<string, string>;
            html: string;
            replyTo?: string;
            subject: string;
            to: string;
          };
          providerId?: string;
          recoveries?: number;
          route?: string;
          scheduledAt: number;
          state:
            | "queued"
            | "processing"
            | "accepted"
            | "delivered"
            | "bounced"
            | "complained"
            | "failed"
            | "uncertain"
            | "cancelled"
            | "suppressed"
            | "test";
          testMode: boolean;
          token?: number;
          updatedAt: number;
          worker: string;
        },
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        {
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
        },
        any,
        Name
      >;
      resolveUncertain: FunctionReference<
        "mutation",
        "internal",
        {
          id: string;
          resolution:
            | { kind: "accepted"; providerId: string }
            | { kind: "failed"; reason: string };
        },
        any,
        Name
      >;
      restrict: FunctionReference<
        "mutation",
        "internal",
        {
          blocked: boolean;
          email: string;
          marketingUnsubscribed: boolean;
          route?: string;
        },
        any,
        Name
      >;
      restriction: FunctionReference<
        "query",
        "internal",
        { email: string; route?: string },
        null | {
          _creationTime: number;
          _id: string;
          blocked: boolean;
          email: string;
          marketingUnsubscribed: boolean;
          route?: string;
          updatedAt: number;
        },
        Name
      >;
      subscription: FunctionReference<
        "mutation",
        "internal",
        {
          change:
            | { subscribed: false }
            | { revision: null | number; subscribed: true };
          email: string;
          route?: string;
        },
        boolean,
        Name
      >;
    };
  };
