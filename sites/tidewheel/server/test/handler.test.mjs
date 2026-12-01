// Tests for Tidewheel's passport service. Run after tools/make_keys.mjs and
// tools/build_all.mjs local:  node --test "sites/tidewheel/server/test/*.test.mjs"
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { handleRequest, PassportService } from "../handler.js";
import { AccessLog, CanonicalJson, OperatorToken, PassportCrypto } from "../../public/vendor/access-gate/index.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const SECRETS = process.env.PASSPORTLOOP_SECRETS || resolve(REPO_ROOT, "..", "_secrets");
const SERVER_CONFIG = JSON.parse(readFileSync(join(REPO_ROOT, "sites", "tidewheel", "server", "generated", "server-config.json"), "utf8"));
const TRUST_LIST = JSON.parse(readFileSync(join(REPO_ROOT, "sites", "registry", "public", "trust-list.json"), "utf8"));
const PUBLIC_KEYS = JSON.parse(readFileSync(join(REPO_ROOT, "config", "keys.public.json"), "utf8"));
const ENV = { SIGNING_KEY_JWK: readFileSync(join(SECRETS, "tidewheel.private.jwk.json"), "utf8") };
const MAKER = SERVER_CONFIG.origin;
const QUAYSIDE = SERVER_CONFIG.origins.quayside;
const CELLBARROW = SERVER_CONFIG.origins.cellbarrow;
const CAFE = SERVER_CONFIG.origins.repaircafe;

/**
 * Read a private key from the secrets folder.
 *
 * :param name: The key's name.
 * :return: The private JWK.
 */
function privateKey(name) {
  return JSON.parse(readFileSync(join(SECRETS, `${name}.private.jwk.json`), "utf8"));
}

/**
 * Sign an access token the way an operator's server does.
 *
 * :param operatorName: "quayside" or "cellbarrow".
 * :param overrides: Claims to replace.
 * :return: A promise of the token.
 */
async function tokenFor(operatorName, overrides = {}) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const claims = {
    iss: SERVER_CONFIG.origins[operatorName],
    aud: MAKER,
    sub: "staff-1",
    scope: "legitimate_interest_model",
    purposes: ["repair"],
    iat: nowSeconds,
    exp: nowSeconds + 900,
    jti: crypto.randomUUID(),
    ...overrides,
  };
  return OperatorToken.issue(claims, privateKey(operatorName), PUBLIC_KEYS[operatorName].kid);
}

/**
 * Post a JSON body to the service.
 *
 * :param path: The path.
 * :param body: The JSON body.
 * :param headers: Extra headers.
 * :return: A promise of {status, json}.
 */
async function post(path, body, headers = {}) {
  const response = await handleRequest(new Request(`${MAKER}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  }), ENV);
  return { status: response.status, json: response.status === 202 ? null : await response.json(), headers: response.headers };
}

/**
 * Call the MCP tool and parse its text result.
 *
 * :param args: The tool arguments.
 * :param headers: Extra headers, such as Authorization and Origin.
 * :return: A promise of {isError, outcome}.
 */
async function callDossier(args, headers) {
  const { json } = await post("/mcp", { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "get_repair_dossier", arguments: args } }, headers);
  return { isError: json.result.isError, outcome: JSON.parse(json.result.content[0].text) };
}

beforeEach(() => {
  PassportService.failedOwnerAttempts.clear();
  PassportService.trustListCache = { fetchedAt: 0, result: null };
  globalThis.fetch = async (url) => {
    assert.equal(String(url), SERVER_CONFIG.registry_trust_list_url, "only the registry is fetched");
    return new Response(JSON.stringify(TRUST_LIST), { status: 200, headers: { "Content-Type": "application/json" } });
  };
});

test("the owner's code unlocks a signed health report for the site they chose", async () => {
  const { status, json } = await post("/api/health", { passport_id: "TW-LMT-000123", owner_code: "tw-7q4k-2m9p", recipient_origin: CAFE, purpose: "residual_value_assessment" }, { Origin: MAKER });
  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.fields.state_of_health.soh_pct, 71);
  assert.equal(json.facts.released_to, CAFE);
  assert.match(json.facts.legal_basis, /Annex XIII point 4/);
  const signatureValid = await PassportCrypto.verifyEs256(CanonicalJson.stringify({ fields: json.fields, facts: json.facts }), json.signature.value, PUBLIC_KEYS.tidewheel);
  assert.equal(signatureValid, true);
  assert.equal(JSON.stringify(json).includes("owner_code"), false, "the owner code and its hash never leave the server");
});

test("a wrong owner code is refused, and guessing is stopped after five tries", async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { status, json } = await post("/api/health", { passport_id: "TW-LMT-000456", owner_code: "TW-0000-0000", recipient_origin: CAFE, purpose: "residual_value_assessment" });
    assert.equal(status, 403);
    assert.equal(json.field, "owner_code");
  }
  const blocked = await post("/api/health", { passport_id: "TW-LMT-000456", owner_code: "TW-3J8D-6X2L", recipient_origin: CAFE, purpose: "residual_value_assessment" });
  assert.equal(blocked.status, 429);
});

test("other sites cannot call the owner endpoint directly, and unknown purposes and batteries are refused", async () => {
  assert.equal((await post("/api/health", { passport_id: "TW-LMT-000123", owner_code: "TW-7Q4K-2M9P", recipient_origin: CAFE, purpose: "residual_value_assessment" }, { Origin: CAFE })).status, 403);
  assert.equal((await post("/api/health", { passport_id: "TW-LMT-000123", owner_code: "TW-7Q4K-2M9P", recipient_origin: CAFE, purpose: "marketing" })).status, 400);
  assert.equal((await post("/api/health", { passport_id: "TW-LMT-999999", owner_code: "x", recipient_origin: CAFE, purpose: "residual_value_assessment" })).status, 404);
});

test("the MCP server answers initialize, tools/list, notifications and preflight", async () => {
  const init = await post("/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, { Origin: QUAYSIDE });
  assert.equal(init.json.result.protocolVersion, "2025-06-18");
  assert.equal(init.headers.get("Access-Control-Allow-Origin"), QUAYSIDE);
  const notified = await post("/mcp", { jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(notified.status, 202);
  const listed = await post("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(listed.json.result.tools.map((tool) => tool.name), ["get_repair_dossier"]);
  const preflight = await handleRequest(new Request(`${MAKER}/mcp`, { method: "OPTIONS", headers: { Origin: QUAYSIDE } }), ENV);
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("Access-Control-Allow-Headers"), /Authorization/);
});

test("the MCP server answers ping, gives -32602 for an unknown tool and accepts a lower-case bearer scheme", async () => {
  const pinged = await post("/mcp", { jsonrpc: "2.0", id: 3, method: "ping" });
  assert.deepEqual(pinged.json, { jsonrpc: "2.0", id: 3, result: {} });
  const unknownTool = await post("/mcp", { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_battery", arguments: {} } });
  assert.equal(unknownTool.json.error.code, -32602);
  const quaysideToken = await tokenFor("quayside");
  const lowerCase = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: QUAYSIDE, Authorization: `bearer ${quaysideToken}` });
  assert.equal(lowerCase.isError, false);
});

test("the repair dossier needs a registered operator's token", async () => {
  const withoutToken = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: CAFE });
  assert.equal(withoutToken.isError, true);
  assert.match(withoutToken.outcome.reason, /No operator access token/);

  const quaysideToken = await tokenFor("quayside");
  const allowed = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: QUAYSIDE, Authorization: `Bearer ${quaysideToken}` });
  assert.equal(allowed.isError, false);
  assert.equal(allowed.outcome.fields.dismantling.cell_count, 40);
  assert.equal(allowed.outcome.facts.released_to, QUAYSIDE);
  assert.equal(allowed.outcome.fields.state_of_health, undefined, "no individual data in the dossier");

  const cellbarrowToken = await tokenFor("cellbarrow");
  const revoked = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: CELLBARROW, Authorization: `Bearer ${cellbarrowToken}` });
  assert.equal(revoked.isError, true);
  assert.match(revoked.outcome.reason, /Cellbarrow Fix-It's registry credential was revoked on 20 Nov 2026 because/);

  const borrowed = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: CELLBARROW, Authorization: `Bearer ${quaysideToken}` });
  assert.equal(borrowed.isError, true);
  assert.match(borrowed.outcome.reason, /request came from/);

  const logLengthBefore = PassportService.accessLog.length;
  const wrongPurpose = await callDossier({ passport_id: "TW-LMT-000123", purpose: "recycling" }, { Origin: QUAYSIDE, Authorization: `Bearer ${quaysideToken}` });
  assert.equal(wrongPurpose.isError, true);
  assert.match(wrongPurpose.outcome.reason, /does not cover the purpose/);
  assert.equal(PassportService.accessLog.length, logLengthBefore + 1, "the purpose refusal is logged");

  const expiredToken = await tokenFor("quayside", { iat: Math.floor(Date.now() / 1000) - 3600, exp: Math.floor(Date.now() / 1000) - 2700 });
  const expired = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: QUAYSIDE, Authorization: `Bearer ${expiredToken}` });
  assert.match(expired.outcome.reason, /expired/);
});

test("a dossier request without a passport id or with an unknown purpose is refused before any token check, and not logged", async () => {
  const logLengthBefore = PassportService.accessLog.length;
  const noPassport = await callDossier({ purpose: "repair" }, { Origin: CAFE });
  assert.equal(noPassport.isError, true);
  assert.equal(noPassport.outcome.reason, "Give the battery's passport id, such as TW-LMT-000123.");
  const unknownPurpose = await callDossier({ passport_id: "TW-LMT-000123", purpose: "marketing" }, { Origin: CAFE });
  assert.equal(unknownPurpose.outcome.reason, "Choose one of the purposes the regulation names: repair, remanufacturing, second_life, recycling.");
  const arrayPurpose = await callDossier({ passport_id: "TW-LMT-000123", purpose: ["repair"] }, { Origin: QUAYSIDE, Authorization: `Bearer ${await tokenFor("quayside")}` });
  assert.equal(arrayPurpose.isError, true);
  assert.match(arrayPurpose.outcome.reason, /^Choose one of the purposes/);
  assert.equal(PassportService.accessLog.length, logLengthBefore, "nothing is logged");
});

test("a registry outage or a trust list that is not JSON keeps restricted data closed", async () => {
  globalThis.fetch = async () => new Response("down", { status: 503 });
  const quaysideToken = await tokenFor("quayside");
  const outcome = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: QUAYSIDE, Authorization: `Bearer ${quaysideToken}` });
  assert.equal(outcome.isError, true);
  assert.match(outcome.outcome.reason, /stays closed/);
  // An HTML page with status 200, such as a host's fallback page.
  globalThis.fetch = async () => new Response("<!doctype html><title>Registry</title>", { status: 200, headers: { "Content-Type": "text/html" } });
  const htmlList = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: QUAYSIDE, Authorization: `Bearer ${quaysideToken}` });
  assert.equal(htmlList.isError, true);
  assert.equal(htmlList.outcome.reason, "The registry's trust list is not valid JSON, so restricted data stays closed.");
});

test("every release and refusal is in a valid hash-chained log", async () => {
  const entries = PassportService.accessLog.map((record) => record.entry);
  const logged = (predicate) => entries.some(predicate);
  assert.ok(logged((entry) => entry.event === "released" && entry.tier === "individual" && entry.released_to === CAFE), "the health release");
  assert.ok(logged((entry) => entry.event === "released" && entry.tier === "legitimate_interest_model" && entry.released_to === QUAYSIDE), "the dossier release");
  assert.ok(logged((entry) => entry.event === "refused" && entry.reason === "wrong owner code"), "a wrong owner code");
  assert.ok(logged((entry) => entry.event === "refused" && /revoked/.test(entry.reason)), "the revoked shop");
  assert.ok(logged((entry) => entry.event === "refused" && /No operator access token/.test(entry.reason)), "the missing token");
  assert.ok(logged((entry) => entry.event === "refused" && /request came from/.test(entry.reason)), "the borrowed token");
  assert.ok(logged((entry) => entry.event === "refused" && /has expired/.test(entry.reason)), "the expired token");
  assert.ok(logged((entry) => entry.event === "refused" && /stays closed/.test(entry.reason)), "the registry outage");
  assert.deepEqual(await AccessLog.verifyChain(PassportService.accessLog, PassportService.accessLogStart), { ok: true });
  const logText = JSON.stringify(PassportService.accessLog).toUpperCase();
  for (const ownerCode of ["TW-7Q4K-2M9P", "TW-0000-0000", "TW-3J8D-6X2L"]) {
    assert.equal(logText.includes(ownerCode), false, `no owner code ${ownerCode} in the log`);
  }
});

test("a battery locked after five wrong codes opens again once the lock time has passed", async () => {
  const request = { passport_id: "TW-LMT-000789", recipient_origin: CAFE, purpose: "residual_value_assessment" };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await post("/api/health", { ...request, owner_code: "TW-0000-0000" }, { Origin: MAKER });
  }
  assert.equal((await post("/api/health", { ...request, owner_code: "TW-9V5N-4C7R" }, { Origin: MAKER })).status, 429);
  PassportService.failedOwnerAttempts.get("TW-LMT-000789|local").lockedUntil = Date.now() - 1;
  assert.equal((await post("/api/health", { ...request, owner_code: "TW-9V5N-4C7R" }, { Origin: MAKER })).status, 200);
});

test("wrong owner codes from one address do not lock the battery for another address", async () => {
  const request = { passport_id: "TW-LMT-000123", recipient_origin: CAFE, purpose: "residual_value_assessment" };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await post("/api/health", { ...request, owner_code: "TW-0000-0000" }, { "CF-Connecting-IP": "203.0.113.7" });
  }
  assert.equal((await post("/api/health", { ...request, owner_code: "TW-7Q4K-2M9P" }, { Origin: MAKER, "CF-Connecting-IP": "203.0.113.7" })).status, 429);
  assert.equal((await post("/api/health", { ...request, owner_code: "TW-7Q4K-2M9P" }, { Origin: MAKER, "CF-Connecting-IP": "198.51.100.9" })).status, 200);
});

test("Object.prototype names, an array purpose, a null body and a data: recipient are refused without a release", async () => {
  const toStringPurpose = await post("/api/health", { passport_id: "TW-LMT-000123", owner_code: "TW-7Q4K-2M9P", recipient_origin: CAFE, purpose: "toString" }, { Origin: MAKER });
  assert.equal(toStringPurpose.status, 400);
  const arrayPurpose = await post("/api/health", { passport_id: "TW-LMT-000123", owner_code: "TW-7Q4K-2M9P", recipient_origin: CAFE, purpose: ["residual_value_assessment"] }, { Origin: MAKER });
  assert.equal(arrayPurpose.status, 400);
  const constructorId = await post("/api/health", { passport_id: "constructor", owner_code: "x", recipient_origin: CAFE, purpose: "residual_value_assessment" }, { Origin: MAKER });
  assert.equal(constructorId.status, 404);
  assert.equal((await post("/api/health", null, { Origin: MAKER })).status, 400);
  const dataRecipient = await post("/api/health", { passport_id: "TW-LMT-000123", owner_code: "TW-7Q4K-2M9P", recipient_origin: "data:text/plain,x", purpose: "residual_value_assessment" }, { Origin: MAKER });
  assert.equal(dataRecipient.status, 400);
});

test("a server failure on /mcp keeps its CORS headers and quotes nothing internal", async (t) => {
  t.mock.method(console, "error", () => {});
  const quaysideToken = await tokenFor("quayside");
  const response = await handleRequest(new Request(`${MAKER}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: QUAYSIDE, Authorization: `Bearer ${quaysideToken}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "get_repair_dossier", arguments: { passport_id: "TW-LMT-000123", purpose: "repair" } } }),
  }), { SIGNING_KEY_JWK: "not json" });
  assert.equal(response.status, 500);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), QUAYSIDE);
  assert.deepEqual(await response.json(), { ok: false, reason: "The passport service failed. Nothing was released." });
});

test("the access log stays verifiable when requests overlap and after old records are dropped", async () => {
  await Promise.all(Array.from({ length: 5 }, () => callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: CAFE })));
  for (let index = 0; index <= PassportService.ACCESS_LOG_LIMIT; index += 1) {
    await PassportService.logEntry({ event: "test", index: index });
  }
  assert.equal(PassportService.accessLog.length, PassportService.ACCESS_LOG_LIMIT);
  const response = await handleRequest(new Request(`${MAKER}/api/access-log`), ENV);
  assert.deepEqual((await response.json()).verified, { ok: true });
});

test("a wrong method on an API path gets 405 with an Allow header, and an unknown path 404", async () => {
  const healthGet = await handleRequest(new Request(`${MAKER}/api/health`), ENV);
  assert.equal(healthGet.status, 405);
  assert.equal(healthGet.headers.get("Allow"), "POST");
  const logPost = await post("/api/access-log", {});
  assert.equal(logPost.status, 405);
  assert.equal(logPost.headers.get("Allow"), "GET, HEAD");
  assert.equal((await handleRequest(new Request(`${MAKER}/api/access-log`, { method: "HEAD" }), ENV)).status, 200);
  assert.equal((await handleRequest(new Request(`${MAKER}/api/no-such-path`), ENV)).status, 404);
});
