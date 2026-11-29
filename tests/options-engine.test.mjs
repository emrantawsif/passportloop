// Tests for the Repair Café's options engine, with figures worked out by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OptionsEngine } from "../sites/repaircafe/public/js/options-engine.js";

const TODAY = new Date("2026-12-01T10:00:00.000Z");
const COASTLINE = {
  passport_id: "TW-LMT-000123",
  model_name: "Tidewheel Coastline 500",
  rated_capacity_ah: 14,
  nominal_voltage_v: 36,
  expected_lifetime_cycles: 800,
  carbon_footprint_kg: 41,
  new_battery_price_eur: 649,
  date_of_manufacture: "2023-04",
};
const QUOTES = [
  { shop: "Quayside Volt Repair", registry_status: "active", total_eur: 86, expected_soh_after_pct: 81, cells_replaced_share: 0.1, work_warranty_months: 12 },
  { shop: "Cellbarrow Fix-It", registry_status: "revoked", total_eur: 59, expected_soh_after_pct: 81, cells_replaced_share: 0.1, work_warranty_months: 3 },
];

test("a worn battery: the registered repair is best value and lowest CO2; the revoked shop is flagged, not chosen", () => {
  const result = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71, charge_cycles: 512, negative_event_types: ["deep discharge"], quotes: QUOTES }, TODAY);
  assert.equal(result.ok, true);
  const byId = Object.fromEntries(result.options.map((option) => [option.id, option]));
  // 512 cycles over about 3.63 years is about 141 a year; 29 points over 512 cycles is
  // about 0.0566 a cycle, so 11 points to 60 % last about 1.4 years.
  assert.equal(result.usage_estimate.cycles_per_year, 141);
  assert.equal(byId.keep.useful_years_estimate, 1.4);
  assert.equal(byId.keep.range_km_now, 36);
  assert.equal(byId["repair:Quayside Volt Repair"].extra_co2_kg, 4.1);
  assert.equal(byId["repair:Quayside Volt Repair"].best_value, true);
  assert.equal(byId["repair:Quayside Volt Repair"].lowest_co2, true);
  assert.equal(byId["repair:Cellbarrow Fix-It"].best_value, undefined);
  assert.match(byId["repair:Cellbarrow Fix-It"].flags[0], /not an active registered repairer/);
  assert.equal(byId.replace.useful_years_estimate, 8, "calendar life caps a new battery");
  assert.equal(byId.replace.cost_per_useful_year_eur, 81);
  assert.equal(byId.keep.best_value, undefined, "keeping adds no life, so it is never marked best value");
});

test("after a safety event nothing is marked best, and keeping or repairing is flagged", () => {
  const result = OptionsEngine.compare({ ...COASTLINE, date_of_manufacture: "2022-09", soh_pct: 54, charge_cycles: 861, negative_event_types: ["mechanical impact", "temperature alarm"], quotes: QUOTES }, TODAY);
  assert.equal(result.safety_issue, true);
  const byId = Object.fromEntries(result.options.map((option) => [option.id, option]));
  assert.equal(byId.keep.useful_years_estimate, 0);
  assert.match(byId.keep.flags[0], /Not safe/);
  assert.match(byId["repair:Quayside Volt Repair"].flags.join(" "), /safety event/);
  assert.equal(byId.replace.best_value, true, "only buying new is left as a safe, registered option");
});

test("missing passport or health facts are named, not guessed", () => {
  const result = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71 }, TODAY);
  assert.equal(result.ok, false);
  assert.equal(result.field, "charge_cycles");
});
