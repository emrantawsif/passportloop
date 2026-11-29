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
          rated_capacity_ah: { type: "number", minimum: 1, maximum: 100 },
          nominal_voltage_v: { type: "number", minimum: 12, maximum: 100 },
          expected_lifetime_cycles: { type: "integer", minimum: 100, maximum: 10000 },
          carbon_footprint_kg: { type: "number", minimum: 0, maximum: 1000 },
          new_battery_price_eur: { type: "number", minimum: 0, maximum: 10000 },
          date_of_manufacture: { type: "string", maxLength: 7 },
          soh_pct: { type: "number", minimum: 0, maximum: 100 },
          charge_cycles: { type: "integer", minimum: 0, maximum: 20000 },
          negative_event_types: { type: "array", maxItems: 10, items: { type: "string", maxLength: 40 } },
          quotes: {
            type: "array",
            maxItems: 6,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["shop", "total_eur", "expected_soh_after_pct"],
              properties: {
                shop: { type: "string", maxLength: 80 },
                registry_status: { type: "string", enum: ["active", "revoked", "unknown", "not_registered"] },
                total_eur: { type: "number", minimum: 0, maximum: 10000 },
                expected_soh_after_pct: { type: "number", minimum: 0, maximum: 100 },
                cells_replaced_share: { type: "number", minimum: 0, maximum: 1 },
                work_warranty_months: { type: "integer", minimum: 0, maximum: 60 },
                valid_until: { type: "string", maxLength: 10 },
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
