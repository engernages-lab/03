/**
 * 401 handling in the API client (R.4.3 §3.3).
 *
 * The SPA has no login screen of its own: the backend renders `/login`. So the
 * client's only job is to notice "not signed in", send the browser there exactly
 * once, and never do that for 403 (signed in, but not allowed) or for the auth
 * endpoints themselves - both would produce a redirect loop.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ASSIGN = vi.fn();

function stubLocation(path = "/scores", search = "") {
  ASSIGN.mockReset();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      pathname: path,
      search,
      origin: "http://app.test",
      assign: ASSIGN,
    },
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

async function freshClient() {
  vi.resetModules();
  return import("./api");
}

describe("api client 401 handling", () => {
  beforeEach(() => {
    stubLocation();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("redirects to /login when a protected request answers 401", async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(401, { error: { code: "AUTH_REQUIRED", message: "login required" } }),
    );
    const { api } = await freshClient();

    await expect(api.get("/documents")).rejects.toMatchObject({ status: 401 });

    expect(ASSIGN).toHaveBeenCalledTimes(1);
    expect(ASSIGN).toHaveBeenCalledWith("/login?next=%2Fscores");
  });

  it("redirects only once even when several requests fail together", async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(401, { error: { code: "AUTH_REQUIRED", message: "login required" } }),
    );
    const { api } = await freshClient();

    await Promise.allSettled([api.get("/documents"), api.get("/library/tracks"), api.get("/sources")]);

    expect(ASSIGN).toHaveBeenCalledTimes(1);
  });

  it("does not redirect on 403 (signed in, not allowed)", async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(403, { error: { code: "FORBIDDEN", message: "nope" } }),
    );
    const { api } = await freshClient();

    await expect(api.get("/documents")).rejects.toMatchObject({ status: 403 });
    expect(ASSIGN).not.toHaveBeenCalled();
  });

  it("never redirects for the auth endpoints themselves", async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(401, { error: { code: "INVALID_CREDENTIALS", message: "wrong" } }),
    );
    const { api } = await freshClient();

    await expect(api.post("/auth/login", { username: "a", password: "b" })).rejects.toMatchObject({
      status: 401,
    });
    expect(ASSIGN).not.toHaveBeenCalled();
  });

  it("does not redirect when already on the login page", async () => {
    stubLocation("/login");
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(401, { error: { code: "AUTH_REQUIRED", message: "login required" } }),
    );
    const { api } = await freshClient();

    await expect(api.get("/documents")).rejects.toMatchObject({ status: 401 });
    expect(ASSIGN).not.toHaveBeenCalled();
  });
});
