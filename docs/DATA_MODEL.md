# PassportLoop: passport data model

This model follows Annex XIII of Regulation (EU) 2023/1542, together with the general information in Annex VI, Part A. The JSON keys are our own. The legal basis is not stored with the data. Each release names it in its data facts (see below).

> All values in `data/` are fictional. Article 77(1) requires a battery passport for LMT batteries placed on the market or put into service from 18 February 2027, and some fields apply to them only from later dates. The demo batteries were made in 2022–2024 so that they can show wear, and the demo fills every field so that the whole model can be seen.

## Tier `public`: Annex XIII, point 1 (battery model, anyone)

| Key | Annex XIII 1 | Meaning |
|---|---|---|
| `general` | (a), via Annex VI Part A | manufacturer, category, identification, place and date of manufacture, weight, capacity, chemistry, hazardous substances, extinguishing agent, critical raw materials above 0.1 % w/w |
| `material_composition` | (b) | chemistry, hazardous substances (other than Hg, Cd, Pb), critical raw materials |
| `carbon_footprint` | (c) | total and per kWh, plus the study reference |
| `responsible_sourcing` | (d) | link to the due-diligence report |
| `recycled_content` | (e) | recovered cobalt, lithium, nickel and lead shares |
| `renewable_content_share_pct` | (f) | share of renewable content |
| `rated_capacity_ah` | (g) | rated capacity |
| `voltage` | (h) | minimum, nominal and maximum voltage, with the temperature range |
| `original_power_capability` | (i) | watts and limits, with the temperature range |
| `expected_lifetime` | (j) | cycles and the reference test |
| `capacity_threshold_for_exhaustion` | (k) | EV batteries only, so `null` here |
| `storage_temperature_range_c` | (l) | temperature range when not in use, with the reference test |
| `commercial_warranty_calendar_life_months` | (m) | warranty period for calendar life |
| `round_trip_efficiency_pct` | (n) | initial, and at 50 % of cycle life |
| `internal_resistance_mohm` | (o) | cell and pack |
| `c_rate_of_cycle_life_test` | (p) | C-rate of the cycle-life test |
| `markings` | (q) | markings under Art. 13(3) and (4) |
| `eu_declaration_of_conformity` | (r) | reference to the declaration of conformity |
| `waste_prevention_and_management` | (s) | information under Art. 74(1)(a)–(f) |

The public release also carries the battery's `passport_id`, `serial` and `date_of_manufacture` (Annex VI, Part A) and `list_price_new_eur`. The price is not a passport field. The Repair Café's comparison uses it.

## Tier `legitimate_interest_model`: Annex XIII, point 2 (battery model)

Repairers, remanufacturers, second-life operators and recyclers may read this tier for dismantling, safety and detailed composition (Art. 77(2), third subparagraph, point (a)). The gate accepts the purposes `repair`, `remanufacturing`, `second_life` and `recycling`, and each needs the matching registry role: `repairer`, `remanufacturer`, `second_life_operator` or `recycler`.

Notified bodies and market surveillance authorities may read this tier and the `authority` tier without a purpose (Art. 77(2), second subparagraph, point (b)). The gate gives that access to a registry entry with the role `market_surveillance` or `notified_body`, and its data facts then name that role as the purpose. No demo site holds either role.

| Key | Annex XIII 2 |
|---|---|
| `detailed_composition` | (a) cathode, anode and electrolyte materials |
| `part_numbers` and `spare_part_sources` | (b) |
| `dismantling` | (c): exploded diagram, disassembly sequence, fastenings, tools, warnings, cell count and layout |
| `safety_measures` | (d) |

## Tier `authority`: Annex XIII, point 3

| Key | Meaning |
|---|---|
| `test_reports` | results of the compliance test reports |

## Tier `individual`: Annex XIII, point 4 (one battery)

The purchaser, or a party acting on their behalf, may read this tier with the battery's owner code (Art. 77(2), third subparagraph, point (b), and Art. 14(2)). Tidewheel accepts the code from a browser only when its own page or share window sends it. The gate accepts the purposes `energy_market`, `residual_value_assessment` and `reuse_repurposing_remanufacturing`, which are Art. 14(2)(a), (b) and (c).

| Key | Annex XIII 4 |
|---|---|
| `performance_and_durability` | (a), when placed on the market and at each status change |
| `state_of_health` | (b), with Art. 14 |
| `status` | (c): `original`, `repurposed`, `re-used`, `remanufactured` or `waste` |
| `usage` | (d): charge and discharge cycles, negative events, operating temperature and state of charge |

## Data facts (attached to every released block)

```json
{
  "tier": "legitimate_interest_model",
  "legal_basis": "Regulation (EU) 2023/1542, Annex XIII point 2; Article 77(2), third subparagraph, point (a)",
  "access_basis": "Registered as repairer with Marrow Point Battery Registry (certificate MPR-REP-0042).",
  "source": "Tidewheel Bikes battery passport service (fictional demo)",
  "passport_id": "TW-LMT-000123",
  "as_of": "2026-11-28",
  "released_at": "2026-11-30T10:15:00.000Z",
  "valid_until": "2026-12-30T10:15:00.000Z",
  "sha256": "<hex SHA-256 of the canonical JSON of the released fields>",
  "released_to": "https://passportloop-quayside.pages.dev",
  "purpose": "repair",
  "receipt_id": "rcpt-<16 hex characters>"
}
```

The repair dossier and the owner's health report come from Tidewheel's server and also carry a `signature` object (`alg`, `kid`, `value`), which is an ES256 signature over the canonical JSON of `{fields, facts}`. Tidewheel's public key is at `/.well-known/passport-signing-key.json` on Tidewheel's site, and in every site's `site-config.json` as `tidewheel_public_jwk`.

## Trust list (Marrow Point Battery Registry)

The trust list has the form `{payload, signature}`. The signature is ES256 (ECDSA P-256 with SHA-256) over the canonical JSON of `payload`, with keys sorted. Each operator entry has its origin, name, roles, status, certificate and public signing key.

- A list past its `valid_until`, or issued in the future, is refused. The build makes it valid for 30 days locally and 75 days in production.
- A revoked entry keeps its date and reason, so a refusal can say why.
- The origins come from `config/sites.<env>.json`, so the local and production lists differ.
