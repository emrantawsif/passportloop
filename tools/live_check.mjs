// Check a running PassportLoop environment from outside: each site's build and 404 page,
// the registry's signed trust list, Tidewheel's published signing key, the shops' staff
// sign-in, and what Tidewheel's passport service releases or refuses. It signs in as
// workshop staff with the demo PINs from config/shops.json and unlocks one battery with
// its demo owner code from data/passports.source.json. Tidewheel counts wrong owner codes
// per battery and IP address, and after five it refuses that battery's codes from that
// address for 10 minutes. A right code clears the count, so the wrong-code check is
// followed by the right code. Each run adds a few records to Tidewheel's access log.
//
// Usage: node tools/live_check.mjs [prod|local]
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CanonicalJson, PassportCrypto, TrustList } from "../packages/access-gate/src/index.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIN_TRUST_LIST_DAYS = 14;
const environmentName = process.argv[2] || "prod";
const config = JSON.parse(readFileSync(join(REPO_ROOT, "config", `sites.${environmentName}.json`), "utf8"));
const publicKeys = JSON.parse(readFileSync(join(REPO_ROOT, "config", "keys.public.json"), "utf8"));
const shops = JSON.parse(readFileSync(join(REPO_ROOT, "config", "shops.json"), "utf8"));
const passportSource = JSON.parse(readFileSync(join(REPO_ROOT, "data", "passports.source.json"), "utf8"));
const demoBattery = passportSource.batteries.find((battery) => battery.passport_id === "TW-LMT-000456");
const origins = Object.fromEntries(Object.entries(config.sites).map(([key, site]) => [key, site.origin]));
// Where the requests go. Node cannot resolve *.localhost names on every system, so a
// local check calls those sites at their listen address. Origin headers and expected
// values keep the origins.
const fetchOrigins = Object.fromEntries(Object.entries(config.sites).map(([key, site]) => {
  const url = new URL(site.origin);
  if (url.hostname.endsWith(".localhost")) {
    url.hostname = site.host.includes(":") ? `[${site.host}]` : site.host;
  }
  return [key, url.origin];
}));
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
 * Run one check. A network error or an unexpected reply fails the check, and the
 * remaining checks still run.
 *
 * :param label: What is checked.
 * :param run: An async function that returns [passed, detail].
 * :return: A promise that resolves when the result is printed.
 */
async function check(label, run) {
  try {
    const [passed, detail] = await run();
    report(label, passed, detail);
  } catch (error) {
    report(label, false, error.cause?.code || error.cause?.message || error.message);
  }
}

/**
 * Call the dossier tool on Tidewheel's MCP server.
 *
 * :param headers: Extra headers.
 * :return: A promise of the tool's outcome, or {ok: false, reason} when the reply is not an MCP result.
 */
async function callDossier(headers) {
  const response = await fetch(`${fetchOrigins.tidewheel}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_repair_dossier", arguments: { passport_id: "TW-LMT-000123", purpose: "repair" } } }),
  });
  const answer = await response.json().catch(() => null);
  const text = answer?.result?.content?.[0]?.text;
  if (!text) {
    return { ok: false, reason: `HTTP ${response.status} without an MCP result: ${answer?.reason || answer?.error?.message || "no JSON body"}` };
  }
  return JSON.parse(text);
}

/**
 * Sign in as a shop's workshop staff with the demo PIN, as the shop's page does.
 *
 * :param shopKey: "quayside" or "cellbarrow".
 * :return: A promise of the token the shop's server signed.
 * :raises Error: When the sign-in fails.
 */
async function staffToken(shopKey) {
  const response = await fetch(`${fetchOrigins[shopKey]}/api/staff/sign-in`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origins[shopKey] },
    body: JSON.stringify({ pin: shops[shopKey].staff_pin }),
  });
  const body = await response.json().catch(() => null);
  if (!body?.token) {
    throw new Error(`${shopKey} staff sign-in failed with HTTP ${response.status}: ${body?.reason || "no token"}`);
  }
  return body.token;
}

/**
 * Send an owner code to Tidewheel's owner endpoint, as Tidewheel's own window does.
 *
 * :param ownerCode: The code to send.
 * :param origin: The Origin header to send.
 * :return: A promise of {status, body}.
 */
async function unlockHealth(ownerCode, origin) {
  const response = await fetch(`${fetchOrigins.tidewheel}/api/health`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ passport_id: demoBattery.passport_id, owner_code: ownerCode, recipient_origin: origins.repaircafe, purpose: "residual_value_assessment" }),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

/**
 * Check a release's signature against Tidewheel's key in config/keys.public.json. A pass
 * shows that the deployed signing key is the current one.
 *
 * :param release: A released block with fields, facts and signature.
 * :return: A promise of true when the signature verifies.
 */
async function signedByTidewheel(release) {
  if (!release?.signature?.value) {
    return false;
  }
  return PassportCrypto.verifyEs256(CanonicalJson.stringify({ fields: release.fields, facts: release.facts }), release.signature.value, publicKeys.tidewheel);
}

await check(`every site serves the same ${environmentName} build`, async () => {
  const problems = [];
  const buildTimes = new Set();
  for (const [key, origin] of Object.entries(origins)) {
    const response = await fetch(`${fetchOrigins[key]}/site-config.json`);
    const builtConfig = response.ok ? await response.json().catch(() => ({})) : {};
    if (builtConfig.environment !== environmentName || builtConfig.origin !== origin) {
      problems.push(`${key} (${builtConfig.environment || `HTTP ${response.status}`})`);
    } else if (!builtConfig.built_at) {
      problems.push(`${key} (an older build without built_at)`);
    } else {
      buildTimes.add(builtConfig.built_at);
    }
  }
  if (buildTimes.size > 1) {
    problems.push(`the sites come from different builds (${[...buildTimes].join(", ")})`);
  }
  // When the last local build was for this environment, every site must serve it.
  const localConfigPath = join(REPO_ROOT, config.sites.registry.folder, "public", "site-config.json");
  const localConfig = existsSync(localConfigPath) ? JSON.parse(readFileSync(localConfigPath, "utf8")) : null;
  if (localConfig?.environment === environmentName && localConfig.built_at && [...buildTimes].some((buildTime) => buildTime !== localConfig.built_at)) {
    problems.push(`the local ${environmentName} build from ${localConfig.built_at} is not deployed on every site`);
  }
  return [problems.length === 0, problems.join("; ") || `built ${[...buildTimes][0]}`];
});

// Without a 404.html, Cloudflare Pages answers a path with no file with the home page and
// status 200, so the second request shows that the build's 404 page is deployed.
await check("every site's home page answers 200, and a path with no page 404", async () => {
  const pages = await Promise.all(Object.entries(fetchOrigins).map(async ([key, fetchOrigin]) => {
    const homeStatus = (await fetch(`${fetchOrigin}/`)).status;
    const missingStatus = (await fetch(`${fetchOrigin}/no-such-page`)).status;
    return { key: key, homeStatus: homeStatus, missingStatus: missingStatus };
  }));
  return [
    pages.every((page) => page.homeStatus === 200 && page.missingStatus === 404),
    pages.map((page) => `${page.key} ${page.homeStatus}/${page.missingStatus}`).join(", "),
  ];
});

await check(`registry trust list verifies and stays valid for ${MIN_TRUST_LIST_DAYS} more days`, async () => {
  const signedList = await (await fetch(`${fetchOrigins.registry}/trust-list.json`)).json();
  const verified = await TrustList.verify(signedList, publicKeys.registry, new Date());
  if (!verified.ok) {
    return [false, verified.reason];
  }
  const daysLeft = Math.floor((Date.parse(verified.list.valid_until) - Date.now()) / (24 * 60 * 60 * 1000));
  return [daysLeft >= MIN_TRUST_LIST_DAYS, `valid until ${verified.list.valid_until}, ${daysLeft} days left`];
});

// On Cloudflare Pages, a site without a 404.html answers a missing file with its
// index.html, status 200 and CORS *, so the check reads each body as well as the header.
await check("partner manifests and network files are JSON and send CORS *", async () => {
  const problems = [];
  for (const key of ["tidewheel", "quayside", "cellbarrow"]) {
    const network = config.sites[key].network;
    for (const path of ["agent-manifest.json", `${network}.network.json`]) {
      const response = await fetch(`${fetchOrigins[key]}/${path}`, { headers: { Origin: origins.repaircafe } });
      const body = response.ok ? await response.json().catch(() => null) : null;
      const reasons = [];
      if (!response.ok) {
        reasons.push(`HTTP ${response.status}`);
      } else if (!body) {
        reasons.push(`not JSON (${response.headers.get("content-type")})`);
      } else if (path === "agent-manifest.json" && !(Array.isArray(body.networks) && body.networks.some((entry) => entry.name === network))) {
        reasons.push(`no network named ${network}`);
      }
      if (response.headers.get("access-control-allow-origin") !== "*") {
        reasons.push("no CORS *");
      }
      if (reasons.length) {
        problems.push(`${key}/${path} (${reasons.join(", ")})`);
      }
    }
  }
  return [problems.length === 0, problems.join(", ")];
});

await check("Tidewheel publishes its current signing key as JSON with CORS *", async () => {
  const response = await fetch(`${fetchOrigins.tidewheel}/.well-known/passport-signing-key.json`, { headers: { Origin: origins.repaircafe } });
  const publishedKey = response.ok ? await response.json().catch(() => null) : null;
  const problems = [];
  if (!response.ok) {
    problems.push(`HTTP ${response.status}`);
  } else if (!publishedKey) {
    problems.push(`not JSON (${response.headers.get("content-type")})`);
  } else if (CanonicalJson.stringify(publishedKey) !== CanonicalJson.stringify(publicKeys.tidewheel)) {
    problems.push(`not the key in config/keys.public.json (kid ${publishedKey.kid})`);
  }
  if (response.headers.get("access-control-allow-origin") !== "*") {
    problems.push("no CORS *");
  }
  return [problems.length === 0, problems.join(", ") || `kid ${publishedKey.kid}`];
});

await check("dossier without a token is refused", async () => {
  const outcome = await callDossier({ Origin: origins.repaircafe });
  return [outcome.ok === false && /No operator access token/.test(outcome.reason), outcome.ok ? "the dossier was released" : String(outcome.reason).slice(0, 80)];
});

await check("Quayside's signed-in staff get a dossier signed with Tidewheel's current key", async () => {
  const outcome = await callDossier({ Origin: origins.quayside, Authorization: `Bearer ${await staffToken("quayside")}` });
  const passed = outcome.ok === true && outcome.facts?.released_to === origins.quayside && (await signedByTidewheel(outcome));
  return [passed, outcome.ok ? `receipt ${outcome.facts?.receipt_id}` : outcome.reason];
});

await check("revoked Cellbarrow is refused with the registry's reason", async () => {
  const outcome = await callDossier({ Origin: origins.cellbarrow, Authorization: `Bearer ${await staffToken("cellbarrow")}` });
  return [outcome.ok === false && /revoked/.test(outcome.reason), outcome.ok ? "the dossier was released" : String(outcome.reason).slice(0, 90)];
});

await check("a token used from another site is refused", async () => {
  const outcome = await callDossier({ Origin: origins.cellbarrow, Authorization: `Bearer ${await staffToken("quayside")}` });
  return [outcome.ok === false && /request came from/.test(outcome.reason), outcome.ok ? "the dossier was released" : String(outcome.reason).slice(0, 80)];
});

await check("owner endpoint refuses other sites, even with the right code", async () => {
  const { status } = await unlockHealth(demoBattery.owner_code, origins.repaircafe);
  return [status === 403, `HTTP ${status}`];
});

await check("a wrong owner code is refused", async () => {
  const { status } = await unlockHealth("TW-0000-0000", origins.tidewheel);
  return [status === 403, `HTTP ${status}`];
});

await check("the right owner code unlocks a health report signed with Tidewheel's current key", async () => {
  const { status, body } = await unlockHealth(demoBattery.owner_code, origins.tidewheel);
  const passed = status === 200 && body?.facts?.released_to === origins.repaircafe && (await signedByTidewheel(body));
  return [passed, body?.ok ? `receipt ${body.facts.receipt_id}` : `HTTP ${status} ${body?.reason || ""}`.trim()];
});

console.log(failures ? `${failures} check(s) failed` : "all live checks passed");
process.exitCode = failures ? 1 : 0;
