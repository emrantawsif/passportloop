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
const HARBOUR = {
  passport_id: "TW-LMT-000456",
  model_name: "Tidewheel Harbour 625",
  rated_capacity_ah: 17.4,
  nominal_voltage_v: 36,
  expected_lifetime_cycles: 1000,
  carbon_footprint_kg: 49,
  new_battery_price_eur: 749,
  date_of_manufacture: "2024-02",
};
const QUOTES = [
  { shop: "Quayside Volt Repair", registry_status: "active", total_eur: 86, expected_soh_after_pct: 81, cells_replaced_share: 0.1, work_warranty_months: 12 },
  { shop: "Cellbarrow Fix-It", registry_status: "revoked", total_eur: 59, expected_soh_after_pct: 81, cells_replaced_share: 0.1, work_warranty_months: 3 },
];

test("a worn battery: the registered repair is best value and has less CO2 than new; the revoked shop is flagged, not chosen", () => {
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
  assert.equal(byId["repair:Quayside Volt Repair"].title, "Repair at Quayside Volt Repair");
  assert.equal(byId["repair:Quayside Volt Repair"].less_co2_than_new, true);
  assert.equal(byId["repair:Cellbarrow Fix-It"].best_value, undefined);
  assert.match(byId["repair:Cellbarrow Fix-It"].flags[0], /credential revoked/);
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

test("a repair of one cell group in ten lasts about 3.3 years, with the old cells at 80 % of their past fade rate", () => {
  const result = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71, charge_cycles: 512, quotes: QUOTES }, TODAY);
  const quayside = result.options.find((option) => option.id === "repair:Quayside Volt Repair");
  // 21 points to 60 % at 0.8 × 0.0566 a cycle and 141 cycles a year is about 3.3 years,
  // inside the 4.4 years left of the cells' 8-year calendar life. €86 over 3.3 years is €26.
  assert.equal(quayside.useful_years_estimate, 3.3);
  assert.equal(quayside.cost_per_useful_year_eur, 26);
});

test("a check-up that replaces no cells fades at the battery's past rate, so it adds no years and is not tagged", () => {
  const checkUp = { shop: "Quayside Volt Repair", registry_status: "active", total_eur: 29, expected_soh_after_pct: 71, cells_replaced_share: 0 };
  const result = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71, charge_cycles: 512, quotes: [checkUp] }, TODAY);
  const byId = Object.fromEntries(result.options.map((option) => [option.id, option]));
  assert.equal(byId["repair:Quayside Volt Repair"].useful_years_estimate, 1.4);
  assert.equal(byId["repair:Quayside Volt Repair"].useful_years_estimate, byId.keep.useful_years_estimate);
  assert.equal(result.options.some((option) => option.best_value || option.less_co2_than_new), false);
});

test("a healthy battery: an optional check-up adds no years, so nothing is tagged", () => {
  const result = OptionsEngine.compare({ ...HARBOUR, soh_pct: 88, charge_cycles: 290, quotes: [{ shop: "Quayside Volt Repair", registry_status: "active", total_eur: 29, expected_soh_after_pct: 88, cells_replaced_share: 0 }] }, TODAY);
  assert.equal(result.options.find((option) => option.id === "repair:Quayside Volt Repair").title, "Check-up at Quayside Volt Repair");
  assert.equal(result.options.some((option) => option.best_value || option.less_co2_than_new), false);
});

test("a shop that could not be checked or is not in the registry gets a warning and no tag", () => {
  const quotes = [
    { shop: "Quayside Volt Repair", total_eur: 86, expected_soh_after_pct: 81, cells_replaced_share: 0.1 },
    { shop: "Harbour Bike Doctor", registry_status: "not_registered", total_eur: 70, expected_soh_after_pct: 81, cells_replaced_share: 0.1 },
  ];
  const result = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71, charge_cycles: 512, quotes: quotes }, TODAY);
  const byId = Object.fromEntries(result.options.map((option) => [option.id, option]));
  assert.match(byId["repair:Quayside Volt Repair"].flags[0], /could not be checked in the registry/);
  assert.match(byId["repair:Harbour Bike Doctor"].flags[0], /is not in the registry/);
  assert.equal(result.options.some((option) => option.best_value || option.less_co2_than_new), false);
});

test("a quote without the share of cells replaced counts as a full re-cell, with a warning and no tag", () => {
  const quote = { shop: "Quayside Volt Repair", registry_status: "active", total_eur: 86, expected_soh_after_pct: 81 };
  const result = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71, charge_cycles: 512, quotes: [quote] }, TODAY);
  const repair = result.options.find((option) => option.id === "repair:Quayside Volt Repair");
  assert.match(repair.flags[0], /share of cells replaced was not given/);
  assert.equal(repair.extra_co2_kg, 41, "a full re-cell counts the whole battery's footprint");
  assert.equal(repair.best_value, undefined);
  assert.equal(repair.less_co2_than_new, undefined);
});

test("an event type that contains a safety event's name counts as a safety event", () => {
  const result = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71, charge_cycles: 512, negative_event_types: ["Mechanical impact (fall)"], quotes: QUOTES }, TODAY);
  assert.equal(result.safety_issue, true);
  const byId = Object.fromEntries(result.options.map((option) => [option.id, option]));
  assert.equal(byId.keep.useful_years_estimate, 0);
  assert.match(byId.keep.flags[0], /until a repairer has inspected it/);
  assert.match(byId["repair:Quayside Volt Repair"].flags.join(" "), /must inspect the battery first/);
  const deepDischargeOnly = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71, charge_cycles: 512, negative_event_types: ["deep discharge"] }, TODAY);
  assert.equal(deepDischargeOnly.safety_issue, false, "a deep discharge alone is not a safety event");
});

test("buying new and recycling carry a note and no warnings", () => {
  const result = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71, charge_cycles: 512, quotes: QUOTES }, TODAY);
  const byId = Object.fromEntries(result.options.map((option) => [option.id, option]));
  assert.deepEqual(byId.replace.flags, []);
  assert.deepEqual(byId.recycle.flags, []);
  assert.match(byId.replace.info, /recycling, free of charge/);
  assert.match(byId.recycle.info, /Art\. 77\(8\)/);
});

test("the notes give the main assumptions and say that all figures are estimates", () => {
  const result = OptionsEngine.compare({ ...COASTLINE, soh_pct: 71, charge_cycles: 512, quotes: QUOTES }, TODAY);
  const notes = result.notes.join(" ");
  assert.match(notes, /141 charge cycles a year/);
  assert.match(notes, /80 % of that rate after a partial repair/);
  assert.match(notes, /reach that age in 4\.4 years/);
  assert.match(notes, /41 kg CO₂e/);
  assert.match(notes, /active registry credential, can be tagged best value per year/);
  assert.equal(result.notes.at(-1), "All figures are estimates.");
});

test("a month of manufacture that is not written as YYYY-MM is refused", () => {
  const result = OptionsEngine.compare({ ...COASTLINE, date_of_manufacture: "2023/04", soh_pct: 71, charge_cycles: 512 }, TODAY);
  assert.equal(result.ok, false);
  assert.equal(result.field, "date_of_manufacture");
});
