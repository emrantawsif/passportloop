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
  assert.match(revoked.outcome.reason, /revoked the credential of Cellbarrow Fix-It on 2026-11-20/);

  const borrowed = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: CELLBARROW, Authorization: `Bearer ${quaysideToken}` });
  assert.equal(borrowed.isError, true);
  assert.match(borrowed.outcome.reason, /request came from/);

  const wrongPurpose = await callDossier({ passport_id: "TW-LMT-000123", purpose: "recycling" }, { Origin: QUAYSIDE, Authorization: `Bearer ${quaysideToken}` });
  assert.equal(wrongPurpose.isError, true);
  assert.match(wrongPurpose.outcome.reason, /does not cover the purpose/);

  const expiredToken = await tokenFor("quayside", { iat: Math.floor(Date.now() / 1000) - 3600, exp: Math.floor(Date.now() / 1000) - 2700 });
  const expired = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: QUAYSIDE, Authorization: `Bearer ${expiredToken}` });
  assert.match(expired.outcome.reason, /expired/);
});

test("a registry outage keeps restricted data closed", async () => {
  globalThis.fetch = async () => new Response("down", { status: 503 });
  const quaysideToken = await tokenFor("quayside");
  const outcome = await callDossier({ passport_id: "TW-LMT-000123", purpose: "repair" }, { Origin: QUAYSIDE, Authorization: `Bearer ${quaysideToken}` });
  assert.equal(outcome.isError, true);
  assert.match(outcome.outcome.reason, /stays closed/);
});

test("every release and refusal is in a valid hash-chained log", async () => {
  assert.ok(PassportService.accessLog.length >= 5);
  assert.deepEqual(await AccessLog.verifyChain(PassportService.accessLog), { ok: true });
  const logText = JSON.stringify(PassportService.accessLog);
  assert.equal(logText.includes("TW-7Q4K"), false, "no owner codes in the log");
});
