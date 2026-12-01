// Tidewheel's passport service, which releases restricted passport data.
//
// POST /api/health      The owner unlocks one battery's individual data (Annex XIII point 4)
//                       with its owner code, for a recipient site and a purpose they chose
//                       on Tidewheel's own page or window.
// POST /mcp             An MCP server (JSON-RPC over HTTP) with one tool, get_repair_dossier.
//                       It releases the battery-model data for persons with a legitimate
//                       interest (Annex XIII point 2) to registered operators only. A dossier
//                       request must carry a short-lived token, signed by the operator's own
//                       server, in the Authorization header. The model never sees that token.
// GET  /api/access-log  The last 20 records of this instance's hash-chained access log, and
//                       whether the chain verifies.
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
   * Wrong owner codes per battery and client IP address in this instance, as
   * {count, lockedUntil}, keyed "<passport id>|<address>". A real service keeps them in a
   * shared store.
   */
  static failedOwnerAttempts = new Map();

  /**
   * How many battery and address pairs failedOwnerAttempts holds before it is emptied.
   */
  static MAX_TRACKED_CLIENTS = 1000;

  /**
   * Wrong owner codes allowed for one battery from one address before that address is locked out of it.
   */
  static OWNER_CODE_ATTEMPTS = 5;

  /**
   * How long a battery stays locked for that address after too many wrong codes, in milliseconds.
   */
  static OWNER_CODE_LOCK_MS = 10 * 60 * 1000;

  /**
   * The newest records of this instance's hash-chained access log, oldest first.
   */
  static accessLog = [];

  /**
   * The previous_hash of the oldest record kept, so the log still verifies after old
   * records are dropped.
   */
  static accessLogStart = AccessLog.GENESIS;

  /**
   * How many access-log records this instance keeps.
   */
  static ACCESS_LOG_LIMIT = 500;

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
    if (url.pathname === "/api/access-log" && (request.method === "GET" || request.method === "HEAD")) {
      // Check a copy, because other requests can add and drop records while the check runs.
      const records = PassportService.accessLog.slice();
      const verified = await AccessLog.verifyChain(records, PassportService.accessLogStart);
      return PassportService.json({ records: records.slice(-20), verified: verified });
    }
    if (url.pathname === "/api/health") {
      return PassportService.json({ ok: false, reason: "Use POST for /api/health." }, 405, { Allow: "POST" });
    }
    if (url.pathname === "/api/access-log") {
      return PassportService.json({ ok: false, reason: "Use GET for /api/access-log." }, 405, { Allow: "GET, HEAD" });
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
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return PassportService.json({ ok: false, reason: "The request is not a JSON object." }, 400);
    }
    const battery = PassportService.battery(body.passport_id);
    if (!battery) {
      const reason = typeof body.passport_id === "string" ? `There is no Tidewheel battery passport ${body.passport_id.slice(0, 40)}.` : "Give the battery's passport id, such as TW-LMT-000123.";
      return PassportService.json({ ok: false, reason: reason }, 404);
    }
    if (typeof body.purpose !== "string" || !PassportPolicy.INDIVIDUAL_PURPOSES[body.purpose]) {
      return PassportService.json({ ok: false, reason: `Choose one of the purposes the regulation names: ${Object.keys(PassportPolicy.INDIVIDUAL_PURPOSES).join(", ")}.` }, 400);
    }
    let recipientOrigin = null;
    try {
      const recipientUrl = new URL(body.recipient_origin);
      // A host name has at most 253 characters, so a longer origin is not a real site.
      if ((recipientUrl.protocol === "https:" || recipientUrl.protocol === "http:") && recipientUrl.origin.length <= 300) {
        recipientOrigin = recipientUrl.origin;
      }
    } catch {
      // Not a URL, so recipientOrigin stays null and is refused below.
    }
    if (!recipientOrigin) {
      return PassportService.json({ ok: false, reason: "The recipient site is missing or is not an http or https address." }, 400);
    }
    // Cloudflare sets CF-Connecting-IP to the visitor's address. The local dev server has
    // none, so all local requests share one count per battery.
    const attemptsKey = `${body.passport_id}|${request.headers.get("CF-Connecting-IP") || "local"}`;
    const attempts = PassportService.failedOwnerAttempts.get(attemptsKey) || { count: 0, lockedUntil: 0 };
    if (Date.now() < attempts.lockedUntil) {
      const minutesLeft = Math.ceil((attempts.lockedUntil - Date.now()) / 60000);
      return PassportService.json({ ok: false, reason: `Too many wrong codes for this battery. Try again in ${minutesLeft} ${minutesLeft === 1 ? "minute" : "minutes"}.` }, 429);
    }
    const typedCode = PassportPolicy.normaliseOwnerCode(body.owner_code || "");
    const typedHash = await PassportCrypto.sha256Hex(`${battery.owner_code_salt}:${typedCode}`);
    if (!PassportService.sameText(typedHash, battery.owner_code_sha256)) {
      const failedCount = attempts.count + 1;
      const lockNow = failedCount >= PassportService.OWNER_CODE_ATTEMPTS;
      if (!PassportService.failedOwnerAttempts.has(attemptsKey) && PassportService.failedOwnerAttempts.size >= PassportService.MAX_TRACKED_CLIENTS) {
        PassportService.failedOwnerAttempts.clear();
      }
      PassportService.failedOwnerAttempts.set(attemptsKey, {
        count: lockNow ? 0 : failedCount,
        lockedUntil: lockNow ? Date.now() + PassportService.OWNER_CODE_LOCK_MS : 0,
      });
      await PassportService.logEntry({ event: "refused", tier: "individual", passport_id: body.passport_id, recipient: recipientOrigin, reason: "wrong owner code" });
      return PassportService.json({ ok: false, field: "owner_code", reason: "That owner code does not match this battery. It is on the card that came with the battery." }, 403);
    }
    PassportService.failedOwnerAttempts.delete(attemptsKey);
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
    if (!released.ok) {
      return PassportService.json(released, 403);
    }
    return PassportService.json(await PassportService.signAndLog(released, env));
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
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return PassportService.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request. Send one JSON-RPC message as a JSON object." } }, 400, corsHeaders);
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
    if (message.method === "ping") {
      return reply({});
    }
    if (message.method === "tools/call") {
      if (message.params?.name !== "get_repair_dossier") {
        return PassportService.json({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "Unknown tool. This server has one tool, get_repair_dossier." } }, 200, corsHeaders);
      }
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
    const battery = PassportService.battery(args.passport_id);
    if (!battery) {
      return { ok: false, reason: typeof args.passport_id === "string" ? `There is no Tidewheel battery passport ${args.passport_id.slice(0, 40)}.` : "Give the battery's passport id, such as TW-LMT-000123." };
    }
    if (typeof args.purpose !== "string" || !PassportPolicy.MODEL_PURPOSES[args.purpose]) {
      return { ok: false, reason: `Choose one of the purposes the regulation names: ${Object.keys(PassportPolicy.MODEL_PURPOSES).join(", ")}.` };
    }
    const trustListResult = await PassportService.verifiedTrustList();
    if (!trustListResult.ok) {
      await PassportService.logEntry({ event: "refused", tier: "legitimate_interest_model", passport_id: args.passport_id, reason: trustListResult.reason });
      return { ok: false, reason: trustListResult.reason };
    }
    const authorization = request.headers.get("Authorization") || "";
    const token = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1] || null;
    const tokenResult = await OperatorToken.verify(token, trustListResult.list, {
      audience: serverConfig.origin,
      now: new Date(),
      requestOrigin: request.headers.get("Origin") || null,
    });
    if (!tokenResult.ok) {
      await PassportService.logEntry({ event: "refused", tier: "legitimate_interest_model", passport_id: args.passport_id, reason: tokenResult.reason });
      return { ok: false, reason: `${tokenResult.reason} Only a registered operator's staff can get the repair dossier, by signing in and asking on the operator's own site.` };
    }
    const claims = tokenResult.claims;
    let tokenProblem = null;
    if (claims.scope !== "legitimate_interest_model") {
      tokenProblem = "The operator's token is not for battery-model data.";
    } else if (!Array.isArray(claims.purposes) || !claims.purposes.includes(args.purpose)) {
      tokenProblem = `The operator's token does not cover the purpose "${args.purpose}" for battery-model data.`;
    }
    if (tokenProblem) {
      await PassportService.logEntry({ event: "refused", tier: "legitimate_interest_model", passport_id: args.passport_id, caller: claims.iss, reason: tokenProblem });
      return { ok: false, reason: tokenProblem };
    }
    const released = await AccessGate.release(
      PassportService.passportRecord(args.passport_id),
      { tier: "legitimate_interest_model", purpose: args.purpose, callerOrigin: claims.iss, passportId: args.passport_id },
      { verifiedList: trustListResult.list, ownerConsent: null },
      { source: PassportService.SOURCE, now: new Date() },
    );
    if (!released.ok) {
      await PassportService.logEntry({ event: "refused", tier: "legitimate_interest_model", passport_id: args.passport_id, caller: claims.iss, reason: released.reason });
      return released;
    }
    return PassportService.signAndLog(released, env);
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
      const listText = await response.text();
      let signedList;
      try {
        signedList = JSON.parse(listText);
      } catch {
        return { ok: false, reason: "The registry's trust list is not valid JSON, so restricted data stays closed." };
      }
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
    const battery = PassportService.battery(passportId);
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
   * Find one battery's server-side record by its exact passport id.
   *
   * :param passportId: The passport id.
   * :return: The record, or null. Names such as "constructor" are never passport ids.
   */
  static battery(passportId) {
    return typeof passportId === "string" && Object.hasOwn(restrictedData.batteries, passportId) ? restrictedData.batteries[passportId] : null;
  }

  /**
   * Sign a successful release with Tidewheel's key and add it to the access log.
   *
   * :param released: A successful release from the access gate.
   * :param env: The environment, with SIGNING_KEY_JWK.
   * :return: A promise of the signed release.
   */
  static async signAndLog(released, env) {
    const signedRelease = await PassportService.signRelease(released, env);
    const facts = released.facts;
    await PassportService.logEntry({ event: "released", tier: released.tier, passport_id: facts.passport_id, receipt_id: facts.receipt_id, released_to: facts.released_to, purpose: facts.purpose, sha256: facts.sha256 });
    return signedRelease;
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
   * trim() also removes the byte-order mark that a secret set through a Windows pipe can
   * start with.
   *
   * :param env: The environment, with SIGNING_KEY_JWK.
   * :return: The private JWK.
   * :raises Error: When the key is not set or is not JSON. The message never quotes the key.
   */
  static signingKey(env) {
    const keyText = String(env.SIGNING_KEY_JWK || "").trim();
    if (!keyText) {
      throw new Error("SIGNING_KEY_JWK is not set for this deployment.");
    }
    try {
      return JSON.parse(keyText);
    } catch {
      throw new Error("SIGNING_KEY_JWK is not valid JSON.");
    }
  }

  /**
   * Append to the hash-chained access log, and drop the oldest records past ACCESS_LOG_LIMIT.
   *
   * :param entry: The entry, with no personal data.
   * :return: A promise that resolves when it is added.
   */
  static async logEntry(entry) {
    await AccessLog.append(PassportService.accessLog, { ...entry, at: new Date().toISOString() });
    const excess = PassportService.accessLog.length - PassportService.ACCESS_LOG_LIMIT;
    if (excess > 0) {
      PassportService.accessLog.splice(0, excess);
      PassportService.accessLogStart = PassportService.accessLog[0].previous_hash;
    }
  }

  /**
   * CORS headers for the MCP endpoint, which pages on any site may call. What is released
   * depends on the operator token, whose issuer must match the request's Origin header.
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
    // The details go to the server log only. An error message can quote the request body
    // or part of a malformed secret.
    console.error("Tidewheel passport service:", error);
    const corsHeaders = new URL(request.url).pathname === "/mcp" ? PassportService.mcpCorsHeaders(request) : {};
    return PassportService.json({ ok: false, reason: "The passport service failed. Nothing was released." }, 500, corsHeaders);
  }
}
