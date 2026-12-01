// The shop's quote rules. The page, the site actions and the action bridge all call
// RepairQuote.quote, so every price comes from the shop's price list in config/shops.json.
import { SHOP } from "../shop-config.js";

/**
 * Works out a repair quote for a Tidewheel e-bike battery from the shop's own price list.
 */
export class RepairQuote {
  /**
   * Negative events after which this shop does not re-cell a pack without an inspection.
   * An event type that contains one of them, such as "mechanical impact (fall)", counts.
   */
  static SAFETY_EVENTS = ["mechanical impact", "temperature alarm", "swelling", "water ingress"];

  /**
   * The battery models the shop has a price list for.
   *
   * :return: The model keys.
   */
  static modelKeys() {
    return Object.keys(SHOP.model_cells);
  }

  /**
   * Quote a repair. The shop page lists these rules in words under "How we quote" in
   * index.html, in the same order, so a change here needs the same change there.
   *
   * :param request: {model, soh_pct, weakest_group_capacity_pct, negative_event_types}.
   *     Only model is required; without the health values the quote lists the options.
   * :param today: The date to count the quote's validity from.
   * :return: {ok: true, ...quote} or {ok: false, reason, field}.
   */
  static quote(request, today = new Date()) {
    const modelCells = SHOP.model_cells[request.model];
    if (!modelCells) {
      return { ok: false, field: "model", reason: `${SHOP.name} has no price list for the battery model "${request.model}". Known models: ${RepairQuote.modelKeys().join(", ")}.` };
    }
    for (const field of ["soh_pct", "weakest_group_capacity_pct"]) {
      const value = request[field];
      if (value != null && !(Number.isFinite(value) && value >= 0 && value <= 100)) {
        return { ok: false, field: field, reason: "Health values are percentages from 0 to 100." };
      }
    }
    if (Number.isFinite(request.soh_pct) && request.weakest_group_capacity_pct > request.soh_pct) {
      return { ok: false, field: "weakest_group_capacity_pct", reason: "The weakest cell group's capacity cannot be above the pack's state of health. Check both values in the battery's passport." };
    }
    const cellPrice = SHOP.cell_prices_eur[modelCells.cell_part];
    const groupParts = RepairQuote.money(cellPrice * modelCells.cells_per_group);
    const fullParts = RepairQuote.money(cellPrice * modelCells.cells_per_group * modelCells.groups);
    const pricing = SHOP.pricing;
    const eventTypes = (request.negative_event_types || []).map((eventType) => String(eventType).toLowerCase());
    const safetyEvents = eventTypes.filter((eventType) => RepairQuote.SAFETY_EVENTS.some((safetyEvent) => eventType.includes(safetyEvent)));
    const base = {
      ok: true,
      shop: SHOP.name,
      model: request.model,
      cell_part: modelCells.cell_part,
      valid_until: RepairQuote.isoDate(new Date(today.getTime() + 14 * 86400000)),
      work_warranty_months: pricing.work_warranty_months,
      prices_are: "fixed by the shop's price list; the assistant cannot change them",
    };
    if (safetyEvents.length) {
      return {
        ...base,
        recommendation: "safety_inspection_first",
        summary: `Safety events: ${safetyEvents.join(", ")}. ${SHOP.name} inspects the battery before any repair. If the housing is cracked or a cell group overheated, the pack is not re-celled and should go to recycling.`,
        lines: [{ item: "Safety inspection and diagnosis", eur: pricing.diagnosis_eur }],
        total_eur: pricing.diagnosis_eur,
        expected_soh_after_pct: null,
      };
    }
    // From 65 to 79 % the right repair depends on the weakest cell group, so without it
    // the quote lists the options instead of guessing.
    const needsWeakestGroup = !Number.isFinite(request.weakest_group_capacity_pct) && request.soh_pct >= 65 && request.soh_pct < 80;
    if (!Number.isFinite(request.soh_pct) || needsWeakestGroup) {
      return {
        ...base,
        recommendation: "options_without_health_data",
        summary: needsWeakestGroup
          ? `At ${request.soh_pct} % state of health the right repair depends on the weakest cell group. Here are the prices of each option. Add the weakest group's capacity for an exact quote.`
          : "Without the battery's state of health, here are the prices of each option. Add the state of health for an exact quote.",
        lines: [
          { item: "Diagnosis", eur: pricing.diagnosis_eur },
          { item: `Replace one cell group (${modelCells.cells_per_group} cells) incl. labour`, eur: RepairQuote.money(groupParts + pricing.labour_per_group_eur) },
          { item: `Full re-cell (${modelCells.cells_per_group * modelCells.groups} cells) incl. labour`, eur: RepairQuote.money(fullParts + pricing.labour_full_recell_eur) },
          { item: "Battery management system replacement", eur: pricing.bms_replacement_eur },
        ],
        total_eur: null,
        expected_soh_after_pct: null,
      };
    }
    const weakest = Number.isFinite(request.weakest_group_capacity_pct) ? request.weakest_group_capacity_pct : request.soh_pct;
    if (request.soh_pct >= 80 && weakest >= 70) {
      return {
        ...base,
        recommendation: "no_repair_needed",
        cells_replaced_share: 0,
        summary: `At ${request.soh_pct} % state of health the battery does not need a repair. A check-up is optional.`,
        lines: [{ item: "Optional check-up", eur: pricing.diagnosis_eur }],
        total_eur: pricing.diagnosis_eur,
        expected_soh_after_pct: request.soh_pct,
      };
    }
    if (request.soh_pct >= 65 && weakest >= 45 && weakest < request.soh_pct) {
      const expectedAfter = Math.min(92, Math.round(request.soh_pct + (request.soh_pct - weakest) * 0.8));
      const lines = [
        { item: "Diagnosis", eur: pricing.diagnosis_eur },
        { item: `${modelCells.cells_per_group} new cells ${modelCells.cell_part} for the weakest group`, eur: groupParts },
        { item: "Labour: replace one cell group, balance and test", eur: pricing.labour_per_group_eur },
      ];
      return {
        ...base,
        recommendation: "replace_weakest_group",
        cells_replaced_share: 1 / modelCells.groups,
        summary: `Replacing the weakest cell group (at ${weakest} %) should lift the pack to about ${expectedAfter} % (estimate).`,
        lines: lines,
        total_eur: RepairQuote.money(lines.reduce((sum, line) => sum + line.eur, 0)),
        expected_soh_after_pct: expectedAfter,
      };
    }
    const lines = [
      { item: "Diagnosis", eur: pricing.diagnosis_eur },
      { item: `${modelCells.cells_per_group * modelCells.groups} new cells ${modelCells.cell_part}`, eur: fullParts },
      { item: "Labour: full re-cell, balance and test", eur: pricing.labour_full_recell_eur },
    ];
    return {
      ...base,
      recommendation: "full_recell",
      cells_replaced_share: 1,
      summary: `At ${request.soh_pct} % state of health only a full re-cell brings the pack back to about 98 % (estimate).`,
      lines: lines,
      total_eur: RepairQuote.money(lines.reduce((sum, line) => sum + line.eur, 0)),
      expected_soh_after_pct: 98,
    };
  }

  /**
   * Round an amount to cents.
   *
   * :param amount: The amount in euros.
   * :return: The rounded amount.
   */
  static money(amount) {
    return Math.round(amount * 100) / 100;
  }

  /**
   * Format a date as YYYY-MM-DD.
   *
   * :param date: The date.
   * :return: The text.
   */
  static isoDate(date) {
    return date.toISOString().slice(0, 10);
  }
}
