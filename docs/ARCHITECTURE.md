# PassportLoop: architecture

PassportLoop turns EU battery passports into agents on the open agentic web.
Each site below is its own origin. Agents run in the visitor's browser on the visitor's own LLM key. The code (not the model) decides who may see which part of a passport, under the tiers of the EU Battery Regulation.

> All brands, people, batteries and numbers are fictional demo data, set in the made-up town of Marrow Point. This is not legal advice.

## Why

- **The legal rule:** from 18 February 2027, every LMT battery (e-bikes, e-scooters), every EV battery and every industrial battery above 2 kWh placed on the EU market needs a battery passport (Regulation (EU) 2023/1542, Article 77(1)).
- **Four access tiers:** Annex XIII splits passport data into
  - public information;
  - information for persons with a legitimate interest (and the Commission);
  - information for notified bodies and market surveillance authorities;
  - individual-battery data for persons with a legitimate interest.
- **An open question:** who counts as a "person with a legitimate interest" was due to be fixed by an implementing act by 18 August 2026 (Article 77(9)). It is still open.

PassportLoop shows what access controlled by code, consented and auditable, can look like before then.

## Sites

| Site (origin) | Role | Network | Agents |
|---|---|---|---|
| **Tidewheel Bikes**, the maker | Publishes the passports and enforces the tiers | `tidewheel_passport` | `passport_desk` (front), `annex_guide` (explains fields and tiers) |
| **Quayside Volt Repair** | Credentialed repairer; quotes, and reads repair dossiers | `quayside_repair` | `repair_desk` |
| **Cellbarrow Fix-It** | Repairer whose credential is **revoked** | `cellbarrow_repair` | `repair_desk` |
| **Marrow Point Repair Café** | Neutral advisor where the owner starts | `repair_cafe_advisor` | `owner_guide` (front), `options_analyst` |
| **Marrow Point Battery Registry** | Signed trust list of operators with a legitimate interest | `battery_registry` | `registry_desk` |
| **Driftwood Exchange** *(stretch)* | Take-back offers decided by a neutral arbiter service | `driftwood_exchange` | `market_desk` |

## Who may see what (enforced by the Tidewheel bridge)

| Tier | Annex XIII | Who | How the code checks it |
|---|---|---|---|
| Public | point 1 | anyone, from any site | no check; `callerOrigins: ["*"]` |
| Legitimate interest: battery model | point 2 | repairers, remanufacturers, second-life operators and recyclers (Art. 77(2)(c)(a)) | The calling **page origin**, which the browser supplies to the bridge and the model cannot fake, must hold an active credential in the **signed, fresh** registry trust list for a role that matches the stated purpose. Revoked, expired or stale lists all fail closed. |
| Legitimate interest: individual battery | point 4 | the purchaser, or parties acting on their behalf (Art. 77(2)(c)(b)) | A bridge **write window** opens on Tidewheel. There the owner types their owner code (never in a chat) and sees exactly which fields go to which site, and why. The owner confirms, and the window returns a signed health report. |
| Authorities | point 3 | notified bodies, market surveillance, the Commission | A credential with role `market_surveillance` *(stretch: audit view)* |

Every release carries **data facts**:

- the tier and its legal basis;
- the source;
- `as_of` and `valid_until`;
- a SHA-256 of the canonical JSON;
- the recipient's origin and the purpose;
- a receipt id.

The maker keeps a hash-chained access log.

## The main flows

1. **The owner (on the Repair Café site):**
   1. "Is my battery worth keeping?" The Café calls `tidewheel_passport` after a consent card, and gets the public facts.
   2. For the state of health, the Tidewheel window asks for the owner code, then returns the signed report to the chat.
   3. "Get repair quotes": the Café calls `quayside_repair` and `cellbarrow_repair` (their bridges share `quote_repair`). The Café's own `check_repairer` reads the registry and flags Cellbarrow's revoked credential.
   4. "Compare": `options_analyst` runs the deterministic `compare_options` (repair / second life / recycle / buy new, with cost, extra years and estimated CO₂). The owner picks, and `record_decision` (irreversible, confirmed) returns a receipt.
2. **The technician (on the Quayside site):** "Customer brought TW-LMT-000123, how do I open it?" Quayside calls `tidewheel_passport`, and the dossier read passes the credential check. It returns the disassembly steps, tools, warnings and spare parts.
3. **The technician (on the Cellbarrow site):** the same request is **refused** with a visible reason (credential revoked, with its date and reason).
4. **Stretch (Driftwood Exchange):** sealed take-back offers. The arbiter, a small server function holding the bidders' limits, applies a fixed rule and returns a signed receipt. Accepting an offer changes the battery's status: repurposed means a new passport linked to the original (Art. 77(7)); waste goes to recycling, after which the passport ceases (Art. 77(8)).

## Reusable parts (community contribution)

- **`packages/access-gate`:** tiered, purpose-bound, least-disclosure release of passport data, with signed trust lists, revocation, freshness checks, data facts and receipts. Plain JavaScript with Web Crypto, so it works in browsers and in Node 22+.
- **`tools/`:** scripts that make the demo keys, sign the trust list and health reports, build every network and serve all sites locally on separate host names.

## Spec checks (MVP Profile 0.2/0.3, section 6), and where each is shown

| Check | Where |
|---|---|
| Two-agent network on HTTPS | `repair_cafe_advisor` and `tidewheel_passport` |
| Runs in the browser with BYOK | every site |
| Internal agent + grounded capability | `owner_guide` → `options_analyst`; site actions |
| Loads a named network from a second origin after approval | Café → Tidewheel, Quayside, Cellbarrow |
| Key never reaches the second site | runtime behaviour; shown in the network log |
| Private context absent at the peer | the owner code stays in Tidewheel's window; requests carry no personal data |
| Invalid network, cycle, over-budget and denied origin stop with visible errors | tests and the demo; the revoked-credential refusal |

## Local development

Each site is served on its own host name, so the runtime's key cookie never crosses sites:

- `127.0.0.1`
- `localhost`
- `[::1]`
- `127.0.0.2`
- `127.0.0.3`

`tools/serve_all.mjs` starts them all.
