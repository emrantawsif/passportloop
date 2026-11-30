// Build every site's generated files for one environment.
//
// - Signs the registry's trust list with the registry key.
// - Splits the passport source data: the public tier goes into the maker's static site;
//   the restricted tiers and the owner-code hashes go only into its server folder.
// - Writes each site's site-config.json (who its peers are in this environment).
// - Renders each site's agent templates and builds its network with the official
//   agentify-website build script, when the site has them.
//
// Usage: node tools/build_all.mjs [local|prod]
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { CanonicalJson, PassportCrypto } from "../packages/access-gate/src/index.js";

/**
 * Builds the generated files of all PassportLoop sites.
 */
class SiteBuilder {
  /**
   * The repository's root folder.
   */
  static REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

  /**
   * The official build script of the agentify-website skill, kept unchanged next to this repository.
   */
  static KIT_BUILD_SCRIPT = resolve(SiteBuilder.REPO_ROOT, "..", "_starter_kit", "agentic-web", "skills", "agentify-website", "scripts", "build_network.mjs");

  /**
   * The registry's operators. Origins come from the environment's site config.
   */
  static OPERATORS = [
    {
      site: "quayside",
      roles: ["repairer"],
      status: "active",
      certificate: "MPR-REP-0042",
      since: "2026-10-01",
    },
    {
      site: "cellbarrow",
      roles: ["repairer"],
      status: "revoked",
      certificate: "MPR-REP-0031",
      since: "2026-03-12",
      revoked_at: "2026-11-20",
      reason: "its battery safety training certificate lapsed and was not renewed",
    },
  ];

  /**
   * Read a JSON file.
   *
   * :param relativePath: A path relative to the repository root.
   * :return: The parsed JSON.
   */
  static readJson(relativePath) {
    return JSON.parse(readFileSync(join(SiteBuilder.REPO_ROOT, relativePath), "utf8"));
  }

  /**
   * Write a JSON file, creating its folder.
   *
   * :param relativePath: A path relative to the repository root.
   * :param value: The data to write.
   */
  static writeJson(relativePath, value) {
    const absolutePath = join(SiteBuilder.REPO_ROOT, relativePath);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, JSON.stringify(value, null, 2) + "\n", "utf8");
  }

  /**
   * Read a private key from the secrets folder outside the repository.
   *
   * :param keyName: The key's name, such as "registry".
   * :return: The private JWK.
   */
  static privateKey(keyName) {
    const secretsFolder = process.env.PASSPORTLOOP_SECRETS || resolve(SiteBuilder.REPO_ROOT, "..", "_secrets");
    return JSON.parse(readFileSync(join(secretsFolder, `${keyName}.private.jwk.json`), "utf8"));
  }

  /**
   * Build everything for one environment.
   *
   * :param environmentName: "local" or "prod".
   * :return: A promise that resolves when all files are written.
   */
  static async run(environmentName) {
    const siteConfig = SiteBuilder.readJson(`config/sites.${environmentName}.json`);
    const publicKeys = SiteBuilder.readJson("config/keys.public.json");
    const now = new Date();
    await SiteBuilder.buildTrustList(siteConfig, publicKeys, now);
    await SiteBuilder.buildPassportData(siteConfig, now);
    await SiteBuilder.buildShops(siteConfig);
    SiteBuilder.writeSiteConfigs(siteConfig, publicKeys);
    SiteBuilder.copyVendorLibrary(siteConfig);
    SiteBuilder.buildNetworks(siteConfig);
    SiteBuilder.writeHeaders(siteConfig);
    console.log(`built ${environmentName} at ${now.toISOString()}`);
  }

  /**
   * Sign the registry's trust list and publish the registry's public key next to it.
   *
   * :param siteConfig: The environment's site config.
   * :param publicKeys: The public keys from config/keys.public.json.
   * :param now: The build time.
   * :return: A promise that resolves when the files are written.
   */
  static async buildTrustList(siteConfig, publicKeys, now) {
    const validityDays = siteConfig.trust_list_validity_days || 30;
    const payload = {
      issuer: "Marrow Point Battery Registry (fictional demo registry)",
      purpose: "Operators with a legitimate interest in battery passport data under Regulation (EU) 2023/1542, Article 77(2). Stand-in for the persons the Commission's implementing act under Article 77(9) will specify.",
      version: Math.floor(now.getTime() / 1000),
      issued_at: now.toISOString(),
      valid_until: new Date(now.getTime() + validityDays * 86400000).toISOString(),
      operators: SiteBuilder.OPERATORS.map((operator) => {
        const site = siteConfig.sites[operator.site];
        const entry = {
          origin: site.origin,
          name: site.name,
          roles: operator.roles,
          status: operator.status,
          certificate: operator.certificate,
          since: operator.since,
          public_jwk: publicKeys[operator.site],
        };
        if (operator.status === "revoked") {
          entry.revoked_at = operator.revoked_at;
          entry.reason = operator.reason;
        }
        return entry;
      }),
    };
    const registryKey = SiteBuilder.privateKey("registry");
    const signedList = {
      payload: payload,
      signature: {
        alg: "ES256",
        kid: publicKeys.registry.kid,
        value: await PassportCrypto.signEs256(CanonicalJson.stringify(payload), registryKey),
      },
    };
    SiteBuilder.writeJson("sites/registry/public/trust-list.json", signedList);
    SiteBuilder.writeJson("sites/registry/public/.well-known/registry-key.json", publicKeys.registry);
    console.log(`trust list: ${payload.operators.length} operators, valid until ${payload.valid_until}`);
  }

  /**
   * Split the passport source into the public file and the server-only file.
   *
   * :param siteConfig: The environment's site config.
   * :param now: The build time.
   * :return: A promise that resolves when the files are written.
   */
  static async buildPassportData(siteConfig, now) {
    const source = SiteBuilder.readJson("data/passports.source.json");
    const publicModels = {};
    const restrictedModels = {};
    for (const [modelKey, model] of Object.entries(source.models)) {
      publicModels[modelKey] = { list_price_eur: model.list_price_eur, public: model.public };
      restrictedModels[modelKey] = { legitimate_interest_model: model.legitimate_interest_model, authority: model.authority };
    }
    const publicBatteries = [];
    const restrictedBatteries = {};
    for (const battery of source.batteries) {
      publicBatteries.push({
        passport_id: battery.passport_id,
        model: battery.model,
        serial: battery.serial,
        date_of_manufacture: battery.date_of_manufacture,
      });
      const ownerCodeSalt = (await PassportCrypto.sha256Hex(`salt|${battery.passport_id}|${battery.serial}`)).slice(0, 16);
      restrictedBatteries[battery.passport_id] = {
        model: battery.model,
        individual: battery.individual,
        owner_code_salt: ownerCodeSalt,
        owner_code_sha256: await PassportCrypto.sha256Hex(`${ownerCodeSalt}:${SiteBuilder.normaliseOwnerCode(battery.owner_code)}`),
      };
    }
    SiteBuilder.writeJson("sites/tidewheel/public/data/passports-public.json", {
      as_of: source.as_of,
      manufacturer: source.manufacturer,
      models: publicModels,
      batteries: publicBatteries,
    });
    SiteBuilder.writeJson("sites/tidewheel/server/generated/restricted.json", {
      _note: "Server-only data: never copy this file into public/. In this open demo the source is in the repository so anyone can run it.",
      as_of: source.as_of,
      built_at: now.toISOString(),
      models: restrictedModels,
      batteries: restrictedBatteries,
    });
    console.log(`passports: ${publicBatteries.length} batteries, ${Object.keys(publicModels).length} models`);
  }

  /**
   * Render the shared repair-shop template into each shop's site folder.
   *
   * Each shop folder is generated in full: the source is sites/_repairshop and
   * config/shops.json. {{shop.*}} placeholders are filled here; {{origin.*}} ones later,
   * in buildNetworks.
   *
   * :param siteConfig: The environment's site config.
   * :return: A promise that resolves when the shop folders are written.
   */
  static async buildShops(siteConfig) {
    const shops = SiteBuilder.readJson("config/shops.json");
    const templateFolder = join(SiteBuilder.REPO_ROOT, "sites", "_repairshop");
    for (const [shopKey, shop] of Object.entries(shops)) {
      if (shopKey.startsWith("_") || !siteConfig.sites[shopKey]) {
        continue;
      }
      const shopFolder = join(SiteBuilder.REPO_ROOT, siteConfig.sites[shopKey].folder);
      rmSync(shopFolder, { recursive: true, force: true });
      cpSync(templateFolder, shopFolder, { recursive: true });
      SiteBuilder.renderShopPlaceholders(shopFolder, shop);
      const networkTemplate = join(shopFolder, "agent", "network.hocon.template");
      writeFileSync(join(shopFolder, "agent", `${shop.network}.hocon.template`), readFileSync(networkTemplate, "utf8"), "utf8");
      rmSync(networkTemplate);
      const publicShop = {
        key: shopKey,
        name: shop.name,
        short_name: shop.short_name,
        network: shop.network,
        tagline: shop.tagline,
        address: shop.address,
        hours: shop.hours,
        colors: shop.colors,
        pricing: shop.pricing,
        cell_prices_eur: shops.cell_prices_eur,
        model_cells: shops.model_cells,
        // Demo only: the fictional staff PIN, also in the README, for the one-click demo sign-in.
        demo_pin: shop.staff_pin,
      };
      writeFileSync(join(shopFolder, "public", "shop-config.js"), `// Generated by tools/build_all.mjs from config/shops.json. Do not edit.\nexport const SHOP = ${JSON.stringify(publicShop, null, 2)};\n`, "utf8");
      const pinSalt = (await PassportCrypto.sha256Hex(`pin-salt|${shopKey}|${shop.network}`)).slice(0, 16);
      SiteBuilder.writeJson(`${siteConfig.sites[shopKey].folder}/server/generated/shop-server.json`, {
        staff_pin_salt: pinSalt,
        staff_pin_sha256: await PassportCrypto.sha256Hex(`${pinSalt}:${shop.staff_pin}`),
      });
      console.log(`shop: ${shop.name} -> ${siteConfig.sites[shopKey].folder}`);
    }
  }

  /**
   * Replace {{shop.*}} placeholders in a shop folder's text files.
   *
   * :param folder: The shop folder.
   * :param shop: The shop's settings.
   */
  static renderShopPlaceholders(folder, shop) {
    for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile() || !/\.(html|css|json|template)$/.test(entry.name)) {
        continue;
      }
      const filePath = join(entry.parentPath || entry.path, entry.name);
      const text = readFileSync(filePath, "utf8");
      const rendered = text.replace(/\{\{shop\.([a-z_.]+)\}\}/g, (match, pathText) => {
        const value = pathText.split(".").reduce((current, key) => (current == null ? undefined : current[key]), shop);
        if (value === undefined || typeof value === "object") {
          throw new Error(`Unknown or non-text shop placeholder ${match} in ${filePath}`);
        }
        return String(value);
      });
      if (rendered !== text) {
        writeFileSync(filePath, rendered, "utf8");
      }
    }
  }

  /**
   * Normalise an owner code the way people type it: upper case, no spaces.
   *
   * :param ownerCode: The code as typed.
   * :return: The normalised code.
   */
  static normaliseOwnerCode(ownerCode) {
    return String(ownerCode).toUpperCase().replace(/\s+/g, "");
  }

  /**
   * Write each site's public site-config.json and, for sites with a server, its server config.
   *
   * :param siteConfig: The environment's site config.
   * :param publicKeys: The public keys from config/keys.public.json.
   */
  static writeSiteConfigs(siteConfig, publicKeys) {
    const origins = {};
    for (const [siteKey, site] of Object.entries(siteConfig.sites)) {
      origins[siteKey] = site.origin;
    }
    const shared = {
      environment: siteConfig.environment,
      origins: origins,
      registry_trust_list_url: `${origins.registry}/trust-list.json`,
      registry_public_jwk: publicKeys.registry,
      tidewheel_mcp_url: `${origins.tidewheel}/mcp`,
    };
    for (const [siteKey, site] of Object.entries(siteConfig.sites)) {
      const publicConfig = { ...shared, self: siteKey, name: site.name, origin: site.origin };
      SiteBuilder.writeJson(`${site.folder}/public/site-config.json`, publicConfig);
      writeFileSync(
        join(SiteBuilder.REPO_ROOT, site.folder, "public", "site-config.js"),
        `// Generated by tools/build_all.mjs for the "${siteConfig.environment}" environment. Do not edit.\nexport const SITE_CONFIG = ${JSON.stringify(publicConfig, null, 2)};\n`,
        "utf8",
      );
      if (existsSync(join(SiteBuilder.REPO_ROOT, site.folder, "server"))) {
        SiteBuilder.writeJson(`${site.folder}/server/generated/server-config.json`, {
          ...shared,
          self: siteKey,
          origin: site.origin,
          signing_key_id: publicKeys[siteKey]?.kid || null,
        });
      }
    }
  }

  /**
   * Copy the access-gate library into every site, so pages, bridges and servers import
   * the same code from inside their own site folder.
   *
   * :param siteConfig: The environment's site config.
   */
  static copyVendorLibrary(siteConfig) {
    const librarySource = join(SiteBuilder.REPO_ROOT, "packages", "access-gate", "src");
    for (const site of Object.values(siteConfig.sites)) {
      const vendorFolder = join(SiteBuilder.REPO_ROOT, site.folder, "public", "vendor", "access-gate");
      mkdirSync(vendorFolder, { recursive: true });
      for (const fileName of readdirSync(librarySource).filter((name) => name.endsWith(".js"))) {
        writeFileSync(join(vendorFolder, fileName), readFileSync(join(librarySource, fileName)));
      }
    }
  }

  /**
   * Render each site's agent templates and build its network with the official script.
   *
   * A site's agent/ folder may hold <network>.hocon.template and agent-manifest.template.json.
   * Placeholders such as {{origin.tidewheel}} are replaced with this environment's origins.
   *
   * :param siteConfig: The environment's site config.
   */
  static buildNetworks(siteConfig) {
    const kitRuntime = resolve(dirname(SiteBuilder.KIT_BUILD_SCRIPT), "..", "runtime");
    for (const site of Object.values(siteConfig.sites)) {
      const agentFolder = join(SiteBuilder.REPO_ROOT, site.folder, "agent");
      if (!existsSync(agentFolder)) {
        continue;
      }
      const publicFolder = join(SiteBuilder.REPO_ROOT, site.folder, "public");
      // A fresh, unchanged copy of the skill's runtime, as the skill asks.
      rmSync(join(publicFolder, "runtime"), { recursive: true, force: true });
      cpSync(kitRuntime, join(publicFolder, "runtime"), { recursive: true });
      for (const templateName of readdirSync(agentFolder).filter((fileName) => fileName.endsWith(".template") || fileName.endsWith(".template.json"))) {
        const outputName = templateName.replace(".template.json", ".json").replace(".template", "");
        const rendered = SiteBuilder.renderTemplate(readFileSync(join(agentFolder, templateName), "utf8"), siteConfig);
        writeFileSync(join(publicFolder, outputName), rendered, "utf8");
      }
      const hoconPath = join(publicFolder, `${site.network}.hocon`);
      if (!existsSync(hoconPath)) {
        continue;
      }
      const output = execFileSync(process.execPath, [SiteBuilder.KIT_BUILD_SCRIPT, hoconPath, "--manifest", join(publicFolder, "agent-manifest.json")], { encoding: "utf8" });
      console.log(`network ${site.network}:\n${output.trim().split("\n").slice(-4).join("\n")}`);
    }
  }

  /**
   * Write each site's Cloudflare Pages _headers file, with the headers the agentify-website
   * skill asks a host to send: CORS only on the public agent files, the coded-tool worker's
   * CSP, and no framing block (other sites load bridge/action-bridge.html in a frame).
   *
   * :param siteConfig: The environment's site config.
   */
  static writeHeaders(siteConfig) {
    const corsOpen = "  Access-Control-Allow-Origin: *";
    for (const site of Object.values(siteConfig.sites)) {
      const publicFolder = join(SiteBuilder.REPO_ROOT, site.folder, "public");
      const publicFiles = [
        "/agent-manifest.json",
        `/${site.network}.network.json`,
        "/links.json",
        "/agent-mcp.json",
        "/.well-known/*",
        "/site-config.json",
        "/trust-list.json",
        "/data/passports-public.json",
      ];
      const lines = [];
      for (const path of publicFiles) {
        lines.push(path, corsOpen, "");
      }
      lines.push(
        "/runtime/sandbox-worker.js",
        "  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'",
        "",
        "/*",
        "  X-Content-Type-Options: nosniff",
        "  Referrer-Policy: strict-origin-when-cross-origin",
        "",
      );
      writeFileSync(join(publicFolder, "_headers"), lines.join("\n"), "utf8");
    }
  }

  /**
   * Replace {{origin.<site>}} and {{name.<site>}} placeholders.
   *
   * :param text: The template text.
   * :param siteConfig: The environment's site config.
   * :return: The rendered text.
   * :raises Error: When a placeholder names an unknown site.
   */
  static renderTemplate(text, siteConfig) {
    return text.replace(/\{\{(origin|name)\.([a-z]+)\}\}/g, (match, kind, siteKey) => {
      const site = siteConfig.sites[siteKey];
      if (!site) {
        throw new Error(`Unknown site "${siteKey}" in ${match}`);
      }
      return kind === "origin" ? site.origin : site.name;
    });
  }
}

await SiteBuilder.run(process.argv[2] || "local");
