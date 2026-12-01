import { test } from "node:test";
import assert from "node:assert/strict";
import { CanonicalJson, OperatorToken, PassportCrypto, TrustList } from "../src/index.js";

const MAKER_ORIGIN = "https://tidewheel.example";
const REPAIRER_ORIGIN = "https://quayside-volt.example";
const REVOKED_ORIGIN = "https://cellbarrow-fixit.example";
const NOW = new Date("2026-12-01T10:00:00.000Z");
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);

/**
 * Make keys for the registry and two repairers, and a verified trust list naming them.
 *
 * :return: A promise of {repairerKeys, revokedKeys, verifiedList}.
 */
async function setup() {
  const registryKeys = await PassportCrypto.generateEs256KeyPair();
  const repairerKeys = await PassportCrypto.generateEs256KeyPair();
  const revokedKeys = await PassportCrypto.generateEs256KeyPair();
  const payload = {
    issuer: "Marrow Point Battery Registry (demo)",
    version: 1,
    issued_at: "2026-11-28T00:00:00.000Z",
    valid_until: "2026-12-28T00:00:00.000Z",
    operators: [
      { origin: REPAIRER_ORIGIN, name: "Quayside Volt Repair", roles: ["repairer"], status: "active", public_jwk: { ...PassportCrypto.publicPart(repairerKeys.publicJwk), kid: "quayside-1" } },
      { origin: REVOKED_ORIGIN, name: "Cellbarrow Fix-It", roles: ["repairer"], status: "revoked", revoked_at: "2026-11-20", reason: "safety certification lapsed", public_jwk: { ...PassportCrypto.publicPart(revokedKeys.publicJwk), kid: "cellbarrow-1" } },
    ],
  };
  const signedList = { payload: payload, signature: { alg: "ES256", value: await PassportCrypto.signEs256(CanonicalJson.stringify(payload), registryKeys.privateJwk) } };
  const verified = await TrustList.verify(signedList, registryKeys.publicJwk, NOW);
  return { repairerKeys: repairerKeys, revokedKeys: revokedKeys, verifiedList: verified.list };
}

/**
 * Claims for a token issued at NOW.
 *
 * :param issuer: The operator's origin.
 * :param overrides: Claims to replace.
 * :return: The claims.
 */
function claimsFor(issuer, overrides = {}) {
  return {
    iss: issuer,
    aud: MAKER_ORIGIN,
    sub: "staff-7",
    scope: "legitimate_interest_model",
    purposes: ["repair"],
    iat: NOW_SECONDS,
    exp: NOW_SECONDS + 900,
    jti: "token-1",
    ...overrides,
  };
}

test("a token from a registered operator verifies", async () => {
  const { repairerKeys, verifiedList } = await setup();
  const token = await OperatorToken.issue(claimsFor(REPAIRER_ORIGIN), repairerKeys.privateJwk, "quayside-1");
  const result = await OperatorToken.verify(token, verifiedList, { audience: MAKER_ORIGIN, now: NOW, requestOrigin: REPAIRER_ORIGIN });
  assert.equal(result.ok, true);
  assert.equal(result.operator.name, "Quayside Volt Repair");
  assert.deepEqual(result.claims.purposes, ["repair"]);
});

test("a token signed with another key, for another service, from another page or too old is refused", async () => {
  const { repairerKeys, revokedKeys, verifiedList } = await setup();
  const forgedToken = await OperatorToken.issue(claimsFor(REPAIRER_ORIGIN), revokedKeys.privateJwk, "quayside-1");
  assert.match((await OperatorToken.verify(forgedToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /does not verify/);

  const wrongKeyIdToken = await OperatorToken.issue(claimsFor(REPAIRER_ORIGIN), repairerKeys.privateJwk, "quayside-0");
  assert.match((await OperatorToken.verify(wrongKeyIdToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /key the registry does not list/);

  const otherAudienceToken = await OperatorToken.issue(claimsFor(REPAIRER_ORIGIN, { aud: "https://other.example" }), repairerKeys.privateJwk, "quayside-1");
  assert.match((await OperatorToken.verify(otherAudienceToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /another service/);

  const goodToken = await OperatorToken.issue(claimsFor(REPAIRER_ORIGIN), repairerKeys.privateJwk, "quayside-1");
  assert.match((await OperatorToken.verify(goodToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW, requestOrigin: "https://attacker.example" })).reason, /request came from/);
  assert.match((await OperatorToken.verify(goodToken, verifiedList, { audience: MAKER_ORIGIN, now: new Date(NOW.getTime() + 20 * 60000) })).reason, /expired/);

  const longToken = await OperatorToken.issue(claimsFor(REPAIRER_ORIGIN, { exp: NOW_SECONDS + 86400 }), repairerKeys.privateJwk, "quayside-1");
  assert.match((await OperatorToken.verify(longToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /invalid lifetime/);
  const backwardsToken = await OperatorToken.issue(claimsFor(REPAIRER_ORIGIN, { exp: NOW_SECONDS - 30 }), repairerKeys.privateJwk, "quayside-1");
  assert.match((await OperatorToken.verify(backwardsToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /invalid lifetime/);

  assert.match((await OperatorToken.verify("not-a-token", verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /malformed/);
  assert.match((await OperatorToken.verify(undefined, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /No operator access token/);
});

test("a token from an unknown origin is refused, and a revoked operator's token still verifies but carries its status", async () => {
  const { repairerKeys, revokedKeys, verifiedList } = await setup();
  const unknownToken = await OperatorToken.issue(claimsFor("https://unknown.example"), repairerKeys.privateJwk, "quayside-1");
  assert.match((await OperatorToken.verify(unknownToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /not in the registry/);

  const revokedToken = await OperatorToken.issue(claimsFor(REVOKED_ORIGIN), revokedKeys.privateJwk, "cellbarrow-1");
  const revokedResult = await OperatorToken.verify(revokedToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW });
  assert.equal(revokedResult.ok, true, "the signature is genuine; the access decision refuses it");
  assert.equal(revokedResult.operator.status, "revoked");
});

test("a token with alg none, with parts that are not JSON objects, or issued in the future is refused", async () => {
  const { repairerKeys, verifiedList } = await setup();
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsignedToken = `${encode({ alg: "none", kid: "quayside-1" })}.${encode(claimsFor(REPAIRER_ORIGIN))}.`;
  assert.match((await OperatorToken.verify(unsignedToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /unsupported algorithm/);
  const nullPartsToken = `${encode(null)}.${encode(null)}.AA`;
  assert.match((await OperatorToken.verify(nullPartsToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /cannot be read/);
  const earlyToken = await OperatorToken.issue(claimsFor(REPAIRER_ORIGIN, { iat: NOW_SECONDS + 300, exp: NOW_SECONDS + 900 }), repairerKeys.privateJwk, "quayside-1");
  assert.match((await OperatorToken.verify(earlyToken, verifiedList, { audience: MAKER_ORIGIN, now: NOW })).reason, /not valid yet/);
});
