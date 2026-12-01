// The Repair Café's options engine: fixed arithmetic for the cost, range, useful life and
// extra CO₂ of keeping, repairing, replacing or recycling one e-bike battery. The notes it
// returns explain the main assumptions, and the page shows them under the table.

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
   * Points of state of health that new cells lose over the passport's expected lifetime
   * cycles. The passport's reference test counts those cycles to 80 % capacity.
   */
  static RATED_LIFE_FADE_POINTS = 20;

  /**
   * After a partial repair, the old cells lose health at this share of their past rate,
   * since the weakest group no longer limits the pack.
   */
  static PARTIAL_REPAIR_FADE_FACTOR = 0.8;

  /**
   * Negative events after which a pack must not be re-celled before an inspection. An
   * event type that contains one of them, such as "mechanical impact (fall)", counts.
   */
  static SAFETY_EVENTS = ["mechanical impact", "temperature alarm", "swelling", "water ingress"];

  /**
   * What the comparison says after the name of a quoting shop that is not an active
   * registered repairer, by its registry status.
   */
  static REGISTRY_WARNINGS = {
    revoked: "had its registry credential revoked, so it cannot get the maker's repair dossier.",
    not_registered: "is not in the registry, so it cannot get the maker's repair dossier.",
    unknown: "could not be checked in the registry.",
  };

  /**
   * Compare the options.
   *
   * :param input: {
   *     passport_id, model_name, rated_capacity_ah, nominal_voltage_v, expected_lifetime_cycles,
   *     carbon_footprint_kg, new_battery_price_eur, date_of_manufacture (YYYY-MM),
   *     soh_pct, charge_cycles, negative_event_types,
   *     quotes: [{shop, registry_status, total_eur, expected_soh_after_pct, cells_replaced_share,
   *               work_warranty_months, valid_until}]
   *   }
   * :param today: The date of the comparison.
   * :return: {ok: true, passport_id, model_name, safety_issue, usage_estimate, options, notes}
   *     or {ok: false, reason, field}.
   */
  static compare(input, today = new Date()) {
    const missing = ["rated_capacity_ah", "nominal_voltage_v", "expected_lifetime_cycles", "carbon_footprint_kg", "new_battery_price_eur", "soh_pct", "charge_cycles", "date_of_manufacture"]
      .filter((key) => input[key] === undefined || input[key] === null || input[key] === "");
    if (missing.length) {
      return { ok: false, field: missing[0], reason: `The comparison needs ${missing.join(", ")}: the public passport has the battery facts, and the owner's shared health report has the state of health and charge cycles.` };
    }
    if (!/^\d{4}-(0?[1-9]|1[0-2])$/.test(String(input.date_of_manufacture).trim())) {
      return { ok: false, field: "date_of_manufacture", reason: `The month of manufacture "${input.date_of_manufacture}" must be written as YYYY-MM, such as 2023-04.` };
    }
    const ratedWh = input.rated_capacity_ah * input.nominal_voltage_v;
    const ageYears = OptionsEngine.ageInYears(input.date_of_manufacture, today);
    const cyclesPerYear = Math.max(20, Math.round(input.charge_cycles / ageYears));
    const fadePerCycle = Math.max(0.005, (100 - input.soh_pct) / Math.max(1, input.charge_cycles));
    const newCellFadePerCycle = OptionsEngine.RATED_LIFE_FADE_POINTS / input.expected_lifetime_cycles;
    const eventTypes = (input.negative_event_types || []).map((eventType) => String(eventType).toLowerCase());
    const safetyIssue = eventTypes.some((eventType) => OptionsEngine.SAFETY_EVENTS.some((safetyEvent) => eventType.includes(safetyEvent)));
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
      flags: safetyIssue ? ["Not safe to use until a repairer has inspected it after the safety event."] : [],
    });

    for (const quote of input.quotes || []) {
      if (!Number.isFinite(quote.total_eur) || !Number.isFinite(quote.expected_soh_after_pct)) {
        continue;
      }
      const afterSoh = quote.expected_soh_after_pct;
      const share = Number.isFinite(quote.cells_replaced_share) ? quote.cells_replaced_share : 1;
      const calendarCap = share >= 1 ? OptionsEngine.CALENDAR_LIFE_YEARS : oldCellsYearsLeft;
      let repairFade = fadePerCycle;
      if (share >= 1) {
        repairFade = newCellFadePerCycle;
      } else if (share > 0) {
        repairFade = fadePerCycle * OptionsEngine.PARTIAL_REPAIR_FADE_FACTOR;
      }
      const years = Math.min(OptionsEngine.yearsUntilEndOfUse(afterSoh, repairFade, cyclesPerYear), OptionsEngine.round1(calendarCap));
      const flags = [];
      const registryStatus = quote.registry_status || "unknown";
      if (registryStatus !== "active") {
        flags.push(`${quote.shop} ${OptionsEngine.REGISTRY_WARNINGS[registryStatus] || OptionsEngine.REGISTRY_WARNINGS.unknown}`);
      }
      if (!Number.isFinite(quote.cells_replaced_share)) {
        flags.push("The share of cells replaced was not given, so these figures assume a full re-cell.");
      }
      if (safetyIssue) {
        flags.push("The shop must inspect the battery first because of the safety event.");
      }
      options.push({
        id: `repair:${quote.shop}`,
        title: share === 0 ? `Check-up at ${quote.shop}` : `Repair at ${quote.shop}`,
        registry_status: registryStatus,
        cells_replaced_share: Number.isFinite(quote.cells_replaced_share) ? quote.cells_replaced_share : null,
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
      flags: [],
      info: "Hand in the old battery for recycling, free of charge.",
    });
    options.push({
      id: "recycle",
      title: "Hand it in for recycling",
      cost_eur: 0,
      range_km_now: 0,
      useful_years_estimate: 0,
      cost_per_useful_year_eur: null,
      extra_co2_kg: 0,
      flags: [],
      info: "Dealers and collection points take it back free of charge. Its passport ends once it is recycled (Art. 77(8)).",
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
        `Range is on a full charge at about ${OptionsEngine.WH_PER_KM} Wh per km, just after any repair or replacement.`,
        `Useful life runs until about ${OptionsEngine.END_OF_USE_SOH} % state of health, at ${cyclesPerYear} charge cycles a year (this battery's pace so far).`,
        `Old cells keep losing health at this battery's past rate, or ${Math.round(OptionsEngine.PARTIAL_REPAIR_FADE_FACTOR * 100)} % of that rate after a partial repair. New cells lose ${OptionsEngine.RATED_LIFE_FADE_POINTS} points of state of health over the passport's ${input.expected_lifetime_cycles} expected cycles.`,
        `Cells are assumed to last at most ${OptionsEngine.CALENDAR_LIFE_YEARS} years from manufacture. This battery's cells reach that age in ${OptionsEngine.round1(oldCellsYearsLeft)} years, so keeping it or a partial repair cannot last longer.`,
        `Extra CO₂ is the passport's carbon footprint for a new battery (${input.carbon_footprint_kg} kg CO₂e), times the share of cells replaced. That footprint covers making, shipping and recycling the battery, but not the electricity for riding.`,
        "Only a new battery, or a repair whose quote gives the share of cells replaced and whose shop has an active registry credential, can be tagged best value per year. Only such a repair can be tagged less CO₂ than new.",
        "All figures are estimates.",
      ],
    };
  }

  /**
   * Tag the option with the best value per useful year, and the repairs with less extra
   * CO₂ than a new battery. Only a new battery, and repairs from an active registered shop
   * whose quote gives the share of cells replaced, can be tagged. A repair is tagged only
   * when it lasts longer than keeping the battery, and a new battery only when keeping it
   * gives no more useful years.
   *
   * :param options: The options, changed in place.
   */
  static markBest(options) {
    const keepYears = options.find((option) => option.id === "keep").useful_years_estimate;
    const replace = options.find((option) => option.id === "replace");
    const candidates = options.filter((option) => option.cost_per_useful_year_eur != null
      && (option === replace || (option.registry_status === "active" && option.cells_replaced_share != null)));
    if (!candidates.length) {
      return;
    }
    const cheapest = candidates.reduce((best, option) => (option.cost_per_useful_year_eur < best.cost_per_useful_year_eur ? option : best));
    if (cheapest === replace ? keepYears === 0 : cheapest.useful_years_estimate > keepYears) {
      cheapest.best_value = true;
    }
    for (const option of candidates) {
      if (option !== replace && option.useful_years_estimate > keepYears && option.extra_co2_kg < replace.extra_co2_kg) {
        option.less_co2_than_new = true;
      }
    }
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
