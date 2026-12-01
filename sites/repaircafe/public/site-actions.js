// Registers the Repair Café page's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
import { App } from "./js/cafe-page.js";

/**
 * Describes the advisor page's operations as actions the agents can call.
 */
class SiteActions {
  /**
   * Register every page action once the page has started.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   * :return: A promise that resolves when the actions are registered.
   */
  static async registerActions(actions) {
    await App.start();
    actions.register(SiteActions.stateAction());
    actions.register(SiteActions.checkRepairerAction());
    actions.register(SiteActions.compareAction());
    actions.register(SiteActions.decisionAction());
  }

  /**
   * Describe the read of the page state.
   *
   * :return: The action definition.
   */
  static stateAction() {
    return {
      name: "get_cafe_state",
      description: "Read this page: the registry's verified list of operators and their status, the comparison shown on the page, the owner's recorded decisions with their receipts, and links to Tidewheel's passports, both repair shops and the registry. Changes nothing. Call it before answering about the comparison or past decisions, and again in each turn that needs it.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getState(),
    };
  }

  /**
   * Describe the registry check.
   *
   * :return: The action definition.
   */
  static checkRepairerAction() {
    return {
      name: "check_repairer",
      description: "Check one repair shop in the registry's signed trust list, verified in this browser: whether it is registered, its roles, its certificate, and if its registry credential was revoked, when and why. Changes nothing. Call it when the visitor asks about a shop's registration. website_compare_options reads each shop's status from the registry itself, so a comparison needs no separate check.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["shop"],
        properties: {
          shop: { type: "string", minLength: 2, maxLength: 120, description: "The shop's name exactly as the shop gives it, such as Cellbarrow Fix-It, or its site address." },
        },
      },
      execute: (args) => App.page.checkRepairer(args.shop),
    };
  }

  /**
   * Describe the comparison, which replaces the options table on the page.
   *
   * :return: The action definition.
   */
  static compareAction() {
    return {
      name: "compare_options",
      description: "Call it only when the visitor asks about their options, such as whether a repair is worth it. Compares keeping, repairing at each quoted shop, buying new and recycling one battery with fixed formulas: cost, range now, useful years, cost per useful year and extra CO2, with flags for safety events and for shops without an active registration. Shows the table on the page and returns it. Battery facts come from the public passport, health values from the owner's shared health report, and quotes from the shops. Pass the numbers exactly as those results gave them.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["passport_id", "model_name", "rated_capacity_ah", "nominal_voltage_v", "expected_lifetime_cycles", "carbon_footprint_kg", "new_battery_price_eur", "date_of_manufacture", "soh_pct", "charge_cycles"],
        properties: {
          passport_id: { type: "string", maxLength: 20, description: "The passport id." },
          model_name: { type: "string", maxLength: 80, description: "The model name from the public passport." },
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
                shop: { type: "string", maxLength: 80, description: "The shop's name exactly as its quote gives it, such as Quayside Volt Repair. The page looks up its registry status by this name." },
                registry_status: { type: "string", enum: ["active", "revoked", "unknown", "not_registered"], description: "Read from the registry on this page. A value given here is replaced." },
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
      execute: (args) => App.page.compareOptions(args),
    };
  }

  /**
   * Describe the recording of the owner's decision.
   *
   * :return: The action definition.
   */
  static decisionAction() {
    return {
      name: "record_decision",
      description: "Record the owner's own choice among the options on the page, with a hash-chained receipt kept in this browser. First ask the owner which option they choose; never choose for them. In the turn you call it, first call website_get_cafe_state and wait for its result, then use an option id from the comparison on the page. The browser asks the owner to confirm. Returns the receipt, or ok false with a reason.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["passport_id", "option_id"],
        properties: {
          passport_id: { type: "string", maxLength: 20, description: "The passport id of the compared battery." },
          option_id: { type: "string", maxLength: 80, description: "The option id from the comparison on the page, such as keep, repair:Quayside Volt Repair, replace or recycle." },
          note: { type: "string", maxLength: 200, description: "An optional short note in the owner's words." },
        },
      },
      execute: (args) => App.page.recordDecision(args),
    };
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
