// Check a deployed PassportLoop environment from outside: the registry's signature, and
// what Tidewheel's passport service releases or refuses. It signs operator tokens with the
// demo keys from the secrets folder, as each shop's server would. It never uses an owner code.
//
// Usage: node tools/live_check.mjs [prod]
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OperatorToken, TrustList } from "../packages/access-gate/src/index.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SECRETS = process.env.PASSPORTLOOP_SECRETS || resolve(REPO_ROOT, "..", "_secrets");
const environmentName = process.argv[2] || "prod";
const config = JSON.parse(readFileSync(join(REPO_ROOT, "config", `sites.${environmentName}.json`), "utf8"));
const publicKeys = JSON.parse(readFileSync(join(REPO_ROOT, "config", "keys.public.json"), "utf8"));
const origins = Object.fromEntries(Object.entries(config.sites).map(([key, site]) => [key, site.origin]));
let failures = 0;

/**
 * Print one check's result and count failures.
 *
 * :param label: What was checked.
 * :param passed: Whether it passed.
 * :param detail: A short detail.
 */
function report(label, passed, detail) {
  console.log(`${passed ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
  if (!passed) {
    failures += 1;
  }
}

/**
 * Call the dossier tool on Tidewheel's MCP server.
 *
 * :param headers: Extra headers.
 * :return: A promise of the parsed outcome.
 */
async function callDossier(headers) {
  const response = await fetch(`${origins.tidewheel}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_repair_dossier", arguments: { passport_id: "TW-LMT-000123", purpose: "repair" } } }),
  });
  const answer = await response.json();
  return JSON.parse(answer.result.content[0].text);
}

/**
 * Sign a token with a shop's demo key, as that shop's server does.
 *
 * :param shopKey: "quayside" or "cellbarrow".
 * :return: A promise of the token.
 */
async function shopToken(shopKey) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const privateJwk = JSON.parse(readFileSync(join(SECRETS, `${shopKey}.private.jwk.json`), "utf8"));
  return OperatorToken.issue({ iss: origins[shopKey], aud: origins.tidewheel, sub: "live-check", scope: "legitimate_interest_model", purposes: ["repair"], iat: nowSeconds, exp: nowSeconds + 300, jti: crypto.randomUUID() }, privateJwk, publicKeys[shopKey].kid);
}

const signedList = await (await fetch(`${origins.registry}/trust-list.json`)).json();
const verified = await TrustList.verify(signedList, publicKeys.registry, new Date());
report("registry trust list signature and dates", verified.ok, verified.ok ? `valid until ${verified.list.valid_until}` : verified.reason);

const pages = await Promise.all(Object.entries(origins).map(async ([key, origin]) => [key, (await fetch(`${origin}/`)).status]));
report("every site's home page answers 200", pages.every(([, status]) => status === 200), pages.map(([key, status]) => `${key} ${status}`).join(", "));

const manifest = await fetch(`${origins.tidewheel}/agent-manifest.json`, { headers: { Origin: origins.repaircafe } });
report("public agent files send CORS *", manifest.headers.get("access-control-allow-origin") === "*", manifest.headers.get("access-control-allow-origin"));

const noToken = await callDossier({ Origin: origins.repaircafe });
report("dossier without a token is refused", noToken.ok === false && /No operator access token/.test(noToken.reason), noToken.reason.slice(0, 80));

const quaysideOutcome = await callDossier({ Origin: origins.quayside, Authorization: `Bearer ${await shopToken("quayside")}` });
report("registered Quayside gets the signed dossier", quaysideOutcome.ok === true && quaysideOutcome.facts.released_to === origins.quayside && Boolean(quaysideOutcome.signature?.value), quaysideOutcome.ok ? `receipt ${quaysideOutcome.facts.receipt_id}` : quaysideOutcome.reason);

const cellbarrowOutcome = await callDossier({ Origin: origins.cellbarrow, Authorization: `Bearer ${await shopToken("cellbarrow")}` });
report("revoked Cellbarrow is refused with the registry's reason", cellbarrowOutcome.ok === false && /revoked/.test(cellbarrowOutcome.reason), cellbarrowOutcome.reason?.slice(0, 90));

const borrowed = await callDossier({ Origin: origins.cellbarrow, Authorization: `Bearer ${await shopToken("quayside")}` });
report("a token used from another site is refused", borrowed.ok === false && /request came from/.test(borrowed.reason), borrowed.reason?.slice(0, 80));

const crossSite = await fetch(`${origins.tidewheel}/api/health`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origins.repaircafe }, body: JSON.stringify({ passport_id: "TW-LMT-000123", owner_code: "x", recipient_origin: origins.repaircafe, purpose: "residual_value_assessment" }) });
report("owner endpoint refuses calls from other sites", crossSite.status === 403, `HTTP ${crossSite.status}`);

const wrongCode = await fetch(`${origins.tidewheel}/api/health`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origins.tidewheel }, body: JSON.stringify({ passport_id: "TW-LMT-000456", owner_code: "TW-0000-0000", recipient_origin: origins.repaircafe, purpose: "residual_value_assessment" }) });
report("a wrong owner code is refused", wrongCode.status === 403, `HTTP ${wrongCode.status}`);

console.log(failures ? `${failures} check(s) failed` : "all live checks passed");
process.exitCode = failures ? 1 : 0;
