import { hc } from "hono/client";
import { parse } from "devalue";
import type { AppType } from "@subtrack/api";

export const apiClient = (origin: string, fetcher: typeof fetch) =>
  hc<AppType>(origin, { fetch: fetcher });

type Serialized<T> = string & { readonly __result?: T };

export async function readWire<T>(response: {
  json(): Promise<
    | { kind: "data"; data: Serialized<T> }
    | { kind: "failure"; status: number; data: Serialized<T> }
    | { kind: "error"; status: number; message: string }
    | { kind: "redirect"; status: number; location: string }
  >;
}) {
  const value = await response.json();
  if (value.kind === "data" || value.kind === "failure") {
    return { ...value, data: parse(value.data) as T };
  }
  return value;
}
