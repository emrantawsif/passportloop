/**
 * Digests and ES256 signatures with Web Crypto, the same in browsers and in Node 22+.
 *
 * Signatures use ECDSA on curve P-256 with SHA-256, in the raw r||s form that Web Crypto
 * produces, encoded as base64url.
 */
export class PassportCrypto {
  /**
   * The algorithm parameters for importing P-256 keys.
   */
  static KEY_ALGORITHM = { name: "ECDSA", namedCurve: "P-256" };

  /**
   * The algorithm parameters for signing and verifying.
   */
  static SIGN_ALGORITHM = { name: "ECDSA", hash: "SHA-256" };

  /**
   * Return the Web Crypto subtle interface.
   *
   * :return: The SubtleCrypto object.
   * :raises Error: When Web Crypto is not available, such as on a plain http page that is not localhost.
   */
  static subtle() {
    const subtleCrypto = globalThis.crypto?.subtle;
    if (!subtleCrypto) {
      throw new Error("Web Crypto is not available here. It needs HTTPS or localhost.");
    }
    return subtleCrypto;
  }

  /**
   * Encode text as UTF-8 bytes.
   *
   * :param text: The text.
   * :return: The bytes.
   */
  static utf8Bytes(text) {
    return new TextEncoder().encode(text);
  }

  /**
   * Compute the SHA-256 digest of a text, as lower-case hex.
   *
   * :param text: The text to digest.
   * :return: A promise of the 64-character hex digest.
   */
  static async sha256Hex(text) {
    const digestBuffer = await PassportCrypto.subtle().digest("SHA-256", PassportCrypto.utf8Bytes(text));
    return Array.from(new Uint8Array(digestBuffer), (byteValue) => byteValue.toString(16).padStart(2, "0")).join("");
  }

  /**
   * Encode bytes as base64url without padding.
   *
   * :param bytes: A Uint8Array or ArrayBuffer.
   * :return: The base64url text.
   */
  static base64UrlFromBytes(bytes) {
    const byteArray = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binaryText = "";
    for (const byteValue of byteArray) {
      binaryText += String.fromCharCode(byteValue);
    }
    return btoa(binaryText).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }

  /**
   * Decode base64url text into bytes.
   *
   * :param text: The base64url text, with or without padding.
   * :return: The bytes.
   * :raises Error: When the text is not base64url.
   */
  static bytesFromBase64Url(text) {
    if (typeof text !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(text)) {
      throw new Error("Not base64url text.");
    }
    const base64Text = text.replaceAll("-", "+").replaceAll("_", "/");
    const paddedText = base64Text + "=".repeat((4 - (base64Text.length % 4)) % 4);
    const binaryText = atob(paddedText);
    return Uint8Array.from(binaryText, (character) => character.charCodeAt(0));
  }

  /**
   * Create a new ES256 key pair, for the demo's offline signing tools.
   *
   * :return: A promise of {publicJwk, privateJwk}.
   */
  static async generateEs256KeyPair() {
    const keyPair = await PassportCrypto.subtle().generateKey(PassportCrypto.KEY_ALGORITHM, true, ["sign", "verify"]);
    const publicJwk = await PassportCrypto.subtle().exportKey("jwk", keyPair.publicKey);
    const privateJwk = await PassportCrypto.subtle().exportKey("jwk", keyPair.privateKey);
    return { publicJwk: publicJwk, privateJwk: privateJwk };
  }

  /**
   * Sign a text with an ES256 private key.
   *
   * :param text: The exact text to sign.
   * :param privateJwk: The private key as a JWK.
   * :return: A promise of the base64url signature.
   */
  static async signEs256(text, privateJwk) {
    const signingKey = await PassportCrypto.subtle().importKey("jwk", privateJwk, PassportCrypto.KEY_ALGORITHM, false, ["sign"]);
    const signatureBuffer = await PassportCrypto.subtle().sign(PassportCrypto.SIGN_ALGORITHM, signingKey, PassportCrypto.utf8Bytes(text));
    return PassportCrypto.base64UrlFromBytes(signatureBuffer);
  }

  /**
   * Check an ES256 signature over a text.
   *
   * :param text: The exact text that was signed.
   * :param signatureText: The base64url signature.
   * :param publicJwk: The signer's public key as a JWK.
   * :return: A promise of true when the signature verifies, false otherwise.
   */
  static async verifyEs256(text, signatureText, publicJwk) {
    let signatureBytes;
    try {
      signatureBytes = PassportCrypto.bytesFromBase64Url(signatureText);
    } catch {
      return false;
    }
    const verifyingKey = await PassportCrypto.subtle().importKey("jwk", PassportCrypto.publicPart(publicJwk), PassportCrypto.KEY_ALGORITHM, false, ["verify"]);
    return PassportCrypto.subtle().verify(PassportCrypto.SIGN_ALGORITHM, verifyingKey, signatureBytes, PassportCrypto.utf8Bytes(text));
  }

  /**
   * Keep only the public members of an EC JWK, so a verifying key never carries "d".
   *
   * :param jwk: An EC JWK.
   * :return: The public JWK.
   */
  static publicPart(jwk) {
    return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
  }
}
