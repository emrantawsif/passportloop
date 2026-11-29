// A repair shop's server: signs short-lived access tokens for its signed-in workshop staff.
//
// POST /api/staff/sign-in  {pin} -> {ok, token, expires_at}
//
// The token is a compact ES256 JWS signed with the shop's own key, the key the registry
// lists for this shop's origin. Tidewheel's passport service checks it against the signed
// trust list before it releases a repair dossier. The page keeps the token in memory and
// sends it only as a private header to Tidewheel's MCP server: never to a model.
// The same code runs in the local dev server and in Cloudflare Pages Functions.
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
   * Wrong PIN attempts in this instance, to slow guessing in the demo.
   */
  static failedAttempts = 0;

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
    if (ShopService.failedAttempts >= 10) {
      return ShopService.json({ ok: false, reason: "Too many wrong PINs. Try again later." }, 429);
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return ShopService.json({ ok: false, reason: "The request is not JSON." }, 400);
    }
    const typedHash = await PassportCrypto.sha256Hex(`${shopServer.staff_pin_salt}:${String(body.pin || "").trim()}`);
    if (typedHash !== shopServer.staff_pin_sha256) {
      ShopService.failedAttempts += 1;
      return ShopService.json({ ok: false, field: "pin", reason: "That staff PIN is not right." }, 403);
    }
    ShopService.failedAttempts = 0;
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
    const keyText = String(env.SIGNING_KEY_JWK || "").replace(/^﻿/, "").trim();
    if (!keyText) {
      throw new Error("SIGNING_KEY_JWK is not set for this deployment.");
    }
    const privateJwk = JSON.parse(keyText);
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
   * :return: The Response.
   */
  static json(value, status = 200) {
    return new Response(JSON.stringify(value), {
      status: status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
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
    // Fail closed with a readable reason; never echo the request or any secret.
    return ShopService.json({ ok: false, reason: `The shop's service failed: ${error?.name || "Error"}: ${String(error?.message || error).slice(0, 200)}` }, 500);
  }
}
