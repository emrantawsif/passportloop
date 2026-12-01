# PassportLoop: architecture

PassportLoop has five sites, each on its own origin, in the fictional town of Marrow Point. The agents run in the visitor's browser with the visitor's own AI provider key. Code in `packages/access-gate`, Tidewheel's bridge and Tidewheel's server decides who may read each part of a passport. No model takes part in that decision.

![Architecture diagram. The battery owner's browser runs the Marrow Point Repair Café page with the agentify-website runtime, the visitor's own AI provider key, a fixed-formula comparison and a registry check. After a consent card, the café asks Tidewheel Bikes for the public passport, and for health data once the owner types the owner code in Tidewheel's own window. It asks Quayside Volt Repair and Cellbarrow Fix-It for quotes and checks the Marrow Point Battery Registry's signed list in the browser. For signed-in workshop staff, Quayside sends Tidewheel's MCP server a repair dossier request with a 15-minute operator token in a private header, and Tidewheel checks the operator with the registry. Tidewheel refuses the same request from Cellbarrow, whose registry credential was revoked.](images/architecture.svg)

The legal background, the demo data and the spec checks are in the [README](../README.md). All brands, people, batteries and figures in the demo are fictional, and nothing here is legal advice.

## Sites

| Site | Role | Network | Agents |
|---|---|---|---|
| Tidewheel Bikes, the maker | Publishes the passports and enforces the tiers | `tidewheel_passport` | `passport_desk` (front), `annex_guide` (explains who may open each part, and the legal basis), `dossier_desk` (fetches repair dossiers from the MCP server) |
| Quayside Volt Repair | Registered repairer that quotes repairs and gets repair dossiers for signed-in staff | `quayside_repair` | `repair_desk` |
| Cellbarrow Fix-It | Repairer whose registry credential was revoked | `cellbarrow_repair` | `repair_desk` |
| Marrow Point Repair Café | Neutral advisor where the owner starts | `repair_cafe_advisor` | `owner_guide` (front), `options_analyst` |
| Marrow Point Battery Registry | Publishes the signed trust list of operators with a legitimate interest | none (static page) | none |

Every page starts with a bar that links the five sites and the code on GitHub. It comes from `packages/site-chrome`, which the build copies into each site's `public/vendor/site-chrome/`.

## Who may see what

| Tier | Annex XIII | Who | How the code checks it |
|---|---|---|---|
| Public | point 1 | anyone, from any site | No check. Tidewheel's bridge shares `get_passport` with every site (`callerOrigins: ["*"]`). |
| Legitimate interest: battery model | point 2 | repairers, remanufacturers, second-life operators and recyclers (Art. 77(2), third subparagraph, point (a)) | Only Tidewheel's MCP tool `get_repair_dossier` serves it, and only to a request that carries a valid workshop token (see below). |
| Legitimate interest: individual battery | point 4 | the purchaser, or parties acting on their behalf (Art. 77(2), third subparagraph, point (b), and Art. 14(2)) | Tidewheel's bridge shares `share_battery_health` only with the café and the two shops. It opens a window on Tidewheel's origin that lists what would leave Tidewheel, for which site and why. The owner types the owner code there, and the window passes Tidewheel's signed health report to the asking site. Tidewheel's `/api/health` refuses a browser request whose `Origin` is not Tidewheel's own. |
| Authorities | point 3 | notified bodies, market surveillance authorities, the Commission | The access gate accepts the registry roles `market_surveillance` and `notified_body`, for this tier and for the point 2 tier, but no demo site holds them and no endpoint serves this tier. |

A shop's server signs a 15-minute ES256 token for its signed-in staff, and the runtime sends it to Tidewheel's `/mcp` as an `Authorization` header. Before Tidewheel's server releases a repair dossier, it checks the registry's trust list (signature and dates), the token's signature against the key the registry lists for that shop, the token's audience, lifetime, scope and purposes, that the browser's `Origin` header, when sent, names the shop, and that the registry lists the shop as active with the role the purpose needs. Any failure, including an unreachable registry, ends in a refusal with a reason.

Every release carries data facts, described in [DATA_MODEL.md](DATA_MODEL.md). Tidewheel's server signs the restricted releases with its ES256 key and keeps a hash-chained access log in memory (`GET /api/access-log`).

## The main flows

1. The owner, on the Repair Café site:
   1. "Is my battery worth keeping?" After a consent card, the café calls `tidewheel_passport` and gets the public facts.
   2. For the state of health, the owner presses *Open Tidewheel Bikes* on a card in the chat. Tidewheel's window asks for the owner code, then returns the signed report to the chat.
   3. "Get repair quotes": the café calls `quayside_repair` and `cellbarrow_repair`, whose bridges share `quote_repair`.
   4. "Compare": `options_analyst` calls `compare_options`, which works out cost, range, useful years, cost per useful year and extra CO₂ for keeping the battery, repairing it at each quoted shop, buying a new one and recycling it. It reads each shop's status from the registry's signed list and flags Cellbarrow's revoked registry credential. The owner picks, and `record_decision` asks them to confirm, then returns a receipt.
2. A technician signs in on the Quayside site with the staff PIN and asks: "Customer brought TW-LMT-000123, how do I open it?" Quayside's `repair_desk` calls `tidewheel_passport`, whose `dossier_desk` calls `get_repair_dossier` with the shop's token. The checks pass, and Tidewheel returns the disassembly steps, tools, warnings and spare parts.
3. On the Cellbarrow site, the same request is refused. The refusal gives the revocation date and the registry's reason.

## Reusable parts

- `packages/access-gate` decides who may read each tier of a battery passport and for which purpose. It verifies the registry's signed trust list and operator tokens, adds data facts and a receipt to each release, and builds a hash-chained access log. It is plain JavaScript with Web Crypto, for browsers and Node 22 or newer.
- `sites/_repairshop` is one repair-shop site, agent network and server, which the build renders for each shop in `config/shops.json`.
- Tidewheel's public passport reads, the shops' quotes and the café's comparison are bridge actions open to every site, so agents on other sites can call them.
- `tools/` has the scripts that make the demo keys, sign the trust list, build every network, serve all sites locally on separate host names and check the live sites.

## Local development

`node tools/serve_all.mjs local` serves each site on its own host name. Browsers share cookies across ports but not across host names, so the key the runtime saves for one site never reaches another. Tidewheel and the two shops are called as partners, so they use the three loopback names the agentify-website build accepts over http: `127.0.0.1:8080`, `localhost:8081` and `[::1]:8082`. The café and the registry are never called as partners, so they use `repaircafe.localhost:8083` and `registry.localhost:8084`. The list is in `config/sites.local.json`.

## Production

Each site is its own Cloudflare Pages project with its own HTTPS origin, listed in `config/sites.prod.json`. Tidewheel and the two shops run their `server/handler.js` as Pages Functions, which need the site's private signing key in `SIGNING_KEY_JWK`. A production build signs a trust list that stays valid for 75 days (`trust_list_validity_days`). Before it expires, run `node tools/build_all.mjs prod` and redeploy all five sites. Every site that checks the list refuses an expired one, and Tidewheel then releases no repair dossiers.
