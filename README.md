# PassportLoop: EU battery passports that talk

**Open agentic websites that give a battery a second life:**

- A battery's passport becomes an agent.
- Repairers and owners get exactly the data the EU rules allow, and nothing more.
- A neutral advisor helps the owner keep, repair, replace or recycle.

Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/) on the [open agentic web specification](https://github.com/cognizant-ai-labs/agentic-web) (MVP Profile 0.3).

> From **18 February 2027**, every e-bike, e-scooter, EV and industrial battery above 2 kWh sold in the EU needs a **battery passport** (Regulation (EU) 2023/1542, Art. 77).
> Its data has four access tiers: public, persons with a legitimate interest, authorities, and data about one individual battery. Who counts as a "person with a legitimate interest" is still being defined (Art. 77(9)).
> PassportLoop shows how that access can be **enforced by code, consented by people and auditable**, across independent websites whose agents talk to each other.

The battery passport concept was first launched at Davos in 2023 by the World Economic Forum's Global Battery Alliance. PassportLoop makes it agent-ready.

## Try it live (five independent origins)

| Site | Role | Agents |
|---|---|---|
| [Marrow Point Repair Café](https://passportloop-repaircafe.pages.dev/) | **Start here.** A neutral advisor for battery owners. | `owner_guide` + `options_analyst`; calls 3 partner sites |
| [Tidewheel Bikes](https://passportloop-tidewheel.pages.dev/) | E-bike maker that publishes the passports. Its server holds the restricted data. | `passport_desk` + `annex_guide`; an MCP server for repair dossiers |
| [Quayside Volt Repair](https://passportloop-quayside.pages.dev/) | Registered repairer: quotes, plus repair dossiers for signed-in staff | `repair_desk`; calls Tidewheel |
| [Cellbarrow Fix-It](https://passportloop-cellbarrow.pages.dev/) | Repairer whose credential was **revoked** | `repair_desk`; refused by Tidewheel |
| [Marrow Point Battery Registry](https://passportloop-registry.pages.dev/) | Signed list of operators with a legitimate interest | (static page; the signature is checked in your browser) |

You bring your own LLM key in each site's **AI model settings**, as the challenge intends. Any OpenAI-compatible provider that allows browser calls works, for example OpenRouter or hosted Otari.

- **Quickest free start:** select *Connect with OpenRouter*. If the default free model is busy, open *Advanced settings* and set *Model* to `nvidia/nemotron-3-ultra-550b-a55b:free`, a free model that makes tool calls.
- **Free limits:** OpenRouter allows 50 free-model requests a day per account until the account has bought 10 credits. One advisor turn with partner calls can use ten or more of them.

**Demo data (all fictional):**

| Battery passport | Owner code (type it only in Tidewheel's window) | Story |
|---|---|---|
| `TW-LMT-000123` | `TW-7Q4K-2M9P` | Worn (71 %): a repair is worth it |
| `TW-LMT-000456` | `TW-3J8D-6X2L` | Healthy (88 %): keep it |
| `TW-LMT-000789` | `TW-9V5N-4C7R` | Fell off a carrier and overheated: recycle |

**Workshop staff PINs (demo):** Quayside `4821`, Cellbarrow `7350`.

Each page also has a one-click **Demo** button that fills in these codes and PINs.

### A two-minute path
1. **Ask the advisor.** On the Repair Café, ask: *"My battery TW-LMT-000123 doesn't last long any more. Is it worth repairing?"*
2. **Partner calls.** Consent cards appear before the advisor contacts Tidewheel, Quayside and Cellbarrow.
3. **Owner's share.** Tidewheel's own window opens. It shows exactly which fields would leave, to whom and why. Type the owner code there, never in the chat.
4. **Comparison.** The advisor gets quotes, checks each shop in the signed registry, flags Cellbarrow as revoked, and shows a comparison made with fixed formulas. You choose, and a receipt is recorded.
5. **Staff flow.** On Quayside, sign in as staff and ask for *"the repair dossier for TW-LMT-000123"*. On Cellbarrow, the same request is refused, and the refusal gives the registry's reason.

## What makes it agentic, not a chatbot

- **Many sites, many agents, one task.** The advisor runs Tidewheel's, Quayside's and Cellbarrow's networks in the visitor's browser, on the visitor's key, after a consent card for each.
- **Code decides, the model explains:**
  - access tiers, purposes and roles come from Art. 77(2), Art. 14(2) and Annex XIII;
  - quotes come from each shop's fixed price list;
  - the comparison uses published formulas.
  
  No LLM sets a price, grants access or chooses for the owner.
- **Least disclosure with data facts.** Every released block carries:
  - its tier and legal basis;
  - its source and dates;
  - a SHA-256 of the fields;
  - the recipient and the purpose;
  - a receipt id and Tidewheel's ES256 signature.

  Every release and refusal goes into a hash-chained log.
- **Identity that cannot be faked by a prompt:**
  - **Workshop tokens.** A repair shop's own server signs a 15-minute token for its signed-in staff, with the key the registry lists for that shop.
  - **Private headers.** The token travels in the runtime's private context (`sly_data.http_headers`), passed downstream only under an explicit `allow` rule and sent only as a header to Tidewheel's MCP server. No model ever sees it. This is the "interactive MCP authentication" the spec lists as future work.
  - **Fails closed.** Revoked, expired, borrowed or stale credentials are refused, and so is a registry that can't be reached.
- **The owner stays in charge.** Individual-battery data leaves Tidewheel only after the owner sees the exact fields, the recipient and the purpose in Tidewheel's own window and types the code from their purchase card.

## Spec conformance (MVP Profile 0.3, section 6)

| Check | Where |
|---|---|
| Two-agent network published on HTTPS | `tidewheel_passport`, `repair_cafe_advisor` |
| Runs in the browser; BYOK | every site |
| Internal agent + grounded capability (MCP or site action) | `owner_guide` → `options_analyst`; site actions; Tidewheel's MCP |
| Loads a named network from a second origin after approval | Café → Tidewheel, Quayside, Cellbarrow; shops → Tidewheel |
| The second site never receives the visitor's key | runtime BYOK; the server log shows no `Authorization` header reaches partner sites (only the operator token reaches Tidewheel's MCP) |
| Private context absent at the peer unless a field is allowed | only `http_headers` is allowed downstream, and only on the shops' `repair_desk` |
| Invalid network, cycle, over-budget and denied origin stop visibly | runtime limits; revoked, expired and borrowed tokens refused with reasons |

The organisers' tools pass: `build_network.mjs --check` for every network, and `check_partner.mjs` for every partner over HTTPS.

## Run it locally

You need Node.js 22 or newer.

```shell
node tools/make_keys.mjs          # demo ES256 keys; private keys go to ../_secrets (never committed)
node tools/build_all.mjs local    # signs the trust list, splits the data, renders and builds the networks
node tools/serve_all.mjs local    # five sites on five host names
node --test "tests/*.test.mjs" "sites/tidewheel/server/test/*.test.mjs" "packages/access-gate/test/*.test.mjs"
```

`build_all.mjs` expects the official starter kit at `../_starter_kit/agentic-web`, as a clone of `cognizant-ai-labs/agentic-web`. Then open http://repaircafe.localhost:8083/.

The other sites are at:

- Tidewheel: http://127.0.0.1:8080/
- Quayside: http://localhost:8081/
- Cellbarrow: http://[::1]:8082/
- Registry: http://registry.localhost:8084/

## Repository map

| Path | What |
|---|---|
| `packages/access-gate/` | **Reusable library** (plain JS, Web Crypto, browser and Node). It provides tiered, purpose-bound access to battery passport data, signed trust lists with revocation and freshness checks, operator tokens, data facts and a hash-chained log. |
| `sites/tidewheel/` | Maker site: page, assistant network, bridge (public reads and the owner's share window) and server (`/api/health`, `/mcp`) |
| `sites/_repairshop/` + `config/shops.json` | One template that renders both repair shops |
| `sites/repaircafe/` | The advisor: options engine, registry check and decision receipts |
| `sites/registry/` | The registry page |
| `tools/` | Keys, build, local server and live checks |
| `docs/` | Architecture and the passport data model, mapped to Annex XIII |

## Honest limits

- **Fictional data.** All brands, batteries, codes and figures are fictional. The regulation's structure is real. This is not legal advice.
- **Restricted demo data in the repo.** The restricted demo data is in this repository so that anyone can run the project. On a real deployment it lives only on the maker's server, as it does on the live demo.
- **Weak guessing limits.** Owner-code guessing is limited per server instance only. A real service would use a shared store and stronger proof of ownership.
- **Estimates, not promises.** The comparison's figures are estimates with stated formulas. The owner decides.
- **Reference runtime limits.** We use the agentify-website runtime unchanged, so its limits apply: at most 4 partner calls per message, and write actions run without a preview, which the spec asks for.

## Licence

Apache 2.0 (see `LICENSE` and `NOTICE`). Each site includes the agentify-website runtime from `cognizant-ai-labs/agentic-web` (Apache 2.0).
