// The read the Repair Café shares with other agent sites: its options engine, a public
// utility any site may use to compare keeping, repairing, replacing and recycling a battery.
import { OptionsEngine } from "../js/options-engine.js";

/**
 * Shares the comparison with every site. It reads nothing from any visitor's page.
 */
class BridgeActions {
  /**
   * Register the shared read.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register({
      name: "compare_battery_options",
      description: "Compare keeping, repairing (per quote), buying new and recycling an e-bike battery with the Repair Café's fixed, published formulas: cost, range, useful years, cost per year and extra CO2. Pass the battery's public passport facts, its health values and any quotes. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["*"],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["rated_capacity_ah", "nominal_voltage_v", "expected_lifetime_cycles", "carbon_footprint_kg", "new_battery_price_eur", "date_of_manufacture", "soh_pct", "charge_cycles"],
        properties: {
          rated_capacity_ah: { type: "number", minimum: 1, maximum: 100, description: "Rated capacity in Ah, from the public passport." },
          nominal_voltage_v: { type: "number", minimum: 12, maximum: 100, description: "Nominal voltage, from the public passport." },
          expected_lifetime_cycles: { type: "integer", minimum: 100, maximum: 10000, description: "Expected lifetime in cycles, from the public passport." },
          carbon_footprint_kg: { type: "number", minimum: 0, maximum: 1000, description: "Total carbon footprint in kg CO2e, from the public passport." },
          new_battery_price_eur: { type: "number", minimum: 0, maximum: 10000, description: "The new battery price from the public passport." },
          date_of_manufacture: { type: "string", maxLength: 7, description: "Month of manufacture, YYYY-MM, from the public passport." },
          soh_pct: { type: "number", minimum: 0, maximum: 100, description: "State of health in percent, from the owner's shared health report." },
          charge_cycles: { type: "integer", minimum: 0, maximum: 20000, description: "Charge and discharge cycles, from the health report's usage." },
          negative_event_types: { type: "array", maxItems: 10, items: { type: "string", maxLength: 40 }, description: "Types of negative events from the health report." },
          quotes: {
            type: "array",
            maxItems: 6,
            description: "One entry per shop quote with a total and an expected state of health after the repair. Leave out a quote that is only a safety inspection, because it has no expected state of health.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["shop", "total_eur", "expected_soh_after_pct"],
              properties: {
                shop: { type: "string", maxLength: 80, description: "The shop's name." },
                registry_status: { type: "string", enum: ["active", "revoked", "unknown", "not_registered"], description: "The shop's status in the registry's signed list. Used as given." },
                total_eur: { type: "number", minimum: 0, maximum: 10000, description: "The quote's total." },
                expected_soh_after_pct: { type: "number", minimum: 0, maximum: 100, description: "The quote's expected state of health after the repair." },
                cells_replaced_share: { type: "number", minimum: 0, maximum: 1, description: "Share of cells the quote replaces: 0 for a check-up, 0.1 for the weakest cell group (one of ten), 1 for a full re-cell. Without it the comparison assumes a full re-cell." },
                work_warranty_months: { type: "integer", minimum: 0, maximum: 60, description: "The quote's warranty on work." },
                valid_until: { type: "string", maxLength: 10, description: "The quote's validity date." },
              },
            },
          },
        },
      },
      execute: (args) => OptionsEngine.compare(args, new Date()),
    });
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
