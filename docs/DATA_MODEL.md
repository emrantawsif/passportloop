# PassportLoop: passport data model

This model follows **Annex XIII** of Regulation (EU) 2023/1542, together with the general information in **Annex VI, Part A**. The JSON keys are our own. Every block names its legal basis.

> All values in `data/` are fictional. For LMT batteries, some fields apply only from later dates in the regulation. The demo fills them anyway, so the whole model can be seen.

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

## Tier `legitimate_interest_model`: Annex XIII, point 2 (battery model)

**Purpose (Art. 77(2)):** dismantling, safety, detailed composition. **Roles:** repairer, remanufacturer, second-life operator, recycler.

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

**Purpose (Art. 77(2)):** for the purchaser, or parties acting on their behalf.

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
  "legal_basis": "Regulation (EU) 2023/1542, Annex XIII point 2",
  "source": "Tidewheel Bikes passport service (demo)",
  "as_of": "2026-11-28",
  "valid_until": "2026-12-28",
  "sha256": "<hex of the canonical JSON of the released fields>",
  "released_to": "https://quayside-volt.example",
  "purpose": "repair",
  "receipt_id": "rcpt-…"
}
```

## Trust list (Marrow Point Battery Registry)

The trust list is signed with ES256 (ECDSA P-256 with SHA-256) over the canonical JSON, meaning keys sorted, with the signature removed.

- **Short validity:** a list past `valid_until` is refused, so the system fails closed.
- **Revocation:** a revoked entry keeps its date and reason, so the refusal can say why.
- **Per environment:** the origins come from `config/sites.<env>.json`, so local and production lists differ.
