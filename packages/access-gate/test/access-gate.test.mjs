import { test } from "node:test";
import assert from "node:assert/strict";
import { AccessGate, AccessLog, CanonicalJson, PassportCrypto, TrustList } from "../src/index.js";

const REPAIRER_ORIGIN = "https://quayside-volt.example";
const REVOKED_ORIGIN = "https://cellbarrow-fixit.example";
const RECYCLER_ORIGIN = "https://driftwood-exchange.example";
const OWNER_SITE_ORIGIN = "https://marrow-repair-cafe.example";
const UNKNOWN_ORIGIN = "https://somewhere-else.example";
const NOW = new Date("2026-12-01T10:00:00.000Z");

/**
 * Make a registry key pair and a signed trust list valid around NOW.
 *
 * :param overrides: Payload fields to replace, such as valid_until.
 * :return: A promise of {keys, signedList}.
 */
async function signedTrustList(overrides = {}) {
  const keys = await PassportCrypto.generateEs256KeyPair();
  const payload = {
    issuer: "Marrow Point Battery Registry (demo)",
    version: 3,
    issued_at: "2026-11-28T00:00:00.000Z",
    valid_until: "2026-12-28T00:00:00.000Z",
    operators: [
      { origin: REPAIRER_ORIGIN, name: "Quayside Volt Repair", roles: ["repairer"], status: "active", certificate: "MPR-REP-0042" },
      { origin: REVOKED_ORIGIN, name: "Cellbarrow Fix-It", roles: ["repairer"], status: "revoked", revoked_at: "2026-11-20", reason: "safety certification lapsed" },
      { origin: RECYCLER_ORIGIN, name: "Driftwood Exchange", roles: ["recycler", "second_life_operator"], status: "active", certificate: "MPR-REC-0007" },
    ],
    ...overrides,
  };
  const signatureValue = await PassportCrypto.signEs256(CanonicalJson.stringify(payload), keys.privateJwk);
  return { keys: keys, signedList: { payload: payload, signature: { alg: "ES256", kid: "registry-demo-1", value: signatureValue } } };
}

/**
 * A small passport with one value per tier.
 *
 * :return: The passport record.
 */
function samplePassport() {
  return {
    passport_id: "TW-LMT-000123",
    as_of: "2026-11-28",
    tiers: {
      public: { rated_capacity_ah: 14, chemistry: "NMC 811" },
      legitimate_interest_model: { dismantling: { tools: ["T20 Torx", "plastic spudger"], cell_count: 40 } },
      authority: { test_reports: [{ id: "TR-2024-118", result: "pass" }] },
      individual: { state_of_health: { soh_pct: 71 }, status: "original" },
    },
  };
}

test("canonical JSON sorts keys at every level and keeps array order", () => {
  const text = CanonicalJson.stringify({ b: 1, a: { d: [3, 1], c: null } });
  assert.equal(text, '{"a":{"c":null,"d":[3,1]},"b":1}');
});

test("an ES256 signature verifies, and fails after a one-character change", async () => {
  const keys = await PassportCrypto.generateEs256KeyPair();
  const signatureValue = await PassportCrypto.signEs256("battery passport", keys.privateJwk);
  assert.equal(await PassportCrypto.verifyEs256("battery passport", signatureValue, keys.publicJwk), true);
  assert.equal(await PassportCrypto.verifyEs256("battery passporT", signatureValue, keys.publicJwk), false);
  assert.equal(await PassportCrypto.verifyEs256("battery passport", "not*base64", keys.publicJwk), false);
});

test("a valid trust list verifies; altered, expired and future lists are refused", async () => {
  const { keys, signedList } = await signedTrustList();
  assert.equal((await TrustList.verify(signedList, keys.publicJwk, NOW)).ok, true);

  const alteredList = structuredClone(signedList);
  alteredList.payload.operators[1].status = "active";
  const alteredResult = await TrustList.verify(alteredList, keys.publicJwk, NOW);
  assert.equal(alteredResult.ok, false);
  assert.match(alteredResult.reason, /does not verify/);

  const expiredResult = await TrustList.verify(signedList, keys.publicJwk, new Date("2027-01-05T00:00:00.000Z"));
  assert.equal(expiredResult.ok, false);
  assert.match(expiredResult.reason, /expired/);

  const futureResult = await TrustList.verify(signedList, keys.publicJwk, new Date("2026-11-01T00:00:00.000Z"));
  assert.equal(futureResult.ok, false);
  assert.match(futureResult.reason, /future/);

  const otherKeys = await PassportCrypto.generateEs256KeyPair();
  assert.equal((await TrustList.verify(signedList, otherKeys.publicJwk, NOW)).ok, false);
  assert.equal((await TrustList.verify(null, keys.publicJwk, NOW)).ok, false);
});

test("anyone may read the public tier, without a registry", () => {
  const decision = AccessGate.decide({ tier: "public", callerOrigin: UNKNOWN_ORIGIN }, { verifiedList: null, ownerConsent: null }, NOW);
  assert.equal(decision.allowed, true);
});

test("the battery-model tier opens only for an active operator whose role fits the purpose", async () => {
  const { keys, signedList } = await signedTrustList();
  const verifiedList = (await TrustList.verify(signedList, keys.publicJwk, NOW)).list;
  const evidence = { verifiedList: verifiedList, ownerConsent: null };
  const modelRequest = (callerOrigin, purpose) => ({ tier: "legitimate_interest_model", callerOrigin: callerOrigin, purpose: purpose, passportId: "TW-LMT-000123" });

  assert.equal(AccessGate.decide(modelRequest(REPAIRER_ORIGIN, "repair"), evidence, NOW).allowed, true);

  const revokedDecision = AccessGate.decide(modelRequest(REVOKED_ORIGIN, "repair"), evidence, NOW);
  assert.equal(revokedDecision.allowed, false);
  assert.match(revokedDecision.reason, /registry credential was revoked on 20 Nov 2026 because safety certification lapsed/);

  const unknownDecision = AccessGate.decide(modelRequest(UNKNOWN_ORIGIN, "repair"), evidence, NOW);
  assert.equal(unknownDecision.allowed, false);
  assert.match(unknownDecision.reason, /not in the registry/);

  const wrongRoleDecision = AccessGate.decide(modelRequest(REPAIRER_ORIGIN, "recycling"), evidence, NOW);
  assert.equal(wrongRoleDecision.allowed, false);
  assert.match(wrongRoleDecision.reason, /not as recycler/);

  const unknownPurposeDecision = AccessGate.decide(modelRequest(REPAIRER_ORIGIN, "curiosity"), evidence, NOW);
  assert.equal(unknownPurposeDecision.allowed, false);
  assert.match(unknownPurposeDecision.reason, /not one the regulation names/);

  assert.equal(AccessGate.decide(modelRequest(RECYCLER_ORIGIN, "recycling"), evidence, NOW).allowed, true);
  assert.equal(AccessGate.decide(modelRequest(RECYCLER_ORIGIN, "second_life"), evidence, NOW).allowed, true);

  const noListDecision = AccessGate.decide(modelRequest(REPAIRER_ORIGIN, "repair"), { verifiedList: null, ownerConsent: null }, NOW);
  assert.equal(noListDecision.allowed, false);
  assert.match(noListDecision.reason, /No verified registry trust list/);
});

test("the authority tier needs an authority role", async () => {
  const { keys, signedList } = await signedTrustList();
  const verifiedList = (await TrustList.verify(signedList, keys.publicJwk, NOW)).list;
  const decision = AccessGate.decide({ tier: "authority", callerOrigin: REPAIRER_ORIGIN, purpose: "repair" }, { verifiedList: verifiedList, ownerConsent: null }, NOW);
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /not as a notified body or market surveillance authority/);
});

test("the individual tier needs the owner's fresh consent for this battery, site and purpose", () => {
  const request = { tier: "individual", callerOrigin: OWNER_SITE_ORIGIN, purpose: "residual_value_assessment", passportId: "TW-LMT-000123" };
  const consent = {
    passport_id: "TW-LMT-000123",
    recipient_origin: OWNER_SITE_ORIGIN,
    purpose: "residual_value_assessment",
    confirmed_at: "2026-12-01T09:58:00.000Z",
    method: "owner_code",
  };
  assert.equal(AccessGate.decide(request, { verifiedList: null, ownerConsent: consent }, NOW).allowed, true);
  assert.match(AccessGate.decide(request, { verifiedList: null, ownerConsent: null }, NOW).reason, /owner's own consent/);
  assert.match(AccessGate.decide(request, { verifiedList: null, ownerConsent: { ...consent, recipient_origin: UNKNOWN_ORIGIN } }, NOW).reason, /different recipient/);
  assert.match(AccessGate.decide(request, { verifiedList: null, ownerConsent: { ...consent, passport_id: "TW-LMT-000456" } }, NOW).reason, /different battery/);
  assert.match(AccessGate.decide(request, { verifiedList: null, ownerConsent: { ...consent, purpose: "energy_market" } }, NOW).reason, /different purpose/);
  assert.match(AccessGate.decide(request, { verifiedList: null, ownerConsent: { ...consent, confirmed_at: "2026-12-01T09:00:00.000Z" } }, NOW).reason, /no longer fresh/);
  assert.match(AccessGate.decide({ ...request, purpose: "marketing" }, { verifiedList: null, ownerConsent: consent }, NOW).reason, /Article 14\(2\)/);
});

test("a release carries data facts whose digest catches a one-byte change", async () => {
  const { keys, signedList } = await signedTrustList();
  const verifiedList = (await TrustList.verify(signedList, keys.publicJwk, NOW)).list;
  const released = await AccessGate.release(
    samplePassport(),
    { tier: "legitimate_interest_model", callerOrigin: REPAIRER_ORIGIN, purpose: "repair", passportId: "TW-LMT-000123" },
    { verifiedList: verifiedList, ownerConsent: null },
    { source: "Tidewheel Bikes passport service (demo)", now: NOW },
  );
  assert.equal(released.ok, true);
  assert.equal(released.facts.released_to, REPAIRER_ORIGIN);
  assert.equal(released.facts.purpose, "repair");
  assert.match(released.facts.legal_basis, /Annex XIII point 2/);
  assert.match(released.facts.receipt_id, /^rcpt-[0-9a-f]{16}$/);
  assert.equal(released.facts.valid_until, "2026-12-31T10:00:00.000Z");
  assert.equal(await AccessGate.fieldsMatchFacts(released.fields, released.facts), true);
  const tamperedFields = structuredClone(released.fields);
  tamperedFields.dismantling.cell_count = 41;
  assert.equal(await AccessGate.fieldsMatchFacts(tamperedFields, released.facts), false);
  assert.equal(released.fields.individual, undefined, "only the requested tier is released");
});

test("a refused release says why and releases nothing", async () => {
  const { keys, signedList } = await signedTrustList();
  const verifiedList = (await TrustList.verify(signedList, keys.publicJwk, NOW)).list;
  const refused = await AccessGate.release(
    samplePassport(),
    { tier: "legitimate_interest_model", callerOrigin: REVOKED_ORIGIN, purpose: "repair", passportId: "TW-LMT-000123" },
    { verifiedList: verifiedList, ownerConsent: null },
    { now: NOW },
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.fields, undefined);
  assert.match(refused.reason, /revoked/);
  assert.match(refused.legal_basis, /Annex XIII point 2/);
});

test("the access log chain detects a changed or removed record", async () => {
  const records = [];
  records.push(await AccessLog.nextRecord(records, { receipt_id: "rcpt-1", released_to: REPAIRER_ORIGIN }));
  records.push(await AccessLog.nextRecord(records, { refused: true, caller: REVOKED_ORIGIN }));
  records.push(await AccessLog.nextRecord(records, { receipt_id: "rcpt-3", released_to: OWNER_SITE_ORIGIN }));
  assert.deepEqual(await AccessLog.verifyChain(records), { ok: true });

  const changedRecords = structuredClone(records);
  changedRecords[1].entry.refused = false;
  assert.equal((await AccessLog.verifyChain(changedRecords)).ok, false);

  const shortenedRecords = [records[0], records[2]];
  assert.equal((await AccessLog.verifyChain(shortenedRecords)).index, 1);
});

test("Object.prototype names and arrays are never purposes or tiers", async () => {
  const { keys, signedList } = await signedTrustList();
  const verifiedList = (await TrustList.verify(signedList, keys.publicJwk, NOW)).list;
  for (const purpose of ["constructor", "toString", "__proto__", ["repair"], ["residual_value_assessment"]]) {
    const modelDecision = AccessGate.decide({ tier: "legitimate_interest_model", callerOrigin: REPAIRER_ORIGIN, purpose: purpose }, { verifiedList: verifiedList, ownerConsent: null }, NOW);
    assert.match(modelDecision.reason, /not one the regulation names/);
    const consent = { passport_id: "TW-LMT-000123", recipient_origin: OWNER_SITE_ORIGIN, purpose: purpose, confirmed_at: "2026-12-01T09:58:00.000Z", method: "owner_code" };
    const individualDecision = AccessGate.decide({ tier: "individual", callerOrigin: OWNER_SITE_ORIGIN, purpose: purpose, passportId: "TW-LMT-000123" }, { verifiedList: null, ownerConsent: consent }, NOW);
    assert.match(individualDecision.reason, /not one Article 14\(2\) names/);
  }
  const arrayTierDecision = AccessGate.decide({ tier: ["individual"], callerOrigin: REPAIRER_ORIGIN, purpose: "repair", passportId: "TW-LMT-000123" }, { verifiedList: verifiedList, ownerConsent: null }, NOW);
  assert.match(arrayTierDecision.reason, /Unknown passport tier/);
});

test("an expired or suspended operator credential and a consent dated in the future are refused", async () => {
  const { keys, signedList } = await signedTrustList({
    operators: [
      { origin: REPAIRER_ORIGIN, name: "Quayside Volt Repair", roles: ["repairer"], status: "active", valid_until: "2026-11-30T00:00:00.000Z" },
      { origin: RECYCLER_ORIGIN, name: "Driftwood Exchange", roles: ["recycler"], status: "suspended" },
    ],
  });
  const evidence = { verifiedList: (await TrustList.verify(signedList, keys.publicJwk, NOW)).list, ownerConsent: null };
  assert.match(AccessGate.decide({ tier: "legitimate_interest_model", callerOrigin: REPAIRER_ORIGIN, purpose: "repair" }, evidence, NOW).reason, /expired on 2026-11-30/);
  assert.match(AccessGate.decide({ tier: "legitimate_interest_model", callerOrigin: RECYCLER_ORIGIN, purpose: "recycling" }, evidence, NOW).reason, /"suspended", not active/);
  const futureConsent = { passport_id: "TW-LMT-000123", recipient_origin: OWNER_SITE_ORIGIN, purpose: "energy_market", confirmed_at: "2026-12-01T10:05:00.000Z", method: "owner_code" };
  const futureDecision = AccessGate.decide({ tier: "individual", callerOrigin: OWNER_SITE_ORIGIN, purpose: "energy_market", passportId: "TW-LMT-000123" }, { verifiedList: null, ownerConsent: futureConsent }, NOW);
  assert.equal(futureDecision.allowed, false);
});

test("canonical JSON keeps a __proto__ member and sorts integer-like keys as text", () => {
  assert.equal(CanonicalJson.stringify(JSON.parse('{"__proto__":{"x":1},"a":2}')), '{"__proto__":{"x":1},"a":2}');
  assert.equal(CanonicalJson.stringify({ b: 1, 10: 2, 2: 3 }), '{"10":2,"2":3,"b":1}');
});

test("overlapping appends keep the chain intact, and its newest part verifies from its start hash", async () => {
  const records = [];
  await Promise.all([1, 2, 3, 4].map((number) => AccessLog.append(records, { number: number })));
  assert.deepEqual(records.map((record) => record.entry.number), [1, 2, 3, 4]);
  assert.deepEqual(await AccessLog.verifyChain(records), { ok: true });
  assert.deepEqual(await AccessLog.verifyChain(records.slice(2), records[1].hash), { ok: true });
});

test("an authority may read the battery-model and authority tiers", async () => {
  const { keys, signedList } = await signedTrustList({
    operators: [{ origin: UNKNOWN_ORIGIN, name: "Marrow Point Market Surveillance", roles: ["market_surveillance"], status: "active" }],
  });
  const evidence = { verifiedList: (await TrustList.verify(signedList, keys.publicJwk, NOW)).list, ownerConsent: null };
  assert.equal(AccessGate.decide({ tier: "authority", callerOrigin: UNKNOWN_ORIGIN }, evidence, NOW).allowed, true);
  assert.equal(AccessGate.decide({ tier: "legitimate_interest_model", callerOrigin: UNKNOWN_ORIGIN }, evidence, NOW).allowed, true);
  const modelRelease = await AccessGate.release(samplePassport(), { tier: "legitimate_interest_model", callerOrigin: UNKNOWN_ORIGIN, purpose: "curiosity", passportId: "TW-LMT-000123" }, evidence, { now: NOW });
  assert.equal(modelRelease.facts.purpose, "market_surveillance");
  assert.equal(modelRelease.facts.legal_basis, "Regulation (EU) 2023/1542, Annex XIII point 2; Article 77(2), second subparagraph, point (b)");
  const authorityRelease = await AccessGate.release(samplePassport(), { tier: "authority", callerOrigin: UNKNOWN_ORIGIN, passportId: "TW-LMT-000123" }, evidence, { now: NOW });
  assert.equal(authorityRelease.facts.purpose, "market_surveillance");
  assert.equal(authorityRelease.facts.legal_basis, "Regulation (EU) 2023/1542, Annex XIII point 3; Article 77(2), second subparagraph, point (b)");
});

test("a revocation date is written as day, short month and year, and an unreadable one is kept as given", () => {
  assert.equal(AccessGate.readableDate("2026-11-20"), "20 Nov 2026");
  assert.equal(AccessGate.readableDate("2026-01-05T09:00:00Z"), "5 Jan 2026");
  assert.equal(AccessGate.readableDate("2026-13-01"), "2026-13-01");
  assert.equal(AccessGate.readableDate("last week"), "last week");
});
