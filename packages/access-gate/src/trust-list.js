import { CanonicalJson } from "./canonical-json.js";
import { PassportCrypto } from "./passport-crypto.js";

/**
 * A registry's signed list of operators with a legitimate interest.
 *
 * The signed form is {payload, signature: {alg: "ES256", kid, value}}. The signature
 * covers the canonical JSON of the payload. The payload has issuer, version, issued_at,
 * valid_until and operators. Each operator has its origin, name, roles and status
 * ("active" or "revoked"), with revoked_at and reason when it is revoked.
 */
export class TrustList {
  /**
   * Verify a signed trust list: its signature, its dates and its shape.
   *
   * It fails closed. A list that is unsigned, badly signed, from the future or past its
   * valid_until is refused, so a stale revocation can never be ignored.
   *
   * :param signedList: The signed list as parsed JSON.
   * :param registryPublicJwk: The registry's public key, pinned by the verifier.
   * :param now: The current time, as a Date.
   * :return: A promise of {ok: true, list} or {ok: false, reason}.
   */
  static async verify(signedList, registryPublicJwk, now = new Date()) {
    if (!signedList || typeof signedList !== "object" || !signedList.payload || !signedList.signature) {
      return { ok: false, reason: "The registry's trust list is missing or malformed." };
    }
    if (signedList.signature.alg !== "ES256" || typeof signedList.signature.value !== "string") {
      return { ok: false, reason: "The registry's trust list uses an unsupported signature." };
    }
    const signatureIsValid = await PassportCrypto.verifyEs256(
      CanonicalJson.stringify(signedList.payload),
      signedList.signature.value,
      registryPublicJwk,
    );
    if (!signatureIsValid) {
      return { ok: false, reason: "The registry's trust list signature does not verify. It may have been altered." };
    }
    const payload = signedList.payload;
    const issuedAtMs = Date.parse(payload.issued_at);
    const validUntilMs = Date.parse(payload.valid_until);
    if (!Number.isFinite(issuedAtMs) || !Number.isFinite(validUntilMs) || !Array.isArray(payload.operators)) {
      return { ok: false, reason: "The registry's trust list has no valid dates or operators." };
    }
    if (issuedAtMs > now.getTime()) {
      return { ok: false, reason: `The registry's trust list claims to be issued in the future (${payload.issued_at}).` };
    }
    if (now.getTime() > validUntilMs) {
      return { ok: false, reason: `The registry's trust list expired on ${payload.valid_until}. A stale list is never used.` };
    }
    return { ok: true, list: payload };
  }

  /**
   * Find the entry for an exact origin.
   *
   * :param verifiedList: A payload returned by verify.
   * :param origin: The exact origin, such as "https://quayside-volt.example".
   * :return: The operator entry, or null.
   */
  static operatorFor(verifiedList, origin) {
    return verifiedList.operators.find((operatorEntry) => operatorEntry.origin === origin) || null;
  }
}
