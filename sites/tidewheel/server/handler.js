// Tidewheel's passport service: the only place the restricted passport data lives.
//
// POST /api/health  The owner unlocks one battery's individual data (Annex XIII point 4)
//                   with the code on their purchase card, for a recipient site and a
//                   purpose they confirmed on Tidewheel's own page or window.
// POST /mcp         An MCP server (JSON-RPC over HTTP) with get_repair_dossier. It releases
//                   the battery-model data for persons with a legitimate interest
//                   (Annex XIII point 2) only to a registered operator: the request must
//                   carry a short-lived token signed by the operator's own server, as a
//                   private header the model never sees.
//
// The same code runs in the local dev server (tools/serve_all.mjs) and in Cloudflare Pages
// Functions (functions/). It needs env.SIGNING_KEY_JWK, Tidewheel's private key.
import restrictedData from "./generated/restricted.json" with { type: "json" };
import serverConfig from "./generated/server-config.json" with { type: "json" };
import { AccessGate, AccessLog, CanonicalJson, OperatorToken, PassportCrypto, PassportPolicy, TrustList } from "../public/vendor/access-gate/index.js";

/**
 * Handles Tidewheel's passport API and its MCP server.
 */
export class PassportService {
  /**
   * The MCP protocol version this server speaks.
   */
  static MCP_PROTOCOL_VERSION = "2025-06-18";

  /**
   * How long a fetched trust list is reused, in milliseconds.
   */
  static TRUST_LIST_CACHE_MS = 5 * 60 * 1000;

  /**
   * The source named in every release.
   */
  static SOURCE = "Tidewheel Bikes battery passport service (fictional demo)";

  /**
   * The last verified trust list and when it was fetched, shared by requests in one instance.
   */
  static trustListCache = { fetchedAt: 0, result: null };

  /**
   * Failed owner-code attempts per battery, in this instance. A real service keeps them in
   * a shared store; this slows down guessing in the demo.
   */
  static failedOwnerAttempts = new Map();

  /**
   * The access log of this instance, hash-chained.
   */
  static accessLog = [];

  /**
   * Route a request.
   *
   * :param request: A Fetch API Request.
   * :param env: The environment, with SIGNING_KEY_JWK.
   * :return: A promise of the Response.
   */
  static async handle(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") {
      return PassportService.handleMcp(request, env);
    }
    if (url.pathname === "/api/health" && request.method === "POST") {
      return PassportService.handleHealth(request, env);
    }
    if (url.pathname === "/api/access-log" && request.method === "GET") {
      return PassportService.json({ records: PassportService.accessLog.slice(-20), verified: await AccessLog.verifyChain(PassportService.accessLog) });
    }
    return PassportService.json({ ok: false, reason: "Not found." }, 404);
  }

  /**
   * Release one battery's individual data to the recipient the owner confirmed.
   *
   * :param request: The request, with JSON {passport_id, owner_code, recipient_origin, purpose}.
   * :param env: The environment.
   * :return: A promise of the Response.
   */
  static async handleHealth(request, env) {
    const requestOrigin = request.headers.get("Origin");
    if (requestOrigin && requestOrigin !== serverConfig.origin) {
      return PassportService.json({ ok: false, reason: "Owners unlock battery data on Tidewheel's own page or window only." }, 403);
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return PassportService.json({ ok: false, reason: "The request is not JSON." }, 400);
    }
    const battery = restrictedData.batteries[body.passport_id];
    if (!battery) {
      return PassportService.json({ ok: false, reason: `There is no Tidewheel battery passport ${body.passport_id}.` }, 404);
    }
    if (!PassportPolicy.INDIVIDUAL_PURPOSES[body.purpose]) {
      return PassportService.json({ ok: false, reason: `Choose one of the purposes the regulation names: ${Object.keys(PassportPolicy.INDIVIDUAL_PURPOSES).join(", ")}.` }, 400);
    }
    let recipientOrigin;
    try {
      recipientOrigin = new URL(body.recipient_origin).origin;
    } catch {
      return PassportService.json({ ok: false, reason: "The recipient site is missing." }, 400);
    }
    const attempts = PassportService.failedOwnerAttempts.get(body.passport_id) || 0;
    if (attempts >= 5) {
      return PassportService.json({ ok: false, reason: "Too many wrong codes for this battery. Try again later." }, 429);
    }
    const typedCode = String(body.owner_code || "").toUpperCase().replace(/\s+/g, "");
    const typedHash = await PassportCrypto.sha256Hex(`${battery.owner_code_salt}:${typedCode}`);
    if (!PassportService.sameText(typedHash, battery.owner_code_sha256)) {
      PassportService.failedOwnerAttempts.set(body.passport_id, attempts + 1);
      await PassportService.logEntry({ event: "refused", tier: "individual", passport_id: body.passport_id, recipient: recipientOrigin, reason: "wrong owner code" });
      return PassportService.json({ ok: false, field: "owner_code", reason: "That owner code does not match this battery. It is on the card that came with the battery." }, 403);
    }
    PassportService.failedOwnerAttempts.delete(body.passport_id);
    const now = new Date();
    const ownerConsent = {
      passport_id: body.passport_id,
      recipient_origin: recipientOrigin,
      purpose: body.purpose,
      confirmed_at: now.toISOString(),
      method: "owner_code",
    };
    const passport = PassportService.passportRecord(body.passport_id);
    const released = await AccessGate.release(
      passport,
      { tier: "individual", purpose: body.purpose, callerOrigin: recipientOrigin, passportId: body.passport_id },
      { verifiedList: null, ownerConsent: ownerConsent },
      { source: PassportService.SOURCE, now: now },
    );
    return PassportService.signedReleaseResponse(released, env);
  }

  /**
   * Answer one MCP JSON-RPC message.
   *
   * :param request: The request.
   * :param env: The environment.
   * :return: A promise of the Response.
   */
  static async handleMcp(request, env) {
    const corsHeaders = PassportService.mcpCorsHeaders(request);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (request.method !== "POST") {
      return new Response("MCP endpoint: POST JSON-RPC messages here.", { status: 405, headers: { ...corsHeaders, Allow: "POST, OPTIONS" } });
    }
    let message;
    try {
      message = await request.json();
    } catch {
      return PassportService.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400, corsHeaders);
    }
    if (message.id === undefined || message.id === null) {
      return new Response(null, { status: 202, headers: corsHeaders });
    }
    const reply = (result) => PassportService.json({ jsonrpc: "2.0", id: message.id, result: result }, 200, corsHeaders);
    if (message.method === "initialize") {
      return reply({
        protocolVersion: PassportService.MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "tidewheel-passport-mcp", title: "Tidewheel battery passport (restricted data)", version: "0.1.0" },
        instructions: "Restricted battery passport data for registered operators. Each call needs the operator's access token as a private Authorization header.",
      });
    }
    if (message.method === "tools/list") {
      return reply({ tools: [PassportService.dossierToolDefinition()] });
    }
    if (message.method === "tools/call" && message.params?.name === "get_repair_dossier") {
      const outcome = await PassportService.repairDossier(request, message.params.arguments || {}, env);
      return reply({ content: [{ type: "text", text: JSON.stringify(outcome) }], isError: !outcome.ok });
    }
    return PassportService.json({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } }, 200, corsHeaders);
  }

  /**
   * Describe the MCP tool.
   *
   * :return: The tool definition.
   */
  static dossierToolDefinition() {
    return {
      name: "get_repair_dossier",
      title: "Repair dossier (persons with a legitimate interest)",
      description: "Return the restricted battery-model data a registered repairer, remanufacturer, second-life operator or recycler needs: detailed composition, part numbers and spare sources, dismantling steps, tools, warnings and safety measures (Annex XIII point 2). Works only when the calling operator's site sent its signed access token; otherwise it returns the reason it refused.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["passport_id", "purpose"],
        properties: {
          passport_id: { type: "string", description: "The battery's passport id, such as TW-LMT-000123." },
          purpose: { type: "string", enum: Object.keys(PassportPolicy.MODEL_PURPOSES), description: "Why the operator needs it." },
        },
      },
    };
  }

  /**
   * Check the operator's token and the registry, then release the battery-model data.
   *
   * :param request: The MCP request, with its Authorization and Origin headers.
   * :param args: {passport_id, purpose}.
   * :param env: The environment.
   * :return: A promise of the released block or the refusal, as plain data.
   */
  static async repairDossier(request, args, env) {
    const battery = restrictedData.batteries[args.passport_id];
    if (!battery) {
      return { ok: false, reason: `There is no Tidewheel battery passport ${args.passport_id}.` };
    }
    const trustListResult = await PassportService.verifiedTrustList();
    if (!trustListResult.ok) {
      await PassportService.logEntry({ event: "refused", tier: "legitimate_interest_model", passport_id: args.passport_id, reason: trustListResult.reason });
      return { ok: false, reason: trustListResult.reason };
    }
    const authorization = request.headers.get("Authorization") || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : null;
    const tokenResult = await OperatorToken.verify(token, trustListResult.list, {
      audience: serverConfig.origin,
      now: new Date(),
      requestOrigin: request.headers.get("Origin") || null,
    });
    if (!tokenResult.ok) {
      await PassportService.logEntry({ event: "refused", tier: "legitimate_interest_model", passport_id: args.passport_id, reason: tokenResult.reason });
      return { ok: false, reason: `${tokenResult.reason} The repair dossier is only for registered operators, requested from their own signed-in site.` };
    }
    if (!Array.isArray(tokenResult.claims.purposes) || !tokenResult.claims.purposes.includes(args.purpose)) {
      return { ok: false, reason: `The operator's token does not cover the purpose "${args.purpose}".` };
    }
    const released = await AccessGate.release(
      PassportService.passportRecord(args.passport_id),
      { tier: "legitimate_interest_model", purpose: args.purpose, callerOrigin: tokenResult.claims.iss, passportId: args.passport_id },
      { verifiedList: trustListResult.list, ownerConsent: null },
      { source: PassportService.SOURCE, now: new Date() },
    );
    if (!released.ok) {
      await PassportService.logEntry({ event: "refused", tier: "legitimate_interest_model", passport_id: args.passport_id, caller: tokenResult.claims.iss, reason: released.reason });
      return released;
    }
    const signedRelease = await PassportService.signRelease(released, env);
    await PassportService.logEntry({ event: "released", tier: released.tier, passport_id: args.passport_id, receipt_id: released.facts.receipt_id, released_to: released.facts.released_to, purpose: released.facts.purpose, sha256: released.facts.sha256 });
    return signedRelease;
  }

  /**
   * Fetch the registry's trust list and verify it with the pinned registry key.
   *
   * :return: A promise of {ok, list} or {ok: false, reason}.
   */
  static async verifiedTrustList() {
    const cache = PassportService.trustListCache;
    if (cache.result?.ok && Date.now() - cache.fetchedAt < PassportService.TRUST_LIST_CACHE_MS) {
      return TrustList.verify(cache.signedList, serverConfig.registry_public_jwk, new Date());
    }
    try {
      const response = await fetch(serverConfig.registry_trust_list_url, { headers: { Accept: "application/json" } });
      if (!response.ok) {
        return { ok: false, reason: `The registry's trust list could not be fetched (HTTP ${response.status}), so restricted data stays closed.` };
      }
      const signedList = await response.json();
      const result = await TrustList.verify(signedList, serverConfig.registry_public_jwk, new Date());
      PassportService.trustListCache = { fetchedAt: Date.now(), signedList: signedList, result: result };
      return result;
    } catch (error) {
      return { ok: false, reason: `The registry could not be reached (${error.message}), so restricted data stays closed.` };
    }
  }

  /**
   * Build the passport record the access gate reads: the model's tiers plus one battery's data.
   *
   * :param passportId: The passport id.
   * :return: The record.
   */
  static passportRecord(passportId) {
    const battery = restrictedData.batteries[passportId];
    const model = restrictedData.models[battery.model];
    return {
      passport_id: passportId,
      as_of: restrictedData.as_of,
      tiers: {
        legitimate_interest_model: model.legitimate_interest_model,
        authority: model.authority,
        individual: battery.individual,
      },
    };
  }

  /**
   * Sign a release with Tidewheel's key and log it, or pass a refusal through.
   *
   * :param released: The access gate's result.
   * :param env: The environment.
   * :return: A promise of the Response.
   */
  static async signedReleaseResponse(released, env) {
    if (!released.ok) {
      return PassportService.json(released, 403);
    }
    const signedRelease = await PassportService.signRelease(released, env);
    await PassportService.logEntry({ event: "released", tier: released.tier, passport_id: released.facts.passport_id, receipt_id: released.facts.receipt_id, released_to: released.facts.released_to, purpose: released.facts.purpose, sha256: released.facts.sha256 });
    return PassportService.json(signedRelease);
  }

  /**
   * Add Tidewheel's ES256 signature over the canonical JSON of {fields, facts}.
   *
   * :param released: A successful release.
   * :param env: The environment, with SIGNING_KEY_JWK.
   * :return: A promise of the release with signature and signer key id.
   */
  static async signRelease(released, env) {
    const privateJwk = PassportService.signingKey(env);
    const signature = await PassportCrypto.signEs256(CanonicalJson.stringify({ fields: released.fields, facts: released.facts }), privateJwk);
    return { ...released, signature: { alg: "ES256", kid: privateJwk.kid || null, value: signature } };
  }

  /**
   * Read Tidewheel's private signing key from the environment.
   *
   * A secret set through a Windows pipe can start with a byte-order mark, so it is removed.
   *
   * :param env: The environment, with SIGNING_KEY_JWK.
   * :return: The private JWK.
   * :raises Error: When the key is not set.
   */
  static signingKey(env) {
    const keyText = String(env.SIGNING_KEY_JWK || "").replace(/^﻿/, "").trim();
    if (!keyText) {
      throw new Error("SIGNING_KEY_JWK is not set for this deployment.");
    }
    return JSON.parse(keyText);
  }

  /**
   * Append to the hash-chained access log.
   *
   * :param entry: The entry, with no personal data.
   * :return: A promise that resolves when it is added.
   */
  static async logEntry(entry) {
    const record = await AccessLog.nextRecord(PassportService.accessLog, { ...entry, at: new Date().toISOString() });
    PassportService.accessLog.push(record);
    if (PassportService.accessLog.length > 500) {
      PassportService.accessLog.splice(0, PassportService.accessLog.length - 500);
    }
  }

  /**
   * CORS headers for the MCP endpoint, which any operator site's browser may call.
   * The token, not the origin, decides what is released.
   *
   * :param request: The request.
   * :return: The headers.
   */
  static mcpCorsHeaders(request) {
    return {
      "Access-Control-Allow-Origin": request.headers.get("Origin") || "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Session-Id",
      "Access-Control-Expose-Headers": "Mcp-Session-Id",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    };
  }

  /**
   * Compare two hex digests in constant time.
   *
   * :param firstText: One digest.
   * :param secondText: The other digest.
   * :return: True when they are equal.
   */
  static sameText(firstText, secondText) {
    if (firstText.length !== secondText.length) {
      return false;
    }
    let difference = 0;
    for (let index = 0; index < firstText.length; index += 1) {
      difference |= firstText.charCodeAt(index) ^ secondText.charCodeAt(index);
    }
    return difference === 0;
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
    return await PassportService.handle(request, env);
  } catch (error) {
    // Fail closed with a readable reason; never echo the request or any secret.
    return PassportService.json({ ok: false, reason: `The passport service failed: ${error?.name || "Error"}: ${String(error?.message || error).slice(0, 200)}` }, 500);
  }
}
