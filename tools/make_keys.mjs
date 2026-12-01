// Create the demo's ES256 key pairs, once.
//
// Private keys go to a folder outside this repository (default: ../_secrets, or the
// PASSPORTLOOP_SECRETS environment variable) and are never published. Public keys go to
// config/keys.public.json, which is safe to publish.
//
// Usage: node tools/make_keys.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PassportCrypto } from "../packages/access-gate/src/index.js";

/**
 * Creates and stores the key pairs the demo sites sign with.
 */
class DemoKeys {
  /**
   * The repository's root folder.
   */
  static REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

  /**
   * Who signs what: the registry signs its trust list, the maker signs released data,
   * and each repair shop's server signs its staff's access tokens.
   */
  static KEY_NAMES = ["registry", "tidewheel", "quayside", "cellbarrow"];

  /**
   * The folder for private keys, outside the repository.
   *
   * :return: The absolute folder path.
   */
  static secretsFolder() {
    return process.env.PASSPORTLOOP_SECRETS || resolve(DemoKeys.REPO_ROOT, "..", "_secrets");
  }

  /**
   * Create every missing key pair and update the public key file.
   *
   * :return: A promise that resolves when the files are written.
   */
  static async run() {
    const secretsFolder = DemoKeys.secretsFolder();
    mkdirSync(secretsFolder, { recursive: true });
    const publicKeyPath = join(DemoKeys.REPO_ROOT, "config", "keys.public.json");
    const publicKeys = existsSync(publicKeyPath) ? JSON.parse(readFileSync(publicKeyPath, "utf8")) : {};
    for (const keyName of DemoKeys.KEY_NAMES) {
      const privatePath = join(secretsFolder, `${keyName}.private.jwk.json`);
      if (existsSync(privatePath)) {
        // Never replace a private key, because the live sites may already sign with it.
        // Read its public half back instead, which also repairs a lost or stale
        // config/keys.public.json.
        const privateJwk = JSON.parse(readFileSync(privatePath, "utf8"));
        publicKeys[keyName] = { ...PassportCrypto.publicPart(privateJwk), kid: privateJwk.kid, alg: "ES256", use: "sig" };
        console.log(`kept    ${keyName} (${privateJwk.kid})`);
        continue;
      }
      const keyPair = await PassportCrypto.generateEs256KeyPair();
      const keyId = `${keyName}-${new Date().toISOString().slice(0, 10)}`;
      writeFileSync(privatePath, JSON.stringify({ ...keyPair.privateJwk, kid: keyId }, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
      publicKeys[keyName] = { ...PassportCrypto.publicPart(keyPair.publicJwk), kid: keyId, alg: "ES256", use: "sig" };
      console.log(`created ${keyName} (${keyId})`);
    }
    writeFileSync(publicKeyPath, JSON.stringify(publicKeys, null, 2) + "\n", "utf8");
    console.log(`public keys: ${publicKeyPath}`);
    console.log(`private keys: ${secretsFolder} (never commit these)`);
  }
}

await DemoKeys.run();
