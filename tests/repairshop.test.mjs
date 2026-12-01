// Tests for the repair shops, run against the rendered Quayside and Cellbarrow sites.
// Run after tools/make_keys.mjs and tools/build_all.mjs local:  node --test "tests/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SECRETS = process.env.PASSPORTLOOP_SECRETS || resolve(REPO_ROOT, "..", "_secrets");
const TODAY = new Date("2026-12-01T10:00:00.000Z");

/**
 * Import a module from a rendered shop site.
 *
 * :param shopKey: "quayside" or "cellbarrow".
 * :param relativePath: The module's path inside the site folder.
 * :return: A promise of the module.
 */
function shopModule(shopKey, relativePath) {
  return import(pathToFileURL(join(REPO_ROOT, "sites", shopKey, relativePath)).href);
}

test("Quayside's quotes follow its price list, worked out by hand", async () => {
  const { RepairQuote } = await shopModule("quayside", "public/js/repair-quote.js");
  const weakestGroup = RepairQuote.quote({ model: "coastline-500", soh_pct: 71, weakest_group_capacity_pct: 58 }, TODAY);
  assert.equal(weakestGroup.recommendation, "replace_weakest_group");
  assert.equal(weakestGroup.total_eur, 29 + 4 * 5.5 + 35);
  assert.equal(weakestGroup.expected_soh_after_pct, 81);
  assert.equal(weakestGroup.valid_until, "2026-12-15");

  const fullRecell = RepairQuote.quote({ model: "harbour-625", soh_pct: 60 }, TODAY);
  assert.equal(fullRecell.recommendation, "full_recell");
  assert.equal(fullRecell.total_eur, 29 + 40 * 6.9 + 95);

  const healthy = RepairQuote.quote({ model: "harbour-625", soh_pct: 88, weakest_group_capacity_pct: 85 }, TODAY);
  assert.equal(healthy.recommendation, "no_repair_needed");

  const damaged = RepairQuote.quote({ model: "coastline-500", soh_pct: 54, negative_event_types: ["Mechanical impact", "temperature alarm"] }, TODAY);
  assert.equal(damaged.recommendation, "safety_inspection_first");
  assert.equal(damaged.total_eur, 29);

  const options = RepairQuote.quote({ model: "coastline-500" }, TODAY);
  assert.equal(options.recommendation, "options_without_health_data");
  assert.equal(options.total_eur, null);

  const unknown = RepairQuote.quote({ model: "mystery-900" }, TODAY);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.field, "model");
});

test("Cellbarrow quotes the same battery with its own, cheaper prices", async () => {
  const { RepairQuote } = await shopModule("cellbarrow", "public/js/repair-quote.js");
  const weakestGroup = RepairQuote.quote({ model: "coastline-500", soh_pct: 71, weakest_group_capacity_pct: 58 }, TODAY);
  assert.equal(weakestGroup.total_eur, 15 + 4 * 5.5 + 22);
  assert.equal(weakestGroup.work_warranty_months, 3);
});

test("a shop signs tokens only for its own page and only with the right PIN", async () => {
  const { handleRequest, ShopService } = await shopModule("quayside", "server/handler.js");
  const serverConfig = JSON.parse(readFileSync(join(REPO_ROOT, "sites", "quayside", "server", "generated", "server-config.json"), "utf8"));
  const env = { SIGNING_KEY_JWK: readFileSync(join(SECRETS, "quayside.private.jwk.json"), "utf8") };
  const signIn = (pin, origin) => handleRequest(new Request(`${serverConfig.origin}/api/staff/sign-in`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify({ pin: pin }),
  }), env);

  ShopService.failedAttempts.clear();
  const good = await (await signIn("4821", serverConfig.origin)).json();
  assert.equal(good.ok, true);
  assert.equal(good.audience, serverConfig.origins.tidewheel);
  const claims = JSON.parse(Buffer.from(good.token.split(".")[1], "base64url").toString("utf8"));
  assert.equal(claims.iss, serverConfig.origin);
  assert.deepEqual(claims.purposes, ["repair"]);
  assert.ok(claims.exp - claims.iat <= 900);

  assert.equal((await signIn("0000", serverConfig.origin)).status, 403);
  assert.equal((await signIn("4821", serverConfig.origins.cellbarrow)).status, 403);
});

test("one address's wrong PINs do not lock staff sign-in for another address", async () => {
  const { handleRequest, ShopService } = await shopModule("quayside", "server/handler.js");
  const serverConfig = JSON.parse(readFileSync(join(REPO_ROOT, "sites", "quayside", "server", "generated", "server-config.json"), "utf8"));
  const env = { SIGNING_KEY_JWK: readFileSync(join(SECRETS, "quayside.private.jwk.json"), "utf8") };
  const signIn = (pin, address) => handleRequest(new Request(`${serverConfig.origin}/api/staff/sign-in`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: serverConfig.origin, "CF-Connecting-IP": address },
    body: JSON.stringify({ pin: pin }),
  }), env);

  ShopService.failedAttempts.clear();
  for (let attempt = 0; attempt < ShopService.PIN_ATTEMPTS; attempt += 1) {
    assert.equal((await signIn("0000", "203.0.113.7")).status, 403);
  }
  assert.equal((await signIn("4821", "203.0.113.7")).status, 429);
  assert.equal((await signIn("4821", "198.51.100.9")).status, 200);
});

test("the staff sign-in path answers other methods with 405 and an Allow header", async () => {
  const { handleRequest } = await shopModule("quayside", "server/handler.js");
  const serverConfig = JSON.parse(readFileSync(join(REPO_ROOT, "sites", "quayside", "server", "generated", "server-config.json"), "utf8"));
  const wrongMethod = await handleRequest(new Request(`${serverConfig.origin}/api/staff/sign-in`), {});
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("Allow"), "POST");
  assert.equal((await handleRequest(new Request(`${serverConfig.origin}/api/no-such-path`), {})).status, 404);
});

test("a token from Quayside's own sign-in opens the repair dossier at Tidewheel", async () => {
  const { handleRequest: shopRequest, ShopService } = await shopModule("quayside", "server/handler.js");
  const { handleRequest: tidewheelRequest } = await import(pathToFileURL(join(REPO_ROOT, "sites", "tidewheel", "server", "handler.js")).href);
  const shopConfig = JSON.parse(readFileSync(join(REPO_ROOT, "sites", "quayside", "server", "generated", "server-config.json"), "utf8"));
  const trustListText = readFileSync(join(REPO_ROOT, "sites", "registry", "public", "trust-list.json"), "utf8");
  globalThis.fetch = async () => new Response(trustListText, { status: 200, headers: { "Content-Type": "application/json" } });
  ShopService.failedAttempts.clear();
  const signedIn = await (await shopRequest(new Request(`${shopConfig.origin}/api/staff/sign-in`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: shopConfig.origin },
    body: JSON.stringify({ pin: "4821" }),
  }), { SIGNING_KEY_JWK: readFileSync(join(SECRETS, "quayside.private.jwk.json"), "utf8") })).json();
  const answer = await (await tidewheelRequest(new Request(`${shopConfig.origins.tidewheel}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: shopConfig.origin, Authorization: `Bearer ${signedIn.token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_repair_dossier", arguments: { passport_id: "TW-LMT-000123", purpose: "repair" } } }),
  }), { SIGNING_KEY_JWK: readFileSync(join(SECRETS, "tidewheel.private.jwk.json"), "utf8") })).json();
  const outcome = JSON.parse(answer.result.content[0].text);
  assert.equal(outcome.ok, true, outcome.reason);
  assert.equal(outcome.facts.released_to, shopConfig.origin);
});
