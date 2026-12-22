import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import statusCheck from "./statuscheck";

let calls: { url: string; init: RequestInit }[] = [];
let respond: () => Promise<Response>;

beforeEach(() => {
  process.env.STATUS_URL = "https://status.test";
  process.env.MONITOR_TOKEN = "token";
  calls = [];
  respond = async () => Response.json({});
  globalThis.fetch = (async (input: URL, init: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond();
  }) as typeof fetch;
});

function trigger(scheduledAt = new Date().toISOString(), headers: Record<string, string> = { "x-neon-trigger-invocation-id": "test" }) {
  return statusCheck.fetch(new Request("https://function.test/", {
    method: "POST",
    headers,
    body: JSON.stringify({ data: { scheduled_at: scheduledAt } }),
  }));
}

test("runs the status check with the monitor token", async () => {
  assert.equal((await trigger()).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://status.test/api/check");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(new Headers(calls[0].init.headers).get("authorization"), "Bearer token");
});

test("rejects callers other than a Neon trigger", async () => {
  assert.equal((await trigger(undefined, {})).status, 401);
  assert.equal(calls.length, 0);
});

test("acknowledges stale deliveries without checking", async () => {
  assert.equal((await trigger(new Date(Date.now() - 10 * 60_000).toISOString())).status, 200);
  assert.equal(calls.length, 0);
});

test("fails without configuration", async () => {
  delete process.env.MONITOR_TOKEN;
  assert.equal((await trigger()).status, 500);
  assert.equal(calls.length, 0);
});

test("asks Neon to retry when the check fails or is unreachable", async () => {
  respond = async () => Response.json({}, { status: 503 });
  assert.equal((await trigger()).status, 502);
  respond = async () => { throw new TypeError("fetch failed"); };
  assert.equal((await trigger()).status, 502);
});
