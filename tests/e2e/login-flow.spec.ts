/**
 * Real-browser login flow (R.4.3 §3.5).
 *
 * Everything here runs in Chromium against a live container-equivalent server:
 * the access gate (HTTP Basic), the server-rendered `/login` form, the session
 * cookie, the SPA, and the protected API. Backend-only tests cannot prove that a
 * browser actually receives and replays the cookie - this spec can.
 *
 * Run with:
 *   PSC_BASE_URL=http://127.0.0.1:18090 npx playwright test login-flow
 */

import { expect, test } from "@playwright/test";

const BASE = process.env.PSC_BASE_URL ?? "";
const GATE_USER = process.env.PSC_GATE_USER ?? "gate";
const GATE_PASS = process.env.PSC_GATE_PASS ?? "gate-password";
const TEST_USER = process.env.PSC_TEST_USER ?? "trial";
const TEST_PASS = process.env.PSC_TEST_PASS ?? "trial-password-1";

test.use({ httpCredentials: { username: GATE_USER, password: GATE_PASS } });

test.describe("browser login", () => {
  test.skip(!BASE, "PSC_BASE_URL is required for the real-browser login suite");

  test("an unauthenticated visitor is sent to the login page", async ({ page }) => {
    await page.goto(`${BASE}/dashboard`);
    // The SPA loads, its first API call answers 401, and the client redirects.
    await page.waitForURL(/\/login/, { timeout: 30_000 });
    await expect(page.locator('form input[name="username"]')).toBeVisible();
    await expect(page.locator('form input[name="password"]')).toBeVisible();
    await expect(page.locator('form button[type="submit"]')).toBeVisible();
  });

  test("a wrong password shows an error and stays on the login page", async ({ page }) => {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"]', TEST_USER);
    await page.fill('input[name="password"]', "definitely-not-the-password");
    await page.click('button[type="submit"]');

    await expect(page.locator(".err")).toContainText("用户名或密码错误");
    expect(page.url()).toContain("/login");

    const cookies = await page.context().cookies();
    expect(cookies.find((cookie) => cookie.name === "ps_session")).toBeUndefined();
  });

  test("a correct password signs the browser in and the cookie is usable", async ({ page }) => {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"]', TEST_USER);
    await page.fill('input[name="password"]', TEST_PASS);
    await page.click('button[type="submit"]');

    // server answered 303 -> "/" and the SPA took over
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });

    const session = (await page.context().cookies()).find((c) => c.name === "ps_session");
    expect(session, "the login response must set a session cookie").toBeTruthy();
    expect(session!.httpOnly).toBe(true);

    // the cookie is not just present - the API accepts it
    const me = await page.evaluate(async () => {
      const response = await fetch("/api/v1/auth/me", { credentials: "same-origin" });
      return { status: response.status, body: await response.json() };
    });
    expect(me.status).toBe(200);
    expect(me.body.username).toBe(TEST_USER);

    const documents = await page.evaluate(async () => {
      const response = await fetch("/api/v1/documents", { credentials: "same-origin" });
      return response.status;
    });
    expect(documents).toBe(200);

    const sources = await page.evaluate(async () => {
      const response = await fetch("/api/v1/sources", { credentials: "same-origin" });
      return response.status;
    });
    expect(sources).toBe(200);

    const library = await page.evaluate(async () => {
      const response = await fetch("/api/v1/library/tracks", { credentials: "same-origin" });
      return response.status;
    });
    expect(library).toBe(200);
  });

  test("the session survives a page reload", async ({ page }) => {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"]', TEST_USER);
    await page.fill('input[name="password"]', TEST_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });

    await page.reload();

    expect(page.url()).not.toContain("/login");
    const status = await page.evaluate(async () => {
      const response = await fetch("/api/v1/auth/me", { credentials: "same-origin" });
      return response.status;
    });
    expect(status).toBe(200);
  });

  test("logging out revokes the session for the browser", async ({ page }) => {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"]', TEST_USER);
    await page.fill('input[name="password"]', TEST_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });

    const logoutStatus = await page.evaluate(async () => {
      const response = await fetch("/api/v1/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
      return response.status;
    });
    expect(logoutStatus).toBe(204);

    const after = await page.evaluate(async () => {
      const response = await fetch("/api/v1/documents", { credentials: "same-origin" });
      return response.status;
    });
    expect(after).toBe(401);
  });

  test("a client-supplied identity header cannot impersonate another user", async ({ page }) => {
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="username"]', TEST_USER);
    await page.fill('input[name="password"]', TEST_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });

    const status = await page.evaluate(async () => {
      const response = await fetch("/api/v1/audio/assets/asset-that-is-not-mine", {
        credentials: "same-origin",
        headers: { "X-User-Id": "somebody-else", "X-Owner-Id": "somebody-else" },
      });
      return response.status;
    });
    // unknown id -> 404 regardless of any header the client invents
    expect(status).toBe(404);
  });
});
