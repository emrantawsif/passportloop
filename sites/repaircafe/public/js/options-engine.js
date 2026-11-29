// The Repair Café's options engine: plain, documented arithmetic that lays out the
// trade-offs of keeping, repairing, replacing or recycling a battery. The assistant explains
// the table; the owner chooses. Every figure is an estimate and says how it was made.

/**
 * Compares the owner's options for one e-bike battery.
 */
export class OptionsEngine {
  /**
   * The state of health at which an e-bike battery is usually too weak to be useful.
   */
  static END_OF_USE_SOH = 60;

  /**
   * Energy use of a typical e-bike, in watt-hours per kilometre.
   */
  static WH_PER_KM = 10;

  /**
   * Calendar life of lithium-ion e-bike cells, in years, whatever the cycles.
   */
  static CALENDAR_LIFE_YEARS = 8;

  /**
   * Negative events after which a pack must not be re-celled before an inspection.
   */
  static SAFETY_EVENTS = ["mechanical impact", "temperature alarm", "swelling", "water ingress"];

  /**
   * Compare the options.
   *
   * :param input: {
   *     passport_id, model_name, rated_capacity_ah, nominal_voltage_v, expected_lifetime_cycles,
   *     carbon_footprint_kg, new_battery_price_eur, date_of_manufacture (YYYY-MM),
   *     soh_pct, charge_cycles, negative_event_types,
   *     quotes: [{shop, registry_status, total_eur, expected_soh_after_pct, cells_replaced_share,
   *               work_warranty_months, recommendation, valid_until}]
   *   }
   * :param today: The date of the comparison.
   * :return: {ok: true, options, notes, safety_issue, inputs} or {ok: false, reason, field}.
   */
  static compare(input, today = new Date()) {
    const missing = ["rated_capacity_ah", "nominal_voltage_v", "expected_lifetime_cycles", "carbon_footprint_kg", "new_battery_price_eur", "soh_pct", "charge_cycles", "date_of_manufacture"]
      .filter((key) => input[key] === undefined || input[key] === null || input[key] === "");
    if (missing.length) {
      return { ok: false, field: missing[0], reason: `The comparison needs ${missing.join(", ")}: the public passport has the battery facts, and the owner's shared health report has the state of health and charge cycles.` };
    }
    const ratedWh = input.rated_capacity_ah * input.nominal_voltage_v;
    const ageYears = OptionsEngine.ageInYears(input.date_of_manufacture, today);
    const cyclesPerYear = Math.max(20, Math.round(input.charge_cycles / ageYears));
    const fadePerCycle = Math.max(0.005, (100 - input.soh_pct) / Math.max(1, input.charge_cycles));
    const newCellFadePerCycle = 20 / input.expected_lifetime_cycles;
    const eventTypes = (input.negative_event_types || []).map((eventType) => String(eventType).toLowerCase());
    const safetyIssue = eventTypes.some((eventType) => OptionsEngine.SAFETY_EVENTS.includes(eventType));
    const options = [];

    const oldCellsYearsLeft = Math.max(0, OptionsEngine.CALENDAR_LIFE_YEARS - ageYears);
    const keepYears = Math.min(OptionsEngine.yearsUntilEndOfUse(input.soh_pct, fadePerCycle, cyclesPerYear), OptionsEngine.round1(oldCellsYearsLeft));
    options.push({
      id: "keep",
      title: "Keep it as it is",
      cost_eur: 0,
      range_km_now: Math.round((ratedWh * input.soh_pct) / 100 / OptionsEngine.WH_PER_KM),
      useful_years_estimate: safetyIssue ? 0 : keepYears,
      cost_per_useful_year_eur: null,
      extra_co2_kg: 0,
      flags: safetyIssue ? ["Not safe to keep using: the battery had a safety event."] : [],
    });

    for (const quote of input.quotes || []) {
      if (!Number.isFinite(quote.total_eur) || !Number.isFinite(quote.expected_soh_after_pct)) {
        continue;
      }
      const afterSoh = quote.expected_soh_after_pct;
      const share = Number.isFinite(quote.cells_replaced_share) ? quote.cells_replaced_share : 1;
      const calendarCap = share >= 1 ? OptionsEngine.CALENDAR_LIFE_YEARS : oldCellsYearsLeft;
      const years = Math.min(OptionsEngine.yearsUntilEndOfUse(afterSoh, share >= 1 ? newCellFadePerCycle : fadePerCycle * 0.8, cyclesPerYear), OptionsEngine.round1(calendarCap));
      const flags = [];
      if (quote.registry_status && quote.registry_status !== "active") {
        flags.push(`${quote.shop} is not an active registered repairer (${quote.registry_status}): it cannot receive the maker's repair dossier.`);
      }
      if (safetyIssue) {
        flags.push("Repair is not advised after a safety event; the shop must inspect it first.");
      }
      options.push({
        id: `repair:${quote.shop}`,
        title: `Repair at ${quote.shop}`,
        cost_eur: quote.total_eur,
        range_km_now: Math.round((ratedWh * afterSoh) / 100 / OptionsEngine.WH_PER_KM),
        useful_years_estimate: safetyIssue ? null : years,
        extra_co2_kg: OptionsEngine.round1(input.carbon_footprint_kg * share),
        cost_per_useful_year_eur: years > 0 && !safetyIssue ? Math.round(quote.total_eur / years) : null,
        warranty_months: quote.work_warranty_months ?? null,
        quote_valid_until: quote.valid_until ?? null,
        flags: flags,
      });
    }

    const newYears = Math.min(OptionsEngine.yearsUntilEndOfUse(100, newCellFadePerCycle, cyclesPerYear), OptionsEngine.CALENDAR_LIFE_YEARS);
    options.push({
      id: "replace",
      title: "Buy a new battery",
      cost_eur: input.new_battery_price_eur,
      range_km_now: Math.round(ratedWh / OptionsEngine.WH_PER_KM),
      useful_years_estimate: newYears,
      extra_co2_kg: OptionsEngine.round1(input.carbon_footprint_kg),
      cost_per_useful_year_eur: Math.round(input.new_battery_price_eur / newYears),
      flags: ["The old battery still has to be handed in for recycling (free of charge)."],
    });
    options.push({
      id: "recycle",
      title: "Hand it in for recycling",
      cost_eur: 0,
      range_km_now: 0,
      useful_years_estimate: 0,
      cost_per_useful_year_eur: null,
      extra_co2_kg: 0,
      flags: ["Free take-back at dealers and collection points. Its passport ends once it is recycled (Art. 77(8))."],
    });

    OptionsEngine.markBest(options);
    return {
      ok: true,
      passport_id: input.passport_id || null,
      model_name: input.model_name || null,
      safety_issue: safetyIssue,
      usage_estimate: { age_years: OptionsEngine.round1(ageYears), cycles_per_year: cyclesPerYear },
      options: options,
      notes: [
        `Range assumes about ${OptionsEngine.WH_PER_KM} Wh per km.`,
        `Useful life counts until about ${OptionsEngine.END_OF_USE_SOH} % state of health, at ${cyclesPerYear} cycles a year (this battery's own pace), and at most ${OptionsEngine.CALENDAR_LIFE_YEARS} years of calendar life per cell.`,
        "Extra CO2 is the manufacturing footprint of the new cells only, from the passport's carbon footprint; transport and recycling are left out.",
        "These are estimates for comparing options, not promises. The owner chooses.",
      ],
    };
  }

  /**
   * Mark the cheapest per useful year and the lowest extra CO2 among the options that give
   * the battery more life (a repair or a new battery), are safe, and come from a registered
   * repairer.
   *
   * :param options: The options, changed in place.
   */
  static markBest(options) {
    const usable = options.filter((option) => (option.id.startsWith("repair:") || option.id === "replace")
      && option.useful_years_estimate > 0
      && option.cost_per_useful_year_eur != null
      && !option.flags.some((flag) => /safety|not an active/i.test(flag)));
    if (!usable.length) {
      return;
    }
    const cheapest = usable.reduce((best, option) => (option.cost_per_useful_year_eur < best.cost_per_useful_year_eur ? option : best));
    cheapest.best_value = true;
    const greenest = usable.reduce((best, option) => (option.extra_co2_kg < best.extra_co2_kg ? option : best));
    greenest.lowest_co2 = true;
  }

  /**
   * Estimate the years until the end-of-use state of health.
   *
   * :param startSoh: The state of health to start from.
   * :param fadePerCycle: Percentage points lost per cycle.
   * :param cyclesPerYear: Cycles per year.
   * :return: The years, rounded to one decimal.
   */
  static yearsUntilEndOfUse(startSoh, fadePerCycle, cyclesPerYear) {
    if (startSoh <= OptionsEngine.END_OF_USE_SOH) {
      return 0;
    }
    return OptionsEngine.round1((startSoh - OptionsEngine.END_OF_USE_SOH) / fadePerCycle / cyclesPerYear);
  }

  /**
   * The battery's age in years from its month of manufacture.
   *
   * :param monthText: The month, as YYYY-MM.
   * :param today: Today.
   * :return: The age, at least half a year.
   */
  static ageInYears(monthText, today) {
    const [yearText, monthNumberText] = String(monthText).split("-");
    const made = new Date(Date.UTC(Number(yearText), Number(monthNumberText) - 1, 15));
    return Math.max(0.5, (today.getTime() - made.getTime()) / (365.25 * 86400000));
  }

  /**
   * Round to one decimal.
   *
   * :param value: The number.
   * :return: The rounded number.
   */
  static round1(value) {
    return Math.round(value * 10) / 10;
  }
}
