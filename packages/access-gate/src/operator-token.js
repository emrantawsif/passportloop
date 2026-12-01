import { PassportCrypto } from "./passport-crypto.js";
import { TrustList } from "./trust-list.js";

/**
 * Short-lived access tokens that an operator's own server signs for its signed-in staff.
 *
 * A token is a compact JWS (ES256): base64url(header).base64url(claims).signature.
 * The claims are iss (the operator's origin), aud (the passport service's origin), scope,
 * purposes, iat, exp and jti. The passport service checks the signature against the key
 * the registry lists for that origin, so a valid token proves which registered operator
 * signed it. It does not show that the registry still trusts that operator. A revoked
 * operator's token still verifies, and AccessGate.decide refuses it. Nothing checks jti,
 * so a token can be reused until it expires. In PassportLoop the page sends the token in
 * the Authorization header, and no model sees it.
 */
export class OperatorToken {
  /**
   * The longest lifetime a token may claim, in seconds.
   */
  static MAX_LIFETIME_SECONDS = 15 * 60;

  /**
   * How much clock difference is tolerated, in seconds.
   */
  static CLOCK_SKEW_SECONDS = 60;

  /**
   * Sign a token.
   *
   * :param claims: {iss, aud, scope, purposes, sub, iat, exp, jti}.
   * :param privateJwk: The operator's private key.
   * :param keyId: The key id the registry lists for this operator.
   * :return: A promise of the compact token.
   */
  static async issue(claims, privateJwk, keyId) {
    const headerPart = OperatorToken.encodePart({ alg: "ES256", typ: "JWT", kid: keyId });
    const claimsPart = OperatorToken.encodePart(claims);
    const signaturePart = await PassportCrypto.signEs256(`${headerPart}.${claimsPart}`, privateJwk);
    return `${headerPart}.${claimsPart}.${signaturePart}`;
  }

  /**
   * Verify a token against a verified trust list.
   *
   * :param token: The compact token.
   * :param verifiedList: A payload from TrustList.verify.
   * :param expectations: {audience, now, requestOrigin}. requestOrigin is the browser's
   *     Origin header when there is one; it must then match the token's issuer.
   * :return: A promise of {ok: true, operator, claims} or {ok: false, reason}.
   */
  static async verify(token, verifiedList, expectations) {
    const nowSeconds = Math.floor((expectations.now || new Date()).getTime() / 1000);
    if (typeof token !== "string" || token.split(".").length !== 3) {
      return { ok: false, reason: "No operator access token was sent, or it is malformed." };
    }
    const [headerPart, claimsPart, signaturePart] = token.split(".");
    let header;
    let claims;
    try {
      header = OperatorToken.decodePart(headerPart);
      claims = OperatorToken.decodePart(claimsPart);
    } catch {
      return { ok: false, reason: "The operator access token cannot be read." };
    }
    if (header.alg !== "ES256") {
      return { ok: false, reason: "The operator access token uses an unsupported algorithm." };
    }
    const operatorEntry = TrustList.operatorFor(verifiedList, claims.iss);
    if (!operatorEntry || !operatorEntry.public_jwk) {
      return { ok: false, reason: `The token's issuer ${String(claims.iss).slice(0, 200)} is not in the registry with a signing key.` };
    }
    if (operatorEntry.public_jwk.kid && header.kid !== operatorEntry.public_jwk.kid) {
      return { ok: false, reason: "The token was signed with a key the registry does not list for this operator." };
    }
    const signatureIsValid = await PassportCrypto.verifyEs256(`${headerPart}.${claimsPart}`, signaturePart, operatorEntry.public_jwk);
    if (!signatureIsValid) {
      return { ok: false, reason: "The operator access token's signature does not verify." };
    }
    if (claims.aud !== expectations.audience) {
      return { ok: false, reason: "The operator access token is meant for another service." };
    }
    if (!Number.isInteger(claims.iat) || !Number.isInteger(claims.exp) || claims.exp <= claims.iat || claims.exp - claims.iat > OperatorToken.MAX_LIFETIME_SECONDS) {
      return { ok: false, reason: "The operator access token claims an invalid lifetime." };
    }
    if (claims.iat > nowSeconds + OperatorToken.CLOCK_SKEW_SECONDS) {
      return { ok: false, reason: "The operator access token is not valid yet." };
    }
    if (nowSeconds > claims.exp + OperatorToken.CLOCK_SKEW_SECONDS) {
      return { ok: false, reason: "The operator access token has expired. Sign in again on the operator's site." };
    }
    if (expectations.requestOrigin && expectations.requestOrigin !== claims.iss) {
      return { ok: false, reason: `The token belongs to ${claims.iss}, but the request came from ${String(expectations.requestOrigin).slice(0, 200)}.` };
    }
    return { ok: true, operator: operatorEntry, claims: claims };
  }

  /**
   * Encode one JSON part of a token.
   *
   * :param value: Plain JSON data.
   * :return: The base64url text.
   */
  static encodePart(value) {
    return PassportCrypto.base64UrlFromBytes(PassportCrypto.utf8Bytes(JSON.stringify(value)));
  }

  /**
   * Decode one part of a token, which must be a JSON object.
   *
   * :param text: The base64url text.
   * :return: The parsed object.
   * :raises Error: When the part is not a base64url-encoded JSON object.
   */
  static decodePart(text) {
    const value = JSON.parse(new TextDecoder().decode(PassportCrypto.bytesFromBase64Url(text)));
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("A token part is not a JSON object.");
    }
    return value;
  }
}
