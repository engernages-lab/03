import { expect, test } from "@playwright/test";

/**
 * R.4.3.2.2 G4 - frontend-to-backend integration (REAL browser).
 *
 * Proves the SPA JavaScript itself calls the backend, not that a curl script can
 * reach both endpoints. Loading /dashboard mounts DashboardPage, whose react-query
 * hooks (useLibraryStats -> /library/stats, useSources -> /sources) fire real
 * read-only /api/v1/* requests through the browser's fetch stack.
 *
 * Listener ordering: all four listeners (request / response / console /
 * requestfailed) are registered BEFORE the first page.goto, so no navigation or
 * API request can fire before the recorders exist (nothing is missed).
 *
 * The access-gate bearer token is injected as a test-context extra header and read
 * from the environment; it is never baked into the bundle or written to artefacts.
 * This credential reflects the TEST context only - it does not imply the frontend
 * has implemented user authentication (C.5 remains out of scope).
 */

const BASE = process.env.PSC_BASE_URL?.replace(/\/$/, "");
const TOKEN = process.env.POCKETSCORE_ACCESS_GATE_TOKEN ?? "";
const VERIFY_USER = process.env.POCKETSCORE_VERIFY_USER ?? "";
const VERIFY_PASSWORD = process.env.POCKETSCORE_VERIFY_PASSWORD ?? "";
const SESSION_COOKIE_NAME = "ps_session";

test.use({
  extraHTTPHeaders: TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {},
});

/** The login session seeded into the browser context (never written to disk). */
let session: { name: string; value: string } | null = null;

test.describe("R4.3.2.2 frontend-to-backend (real browser)", () => {
  test.skip(!BASE || !TOKEN, "PSC_BASE_URL and POCKETSCORE_ACCESS_GATE_TOKEN are required");

  // A real sign-in through the public API: the gate credential alone is not an
  // identity, so the browser needs the session cookie the endpoint returns.
  test.beforeAll(async ({ playwright }) => {
    if (!VERIFY_USER || !VERIFY_PASSWORD) {
      throw new Error("POCKETSCORE_VERIFY_USER / POCKETSCORE_VERIFY_PASSWORD are required for G4");
    }
    const api = await playwright.request.newContext({
      baseURL: BASE,
      extraHTTPHeaders: TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {},
    });
    try {
      const response = await api.post("/api/v1/auth/login", {
        data: { username: VERIFY_USER, password: VERIFY_PASSWORD },
      });
      expect(response.status(), "verification login must succeed").toBe(200);
      const state = await api.storageState();
      const cookie = state.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
      expect(cookie, `login must set a ${SESSION_COOKIE_NAME} cookie`).toBeDefined();
      session = { name: cookie!.name, value: cookie!.value };
    } finally {
      await api.dispose();
    }
  });

  test("frontend JS fires real read-only API requests and they succeed", async ({ page }) => {
    // 1. Initialise recording containers BEFORE any navigation.
    const apiRequests: { url: string; method: string }[] = [];
    const apiResponses: { url: string; status: number; contentType: string }[] = [];
    const successfulJsonResponses: { url: string; status: number; contentType: string }[] = [];
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];

    // 2-5. Register every listener up front, before page.goto.
    page.on("request", (req) => {
      if (req.url().includes("/api/v1/")) {
        apiRequests.push({ url: req.url(), method: req.method() });
      }
    });
    page.on("response", (res) => {
      if (res.url().includes("/api/v1/")) {
        const entry = {
          url: res.url(),
          status: res.status(),
          contentType: res.headers()["content-type"] ?? "",
        };
        apiResponses.push(entry);
        if (entry.status >= 200 && entry.status < 300 && entry.contentType.includes("application/json")) {
          successfulJsonResponses.push(entry);
        }
      }
    });
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("requestfailed", (request) =>
      failedRequests.push(`${request.url()} ${request.failure()?.errorText ?? ""}`)
    );

    // 5b-6. Prove the unauthenticated case first, then seed the real session.
    // The gate credential is present in both calls; only the cookie differs.
    const anonymous = await page.request.get(`${BASE}/api/v1/documents`);
    expect(anonymous.status(), "a gate credential alone must not reach the API").toBe(401);

    await page.context().addCookies([
      { name: session!.name, value: session!.value, url: BASE as string },
    ]);
    const authenticated = await page.request.get(`${BASE}/api/v1/documents`);
    expect(authenticated.status(), "the seeded session must be accepted").toBe(200);

    // 6. Navigate; only now can the SPA and its API calls begin.
    const response = await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
    expect(response?.status(), "SPA entry must load").toBe(200);
    expect(response?.headers()["content-type"] ?? "").toContain("text/html");

    // 7-8. Verify what was captured.

    // At least one SAME-ORIGIN /api/v1/ request fired by the frontend JS.
    const origin = (() => {
      try {
        return new URL(BASE ?? "").origin;
      } catch {
        return "";
      }
    })();
    const sameOriginRequests = apiRequests.filter((r) => {
      try {
        return new URL(r.url).origin === origin;
      } catch {
        return false;
      }
    });
    expect(
      sameOriginRequests.length,
      `no same-origin /api/v1/ request from frontend JS (requests: ${JSON.stringify(apiRequests)})`
    ).toBeGreaterThan(0);
    expect(
      apiRequests.length,
      `no /api/v1/ request at all (requests: ${JSON.stringify(apiRequests)})`
    ).toBeGreaterThan(0);

    // At least one successful JSON API response; verify its status + content-type.
    expect(
      successfulJsonResponses.length,
      `no successful JSON /api/v1/ response (responses: ${JSON.stringify(apiResponses)})`
    ).toBeGreaterThan(0);
    for (const entry of successfulJsonResponses.slice(0, 20)) {
      expect(entry.status, `API status for ${entry.url}`).toBeGreaterThanOrEqual(200);
      expect(entry.status, `API status for ${entry.url}`).toBeLessThan(300);
      expect(entry.contentType, `API content-type for ${entry.url}`).toContain("application/json");
    }

    // 9. No failed requests and no hard console errors (favicon/ResizeObserver are benign).
    const hardErrors = consoleErrors.filter((t) => !/favicon|ResizeObserver/i.test(t));
    expect(hardErrors, `console errors: ${hardErrors.join(" | ")}`).toHaveLength(0);
    expect(failedRequests, `failed requests: ${failedRequests.join(" | ")}`).toHaveLength(0);

    // 10. Structured evidence for the artefact.
    console.log(
      "R4322_BROWSER_SUMMARY " +
        JSON.stringify({
          base: BASE,
          final_url: page.url(),
          api_request_count: apiRequests.length,
          same_origin_request_count: sameOriginRequests.length,
          successful_json_response_count: successfulJsonResponses.length,
          api_requests: apiRequests.slice(0, 20),
          api_responses: apiResponses.slice(0, 20),
          successful_json_responses: successfulJsonResponses.slice(0, 20),
          console_errors: hardErrors,
          failed_requests: failedRequests,
        })
    );
  });
});