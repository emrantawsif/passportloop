// Serve every PassportLoop site locally, each on its own host name and port.
//
// Static files come from sites/<site>/public with the headers in the site's generated
// _headers file, plus Cache-Control: no-store. Cloudflare Pages also adds
// Access-Control-Allow-Origin: * to every static file, but this server adds it only
// where _headers does. A path with no file gets the site's 404.html with status 404, as
// on Pages.
// Requests to /api/* and /mcp go to the site's server/handler.js, the same code the
// Cloudflare Pages Functions run in production.
// Each request is logged with its Origin and whether it carried an Authorization header,
// but never that header's value, so you can check which sites receive a key or token.
//
// Usage: node tools/serve_all.mjs [local] [--only tidewheel,registry]
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/**
 * Runs one local HTTP server per site.
 */
class LocalSites {
  /**
   * The repository's root folder.
   */
  static REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

  /**
   * Content types by file extension.
   */
  static TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".hocon": "text/plain; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".webmanifest": "application/manifest+json",
  };

  /**
   * Start the servers.
   *
   * :param environmentName: The config to read, such as "local".
   * :param onlySites: Site keys to serve, or null for all.
   * :return: A promise that resolves once every server listens.
   */
  static async run(environmentName, onlySites) {
    const config = JSON.parse(readFileSync(join(LocalSites.REPO_ROOT, "config", `sites.${environmentName}.json`), "utf8"));
    const buildProblem = LocalSites.buildProblem(config, environmentName);
    if (buildProblem) {
      console.error(buildProblem);
      process.exitCode = 1;
      return;
    }
    for (const [siteKey, site] of Object.entries(config.sites)) {
      if (onlySites && !onlySites.includes(siteKey)) {
        continue;
      }
      const siteFolder = join(LocalSites.REPO_ROOT, site.folder);
      const handlerPath = join(siteFolder, "server", "handler.js");
      const handler = existsSync(handlerPath) ? await import(pathToFileURL(handlerPath).href) : null;
      const environment = LocalSites.serverEnvironment(siteKey);
      const server = http.createServer((request, response) => {
        LocalSites.handle(siteKey, siteFolder, handler, environment, request, response).catch((error) => {
          console.error(`[${siteKey}] ${error.stack || error}`);
          if (!response.headersSent) {
            response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          }
          response.end("Internal error");
        });
      });
      await new Promise((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(site.port, site.host, resolveListen);
      });
      console.log(`${site.name.padEnd(30)} ${site.origin}/${handler ? "  (with server API)" : ""}`);
    }
    console.log("Ctrl+C stops all servers.");
  }

  /**
   * Check that every site was built for the environment being served.
   *
   * :param config: The environment's site config.
   * :param environmentName: The environment being served.
   * :return: What to run first, or null when every site matches.
   */
  static buildProblem(config, environmentName) {
    for (const site of Object.values(config.sites)) {
      const builtConfigPath = join(LocalSites.REPO_ROOT, site.folder, "public", "site-config.json");
      if (!existsSync(builtConfigPath)) {
        return `${site.name} is not built yet. Run node tools/make_keys.mjs, then node tools/build_all.mjs ${environmentName}.`;
      }
      const builtFor = JSON.parse(readFileSync(builtConfigPath, "utf8")).environment;
      if (builtFor !== environmentName) {
        return `The sites were last built for "${builtFor}". Run node tools/build_all.mjs ${environmentName} first.`;
      }
    }
    return null;
  }

  /**
   * The values a site's server gets, as Cloudflare would give them through env.
   *
   * :param siteKey: The site's key.
   * :return: The environment object.
   */
  static serverEnvironment(siteKey) {
    const secretsFolder = process.env.PASSPORTLOOP_SECRETS || resolve(LocalSites.REPO_ROOT, "..", "_secrets");
    const keyPath = join(secretsFolder, `${siteKey}.private.jwk.json`);
    return {
      SIGNING_KEY_JWK: existsSync(keyPath) ? readFileSync(keyPath, "utf8") : "",
    };
  }

  /**
   * Answer one request: the site's API, or a static file.
   *
   * :param siteKey: The site's key, for the log.
   * :param siteFolder: The site's folder.
   * :param handler: The site's server module, or null.
   * :param environment: The server environment.
   * :param request: Node's request.
   * :param response: Node's response.
   * :return: A promise that resolves when the response is sent.
   */
  static async handle(siteKey, siteFolder, handler, environment, request, response) {
    const requestUrl = new URL(request.url, `http://${request.headers.host}`);
    const isApi = requestUrl.pathname.startsWith("/api/") || requestUrl.pathname === "/mcp";
    if (isApi && handler) {
      const fetchRequest = await LocalSites.toFetchRequest(request, requestUrl);
      const fetchResponse = await handler.handleRequest(fetchRequest, environment);
      await LocalSites.sendFetchResponse(fetchResponse, response);
      LocalSites.log(siteKey, request, requestUrl, fetchResponse.status);
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" });
      response.end();
      LocalSites.log(siteKey, request, requestUrl, 405);
      return;
    }
    const status = await LocalSites.sendStatic(siteFolder, requestUrl.pathname, request.method, response);
    LocalSites.log(siteKey, request, requestUrl, status);
  }

  /**
   * Turn Node's request into a Fetch API Request, as Cloudflare hands one to a function.
   *
   * :param request: Node's request.
   * :param requestUrl: The parsed URL.
   * :return: A promise of the Request.
   */
  static async toFetchRequest(request, requestUrl) {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    let body;
    if (request.method !== "GET" && request.method !== "HEAD") {
      const chunks = [];
      for await (const chunk of request) {
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    return new Request(requestUrl.href, { method: request.method, headers: headers, body: body });
  }

  /**
   * Send a Fetch API Response through Node's response.
   *
   * :param fetchResponse: The Response.
   * :param response: Node's response.
   * :return: A promise that resolves when it is sent.
   */
  static async sendFetchResponse(fetchResponse, response) {
    const headers = {};
    fetchResponse.headers.forEach((value, name) => {
      headers[name] = value;
    });
    response.writeHead(fetchResponse.status, headers);
    response.end(Buffer.from(await fetchResponse.arrayBuffer()));
  }

  /**
   * Send a static file from the site's public folder.
   *
   * :param siteFolder: The site's folder.
   * :param pathname: The request path.
   * :param method: "GET" or "HEAD".
   * :param response: Node's response.
   * :return: A promise of the status sent.
   */
  static async sendStatic(siteFolder, pathname, method, response) {
    const publicFolder = await realpath(join(siteFolder, "public"));
    let relativePath = decodeURIComponent(pathname);
    if (relativePath.endsWith("/")) {
      relativePath += "index.html";
    }
    let filePath = resolve(publicFolder, `.${relativePath}`);
    if (filePath !== publicFolder && !filePath.startsWith(publicFolder + sep)) {
      response.writeHead(403);
      response.end();
      return 403;
    }
    try {
      if ((await stat(filePath)).isDirectory()) {
        filePath = join(filePath, "index.html");
      }
      filePath = await realpath(filePath);
      if (!filePath.startsWith(publicFolder + sep)) {
        throw new Error("outside");
      }
    } catch {
      const notFoundPath = join(publicFolder, "404.html");
      const hasNotFoundPage = existsSync(notFoundPath);
      response.writeHead(404, { "Content-Type": hasNotFoundPage ? "text/html; charset=utf-8" : "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      response.end(method === "HEAD" ? undefined : hasNotFoundPage ? await readFile(notFoundPath) : "Not found");
      return 404;
    }
    const headers = {
      "Content-Type": LocalSites.TYPES[extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store",
    };
    for (const rule of LocalSites.headerRules(publicFolder)) {
      if (rule.pattern.test(relativePath)) {
        Object.assign(headers, rule.headers);
      }
    }
    const content = await readFile(filePath);
    response.writeHead(200, headers);
    response.end(method === "HEAD" ? undefined : content);
    return 200;
  }

  /**
   * Read a site's generated _headers file, so the local server sends the headers it sets.
   * A * in a path matches any characters.
   *
   * :param publicFolder: The site's public folder.
   * :return: A list of {pattern, headers}.
   */
  static headerRules(publicFolder) {
    const rules = [];
    for (const line of readFileSync(join(publicFolder, "_headers"), "utf8").split("\n")) {
      if (!line.trim()) {
        continue;
      }
      if (/^\S/.test(line)) {
        const pattern = line.trim().replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
        rules.push({ pattern: new RegExp(`^${pattern}$`), headers: {} });
      } else {
        const separator = line.indexOf(":");
        rules.at(-1).headers[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
      }
    }
    return rules;
  }

  /**
   * Log one request without any header values except Origin.
   *
   * :param siteKey: The site's key.
   * :param request: Node's request.
   * :param requestUrl: The parsed URL.
   * :param status: The status sent.
   */
  static log(siteKey, request, requestUrl, status) {
    const origin = request.headers.origin || "-";
    const authorization = request.headers.authorization ? "auth:yes" : "auth:no";
    console.log(`[${siteKey}] ${request.method} ${requestUrl.pathname} ${status} origin:${origin} ${authorization}`);
  }
}

// Only the local environment has host names and ports to listen on.
const { values: options, positionals } = parseArgs({ options: { only: { type: "string" } }, allowPositionals: true });
const siteKeys = Object.keys(JSON.parse(readFileSync(join(LocalSites.REPO_ROOT, "config", "sites.local.json"), "utf8")).sites);
const onlySites = options.only ? options.only.split(",") : null;
if (positionals.some((positional) => positional !== "local") || (onlySites || []).some((siteKey) => !siteKeys.includes(siteKey))) {
  console.error(`Usage: node tools/serve_all.mjs [local] [--only ${siteKeys.join(",")}]`);
  process.exit(2);
}
await LocalSites.run("local", onlySites);
