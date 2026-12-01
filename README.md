# PassportLoop

PassportLoop is a demo of five websites in a fictional town, where agents use EU battery passports to help an e-bike owner decide whether to keep, repair, replace or recycle a worn battery.

![Architecture diagram. The battery owner's browser runs the Marrow Point Repair Café page with the agentify-website runtime, the visitor's own AI provider key, a fixed-formula comparison and a registry check. After a consent card, the café asks Tidewheel Bikes for the public passport, and for health data once the owner types the owner code in Tidewheel's own window. It asks Quayside Volt Repair and Cellbarrow Fix-It for quotes and checks the Marrow Point Battery Registry's signed list in the browser. For signed-in workshop staff, Quayside sends Tidewheel's MCP server a repair dossier request with a 15-minute operator token in a private header, and Tidewheel checks the operator with the registry. Tidewheel refuses the same request from Cellbarrow, whose registry credential was revoked.](docs/images/architecture.svg)

PassportLoop was built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/). Its four agent networks follow the challenge's *Minimum Viable Specification for a Worldwide Agentic Web* (MVP Profile 0.3), published in [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web).

## Try it in two minutes

Start at the [Marrow Point Repair Café](https://passportloop-repaircafe.pages.dev/). Its advisor, like the assistants on Tidewheel and the two shops, needs a key from an AI provider, which you set in AI model settings below the chat. Each site keeps its own key. Any OpenAI-compatible provider that allows calls from a browser works, such as OpenRouter or hosted Otari. The quickest free start is *Connect with OpenRouter*. If its default free model is busy, open *Advanced settings* and set *Model* to `nvidia/nemotron-3-ultra-550b-a55b:free`, a free model that can call tools. OpenRouter allows 50 free-model requests a day until the account has bought 10 credits, and one advisor turn with partner calls can use ten or more of them.

1. On the Repair Café, connect an AI provider in AI model settings and ask: *"My battery TW-LMT-000123 doesn't last long any more. Is it worth repairing?"*
2. Press *Allow* on the consent card that appears before the advisor contacts Tidewheel.
3. Press *Open Tidewheel Bikes* on the card in the chat. Tidewheel's own window opens and lists what would leave Tidewheel, for which site and why. Type the owner code there (never in the chat) or press *Fill in the demo code*, then press *Share with passportloop-repaircafe.pages.dev*.
4. When the advisor asks whether to get quotes, say yes and press *Allow* on the cards for Quayside and Cellbarrow. The advisor gets both quotes and shows a comparison made with fixed formulas. The comparison checks each shop in the registry's signed list and flags Cellbarrow, whose registry credential was revoked. Tell the advisor your choice and press *Record my choice*, and the café keeps it in this browser with a receipt.
5. On [Quayside](https://passportloop-quayside.pages.dev/), connect an AI provider, sign in as staff and ask for *"the repair dossier for TW-LMT-000123"*. Try the same on [Cellbarrow](https://passportloop-cellbarrow.pages.dev/). Tidewheel refuses and gives the registry's reason.

| Battery passport | Owner code | Story |
|---|---|---|
| `TW-LMT-000123` | `TW-7Q4K-2M9P` | Worn (71 %), and a repair is worth it |
| `TW-LMT-000456` | `TW-3J8D-6X2L` | Healthy (88 %), so keep it |
| `TW-LMT-000789` | `TW-9V5N-4C7R` | Fell off a carrier and overheated, so recycle it |

Type an owner code only on Tidewheel's site, never in a chat. Tidewheel's owner-code form and its share window each have a *Fill in the demo code* button. The workshop staff PINs are `4821` for Quayside and `7350` for Cellbarrow, and each shop's workshop panel has a *Sign in with the demo PIN* button.

## The five sites

| Site | Role | Agents |
|---|---|---|
| [Marrow Point Repair Café](https://passportloop-repaircafe.pages.dev/) | The start page, a neutral advisor for battery owners | `owner_guide` + `options_analyst`; calls 3 partner sites |
| [Tidewheel Bikes](https://passportloop-tidewheel-bikes.pages.dev/) | E-bike maker that publishes the passports. Its server holds the restricted data. | `passport_desk` + `annex_guide` + `dossier_desk`; an MCP server for repair dossiers |
| [Quayside Volt Repair](https://passportloop-quayside.pages.dev/) | Registered repairer that quotes repairs and gets repair dossiers for signed-in staff | `repair_desk`; calls Tidewheel |
| [Cellbarrow Fix-It](https://passportloop-cellbarrow.pages.dev/) | Repairer whose registry credential was revoked | `repair_desk`; refused by Tidewheel |
| [Marrow Point Battery Registry](https://passportloop-registry.pages.dev/) | Signed list of operators with a legitimate interest | None. A static page, and your browser checks the list's signature. |

A bar at the top of every page links the five sites and this repository, and each site has a phone layout. On the café, the four steps at the top of the page form a progress list. When the comparison appears, the first three steps get a check mark and a line on what the advisor found, and the last step gets one when the owner's choice is recorded.

## What the agents add

Each site answers only its own part. Tidewheel's page shows a battery's public passport, and the owner can unlock its health there with the owner code. A shop's page quotes a repair from the shop's price list, and the registry's page shows which operators are registered and whose registry credential was revoked. No single page can tell the owner whether the battery is worth repairing.

The café's advisor brings the parts together in one conversation. It runs the published agent networks of Tidewheel and the two shops in the visitor's browser, and combines the maker's passport, the owner's health data, two quotes and the registry's signed list. The runtime's *Agents working for you* panel shows which site's agents are at work. The shops' assistants load Tidewheel's network in the same way to fetch repair dossiers for signed-in staff.

A consent card appears before the advisor contacts each site, and the visitor approves or declines it. For the health data, the advisor asks the owner to open Tidewheel's own window, where the owner sees what would be shared and types the owner code. The café asks the owner to confirm before it records a choice.

Code makes the decisions that bind. Tidewheel's access gate decides what may leave Tidewheel, and each shop's quote comes from its fixed price list. The café's comparison uses fixed formulas and states its assumptions with the results. It reads each shop's status from the registry's signed list itself. The models choose which site to ask and explain the results, and the owner makes the choice.

Tidewheel's public passport reads, the shops' quotes and the café's comparison are also open to agents on any other site, through the runtime's action bridge. Tidewheel offers the health share only to the café and the two shops.

## Why it matters

- From 18 February 2027, every e-bike battery placed on the EU market needs a battery passport ([Article 77(1)][reg]). The Confederation of the European Bicycle Industry counted 5.1 million e-bikes sold in the EU27 and the UK in 2023 ([CONEBI](https://www.conebi.eu/industry-market-reports/)).
- From the same date, whoever places an e-bike on the EU market must ensure that an independent professional can readily remove and replace its battery, "as well as individual battery cells included in the battery pack", at any time during the bike's life ([Article 11(5)][reg]). A Commission proposal of December 2025, COM(2025) 981, would change cells to battery modules in this rule. It had not been adopted by late October 2026 ([European Parliament legislative train][train]).
- The Commission's guidelines on Article 11, which are not legally binding, say a repairer can show that it counts as an independent professional, for example, by "a reference to an official registration system as professional repairer (when such system exists in the Member States concerned)" ([OJ C/2026/5531][guidelines]). The Marrow Point Battery Registry models such a system.
- The same guidelines call a replacement cell compatible if it does not make the pack unsafe and has "the same technical parameters, including its capacity, state of health, design and chemistry" ([OJ C/2026/5531][guidelines]). A repair at cell level therefore needs the battery's health data, which the owner shares in PassportLoop and the shops quote from.
- The person who bought a battery, and any third party acting on their behalf, has read-only access through the battery management system to its state-of-health data, for purposes that include "evaluating the residual value or remaining lifetime of the battery" ([Article 14(2)][reg]). Tidewheel releases health data only for the purposes Article 14(2) names.
- One of the criteria for deciding who has a legitimate interest in passport data is whether they need it to prepare a battery for re-use or repurposing, to repurpose, remanufacture or recycle it, "or for choosing between those operations" ([Article 77(9)(b)][reg]). The café's comparison helps the owner make that kind of choice.

[reg]: https://eur-lex.europa.eu/eli/reg/2023/1542/oj
[guidelines]: https://eur-lex.europa.eu/eli/C/2026/5531/oj/eng
[train]: https://www.europarl.europa.eu/legislative-train/theme-a-new-plan-for-europe-s-sustainable-prosperity-and-competitiveness/file-omnibus-viii-industrial-emissions-reporting-batteries

## How it works

Article 77(2) and Annex XIII of Regulation (EU) 2023/1542 split a passport into four parts, and Tidewheel's access gate applies them.

- Data on the battery model, such as its chemistry, carbon footprint and expected lifetime, is public.
- The model's detailed composition, part numbers, dismantling steps and safety measures are for persons with a legitimate interest, such as repairers and recyclers. PassportLoop calls this part the repair dossier.
- Test reports are for notified bodies, market surveillance authorities and the Commission.
- Data on one battery, such as its state of health and usage, is for persons with a legitimate interest, such as its purchaser.

Who counts as a person with a legitimate interest is still being defined (Art. 77(9)). PassportLoop uses a signed registry in its place.

- Every released block, public or restricted, comes with data facts: tier, legal basis, source, dates, a SHA-256 of the fields, recipient, purpose and a receipt id (see [docs/DATA_MODEL.md](docs/DATA_MODEL.md)). Tidewheel's server also signs the restricted releases (the repair dossier and the owner's health report) with its ES256 key, and publishes the public key at `/.well-known/passport-signing-key.json`. It records them in a hash-chained access log, along with refusals such as a revoked shop, a missing or invalid token and a wrong owner code. `GET /api/access-log` on Tidewheel shows the last 20 records and checks the chain.
- A repair shop's server signs a 15-minute token for its signed-in staff, with the key the registry lists for that shop. The token travels in the runtime's private context (`sly_data.http_headers`), which reaches Tidewheel's network only through an explicit `allow` rule, and the runtime sends it only as an `Authorization` header to Tidewheel's MCP server. No model sees it. Section 3.2 of the spec lists this kind of credential passing, "interactive MCP authentication", as still to be standardised.
- Tidewheel refuses a revoked shop, an expired token, a token sent from another site and an expired trust list. If it cannot reach the registry, it refuses too.
- Data on one battery leaves Tidewheel only with the owner code from the card that came with the battery. Tidewheel accepts the code from a browser only when its own page or share window sends it, and the share window first lists which fields would go to which site and why.

## Spec conformance (MVP Profile 0.3, section 6)

| Check | Where |
|---|---|
| Two-agent network published on HTTPS | `tidewheel_passport`, `repair_cafe_advisor` |
| Runs in the browser; BYOK | every agent site |
| Internal agent + grounded capability (MCP or site action) | `owner_guide` → `options_analyst` (site action `compare_options`); `passport_desk` → `dossier_desk` (Tidewheel's MCP server) |
| Loads a named network from a second origin after approval | Café → Tidewheel, Quayside, Cellbarrow; shops → Tidewheel |
| The second site never receives the visitor's key | The runtime sends the key only to the AI provider the visitor chose, and runs each partner network on that provider. `serve_all.mjs` logs whether each request carries an `Authorization` header. The only one a partner site receives is the workshop token a shop sends to Tidewheel's `/mcp`. |
| Private context absent at the peer unless a field is allowed | only `http_headers` is allowed downstream, and only on the shops' `repair_desk` |
| Invalid network, cycle, over-budget and denied origin stop visibly | The unchanged reference runtime. Every agent site's `peer_policy` is closed, so the runtime refuses any origin missing from its `allowed_peers`. |

The organisers' `build_network.mjs --check` passes for every network, and their `check_partner.mjs` for every partner over HTTPS.

## Run it locally

You need Node.js 22 or newer and a clone of [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) (tested at commit `90d561d`) at `../_starter_kit/agentic-web`, next to this repository. The build copies the runtime from it and builds each network with its `build_network.mjs`.

```shell
node tools/make_keys.mjs          # demo ES256 keys, with the private ones in ../_secrets outside the repo
node tools/build_all.mjs local    # signs the trust list, splits the data, renders and builds the networks
node --test "tests/*.test.mjs" "sites/tidewheel/server/test/*.test.mjs" "packages/access-gate/test/*.test.mjs"
node tools/serve_all.mjs local    # serves the five sites until you press Ctrl+C
```

Then open the Repair Café at http://repaircafe.localhost:8083/. The other sites are at:

- Tidewheel: http://127.0.0.1:8080/
- Quayside: http://localhost:8081/
- Cellbarrow: http://[::1]:8082/
- Registry: http://registry.localhost:8084/

## Repository map

| Path | What |
|---|---|
| `packages/access-gate/` | Reusable library (plain JavaScript with Web Crypto, for browsers and Node). It decides who may read each tier of a battery passport and for which purpose, verifies the registry's signed trust list and operator tokens, adds data facts and a receipt to each release, and builds a hash-chained access log. |
| `packages/site-chrome/` | The bar at the top of every page that links the five sites, which the build copies into each site |
| `sites/tidewheel/` | The maker's site, with its page, agent network, bridge (public reads and the owner's share window) and server (`/api/health`, `/api/access-log`, `/mcp`) |
| `sites/_repairshop/` + `config/shops.json` | One template that the build renders into both repair shops, with a server that signs staff tokens (`/api/staff/sign-in`) |
| `sites/repaircafe/` | The advisor's site, with the options engine, the registry check and the decision receipts |
| `sites/registry/` | The registry page |
| `data/passports.source.json` | The fictional passport data, which the build splits into a public file and a server-only file |
| `config/` | Site origins for each environment, and the shop settings |
| `tools/` | Keys, build, local server and live checks |
| `tests/` | Tests for the options engine, the repair shops and the network bar |
| `docs/` | The [architecture](docs/ARCHITECTURE.md) with its diagram, and the [passport data model](docs/DATA_MODEL.md) mapped to Annex XIII |

## Limits

- All brands, people, batteries, codes and figures in the demo are fictional. The access rules come from the real regulation, but this is not legal advice.
- The restricted demo data is in this repository (`data/passports.source.json`) so that anyone can run the project. On the live demo, as on a real deployment, only the maker's server has it.
- Owner-code and staff-PIN guessing is limited per IP address and per server instance only. After five wrong owner codes for a battery, Tidewheel refuses codes for that battery from the same address for 10 minutes. After ten wrong PINs, a shop refuses sign-in from the same address for 5 minutes. Tidewheel also keeps its access log in memory, per instance. A real service would use a shared store and stronger proof of ownership.
- The comparison's figures are estimates from stated formulas. The owner decides.
- The agentify-website runtime is used unchanged, so its limits apply. A visitor message can make at most 4 partner calls. Actions marked `write`, such as `compare_options` and `show_passport`, run without first showing the visitor their arguments, although section 3.1 of the spec asks for that. Irreversible actions, such as `record_decision`, do ask first.

## Licence

Apache 2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). The agentify-website runtime from `cognizant-ai-labs/agentic-web` is also Apache 2.0. The build copies it unchanged into each agent site, and it is not stored in this repository.
