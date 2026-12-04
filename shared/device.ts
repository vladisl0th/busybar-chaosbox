import type { DisplayDrawParams } from "@busy-app/busy-lib";

/**
 * Shared device client: just the four calls the app makes, over the bar's own HTTP API.
 *
 * busy-lib's BusyBar client carries every endpoint (some 86 methods) and openapi-fetch; bundled, that is most of the
 * app's script, which the bar parses into the app's heap at every launch. This one does what BusyBar does for these
 * calls: it reads the API version once and sends it with each request, reads it again on a 405 (the firmware's answer
 * to a stale version), and gives up after REQUEST_TIMEOUT_MS.
 */

const BASE = `http://${__BUSY_ADDR__}/api`;
const REQUEST_TIMEOUT_MS = 3000;

type DisplayClearParams = { application_name?: string; element_ids?: string[] };
type SettingsDocument = { version?: number; values?: Record<string, unknown> };
type TimeDocument = { timestamp: string };

let apiSemver: string | undefined;

/** One request with a timeout; the response, which must be OK. */
async function send(path: string, init: RequestInit): Promise<Response> {
  const abort = typeof AbortController === "function" ? new AbortController() : undefined;
  const timer = abort ? setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS) : undefined;
  try {
    const res = await fetch(BASE + path, { ...init, signal: abort?.signal });
    return res;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function version(): Promise<string> {
  if (apiSemver) return apiSemver;
  const res = await send("/version", { method: "GET" });
  if (!res.ok) throw new Error(`HTTP ${res.status} /version`);
  const v = ((await res.json()) as { api_semver?: string }).api_semver;
  if (!v) throw new Error("Empty API version");
  apiSemver = v;
  return v;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const request = async () =>
    send(path, {
      method,
      headers: { "Content-Type": "application/json", "X-API-Sem-Ver": await version() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let res = await request();
  if (res.status === 405) {
    // The firmware's version moved on: read it again and retry once.
    apiSemver = undefined;
    res = await request();
  }
  if (!res.ok) {
    let message = `HTTP ${res.status} ${path}`;
    try {
      const err = (await res.json()) as { error?: string; message?: string };
      message = err.error ?? err.message ?? message;
    } catch {
      // Not JSON: keep the status.
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export const device = {
  AppsSettingsGet: ({ app_id }: { app_id: string }) =>
    call<SettingsDocument>("GET", `/apps/settings?app_id=${encodeURIComponent(app_id)}`),
  TimeGet: () => call<TimeDocument>("GET", "/time"),
  DisplayDraw: (params: DisplayDrawParams) => call<unknown>("POST", "/display/draw", { ...params, priority: params.priority ?? 50 }),
  DisplayClear: (params: DisplayClearParams = {}) => call<unknown>("DELETE", "/display/draw", params),
};
