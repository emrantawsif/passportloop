// A repair shop's server. It signs short-lived access tokens for signed-in workshop staff.
//
// POST /api/staff/sign-in  {pin} -> {ok, token, expires_at, audience, purposes}
//
// The token is a compact ES256 JWS signed with the shop's own key, the key the registry
// lists for this shop's origin. Tidewheel's passport service checks it against the signed
// trust list before it releases a repair dossier. The page keeps the token in memory and
// sends it only in the Authorization header of its calls to Tidewheel's MCP server, so no
// model sees it. The same code runs in the local dev server and in Cloudflare Pages Functions.
import serverConfig from "./generated/server-config.json" with { type: "json" };
import shopServer from "./generated/shop-server.json" with { type: "json" };
import { OperatorToken, PassportCrypto } from "../public/vendor/access-gate/index.js";

/**
 * Handles the shop's staff sign-in.
 */
export class ShopService {
  /**
   * How long a token lives, in seconds.
   */
  static TOKEN_LIFETIME_SECONDS = 15 * 60;

  /**
   * Wrong PINs per client IP address in this instance, as {count, lockedUntil}, so that one
   * visitor's wrong PINs do not lock other visitors out. A real service keeps them in a
   * shared store.
   */
  static failedAttempts = new Map();

  /**
   * How many addresses failedAttempts holds before it is emptied.
   */
  static MAX_TRACKED_CLIENTS = 1000;

  /**
   * Wrong PINs allowed from one address before sign-in locks for that address.
   */
  static PIN_ATTEMPTS = 10;

  /**
   * How long sign-in stays locked for an address after too many wrong PINs from it, in milliseconds.
   */
  static PIN_LOCK_MS = 5 * 60 * 1000;

  /**
   * Route a request.
   *
   * :param request: A Fetch API Request.
   * :param env: The environment, with SIGNING_KEY_JWK.
   * :return: A promise of the Response.
   */
  static async handle(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/staff/sign-in" && request.method === "POST") {
      return ShopService.signIn(request, env);
    }
    if (url.pathname === "/api/staff/sign-in") {
      return ShopService.json({ ok: false, reason: "Use POST for /api/staff/sign-in." }, 405, { Allow: "POST" });
    }
    return ShopService.json({ ok: false, reason: "Not found." }, 404);
  }

  /**
   * Check the staff PIN and sign a token for Tidewheel's passport service.
   *
   * :param request: The request, with JSON {pin}.
   * :param env: The environment.
   * :return: A promise of the Response.
   */
  static async signIn(request, env) {
    const requestOrigin = request.headers.get("Origin");
    if (requestOrigin && requestOrigin !== serverConfig.origin) {
      return ShopService.json({ ok: false, reason: "Staff sign in on the shop's own page only." }, 403);
    }
    // Cloudflare sets CF-Connecting-IP to the visitor's address. The local dev server has
    // none, so all local requests share one count.
    const clientKey = request.headers.get("CF-Connecting-IP") || "local";
    const attempts = ShopService.failedAttempts.get(clientKey) || { count: 0, lockedUntil: 0 };
    if (Date.now() < attempts.lockedUntil) {
      const minutesLeft = Math.ceil((attempts.lockedUntil - Date.now()) / 60000);
      return ShopService.json({ ok: false, reason: `Too many wrong PINs. Try again in ${minutesLeft} ${minutesLeft === 1 ? "minute" : "minutes"}.` }, 429);
    }
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return ShopService.json({ ok: false, reason: "The request is not a JSON object." }, 400);
    }
    const typedHash = await PassportCrypto.sha256Hex(`${shopServer.staff_pin_salt}:${String(body.pin || "").trim()}`);
    if (typedHash !== shopServer.staff_pin_sha256) {
      // Read the count again, because other requests from this address can change it during the awaits.
      const latest = ShopService.failedAttempts.get(clientKey) || { count: 0, lockedUntil: 0 };
      const failedCount = latest.count + 1;
      const lockNow = failedCount >= ShopService.PIN_ATTEMPTS;
      if (!ShopService.failedAttempts.has(clientKey) && ShopService.failedAttempts.size >= ShopService.MAX_TRACKED_CLIENTS) {
        ShopService.failedAttempts.clear();
      }
      ShopService.failedAttempts.set(clientKey, {
        count: lockNow ? 0 : failedCount,
        lockedUntil: lockNow ? Date.now() + ShopService.PIN_LOCK_MS : 0,
      });
      return ShopService.json({ ok: false, field: "pin", reason: "That staff PIN is not right." }, 403);
    }
    ShopService.failedAttempts.delete(clientKey);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const claims = {
      iss: serverConfig.origin,
      aud: serverConfig.origins.tidewheel,
      sub: "workshop-staff",
      scope: "legitimate_interest_model",
      purposes: ["repair"],
      iat: nowSeconds,
      exp: nowSeconds + ShopService.TOKEN_LIFETIME_SECONDS,
      jti: crypto.randomUUID(),
    };
    let privateJwk;
    try {
      // trim() also removes the byte-order mark that a secret set through a Windows pipe can start with.
      privateJwk = JSON.parse(String(env.SIGNING_KEY_JWK || "").trim());
    } catch {
      throw new Error("SIGNING_KEY_JWK is missing or is not valid JSON.");
    }
    const token = await OperatorToken.issue(claims, privateJwk, serverConfig.signing_key_id);
    return ShopService.json({
      ok: true,
      token: token,
      expires_at: new Date(claims.exp * 1000).toISOString(),
      audience: claims.aud,
      purposes: claims.purposes,
    });
  }

  /**
   * Make a JSON response.
   *
   * :param value: The data.
   * :param status: The HTTP status.
   * :param extraHeaders: More headers.
   * :return: The Response.
   */
  static json(value, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(value), {
      status: status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extraHeaders },
    });
  }
}

/**
 * Entry point for the local dev server and the Pages Functions.
 *
 * :param request: A Fetch API Request.
 * :param env: The environment.
 * :return: A promise of the Response.
 */
export async function handleRequest(request, env) {
  try {
    return await ShopService.handle(request, env);
  } catch (error) {
    // The details go to the server log only. An error message can quote the request body
    // or part of a malformed secret.
    console.error("Shop staff sign-in:", error);
    return ShopService.json({ ok: false, reason: "The shop's sign-in service failed. No token was issued." }, 500);
  }
}
