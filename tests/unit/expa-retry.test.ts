// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithRetry, gql } from "@/lib/expa-server";

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const NO_WAIT = [0, 0];

afterEach(() => vi.unstubAllGlobals());

describe("EXPA reads survive brief outages", () => {
  it("retries rate limits and server hiccups, then succeeds", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(503)).mockResolvedValueOnce(reply(429)).mockResolvedValueOnce(reply(200, { ok: true }));
    vi.stubGlobal("fetch", fetch);
    const res = await fetchWithRetry("https://gis.example/graphql", () => ({}), NO_WAIT);
    expect(res.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("gives up after the last retry and returns EXPA's answer", async () => {
    const fetch = vi.fn().mockResolvedValue(reply(502));
    vi.stubGlobal("fetch", fetch);
    expect((await fetchWithRetry("https://gis.example/graphql", () => ({}), NO_WAIT)).status).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("retries a dropped network connection, but not a timeout", async () => {
    const dropped = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(reply(200));
    vi.stubGlobal("fetch", dropped);
    expect((await fetchWithRetry("https://gis.example/graphql", () => ({}), NO_WAIT)).status).toBe(200);
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    const slow = vi.fn().mockRejectedValue(timeout);
    vi.stubGlobal("fetch", slow);
    await expect(fetchWithRetry("https://gis.example/graphql", () => ({}), NO_WAIT)).rejects.toBe(timeout);
    expect(slow).toHaveBeenCalledTimes(1);
  });

  it("doesn't retry answers that won't change (bad token, bad query)", async () => {
    for (const status of [400, 401, 403, 404]) {
      const fetch = vi.fn().mockResolvedValue(reply(status));
      vi.stubGlobal("fetch", fetch);
      await fetchWithRetry("https://gis.example/graphql", () => ({}), NO_WAIT);
      expect(fetch, String(status)).toHaveBeenCalledTimes(1);
    }
  });

  it("marks a rejected token so the caller asks to reconnect", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(401)));
    await expect(gql("bad-token", "{ currentPerson { id } }")).rejects.toMatchObject({ expaAuth: true, message: expect.stringMatching(/Connect EXPA again/) });
  });
});
