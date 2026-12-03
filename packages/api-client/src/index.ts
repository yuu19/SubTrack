import { hc } from "hono/client";
import { parse } from "devalue";
import type { AppType, Wire } from "@subtrack/api";
export type { Wire } from "@subtrack/api";

export const apiClient = (origin: string, fetcher: typeof fetch) =>
  hc<AppType>(origin, { fetch: fetcher });

export async function readWire<T>(response: { json(): Promise<Wire<T>> }) {
  const value = await response.json();
  if (value.kind === "data") {
    return { ...value, data: parse(value.data) as T };
  }
  return value;
}
