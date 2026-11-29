// Registers the shop page's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
import { App } from "./js/shop-page.js";
import { RepairQuote } from "./js/repair-quote.js";

/**
 * Describes the shop page's operations as actions the agents can call.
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
    actions.register(SiteActions.shopInfoAction());
    actions.register(SiteActions.quoteAction());
  }

  /**
   * Describe the read of the shop's facts and the page state.
   *
   * :return: The action definition.
   */
  static shopInfoAction() {
    return {
      name: "get_shop_info",
      description: "Read this repair shop's facts: address, opening hours, price list, cell prices, the battery models it quotes, its status in the battery registry, whether workshop staff are signed in on this page (never the token), the last quote shown and links to Tidewheel's passports and the registry. Changes nothing. Call it before answering about the shop, its prices or its registration, and again in each turn that needs it.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: SiteActions.shopInfo,
    };
  }

  /**
   * Return the page state.
   *
   * :return: The state.
   */
  static shopInfo() {
    return App.page.getState();
  }

  /**
   * Describe the read that quotes a repair.
   *
   * :return: The action definition.
   */
  static quoteAction() {
    return {
      name: "quote_repair",
      description: "Quote a repair of a Tidewheel e-bike battery from this shop's fixed price list. Give the passport id (or the model) and any health values the visitor or the battery's owner shared: state of health, the weakest cell group's capacity and negative events. Without health values it lists the price of each option. Returns the recommendation, the lines, the total, the expected state of health after the repair and how long the quote is valid, or ok false with a reason. Changes nothing; it does not book a repair.",
      effect: "read",
      inputSchema: SiteActions.quoteSchema(),
      execute: SiteActions.quote,
    };
  }

  /**
   * The quote's input schema, shared with the action bridge.
   *
   * :return: The JSON schema.
   */
  static quoteSchema() {
    return {
      type: "object",
      additionalProperties: false,
      properties: {
        passport_id: { type: "string", maxLength: 20, description: "The battery's passport id, such as TW-LMT-000123." },
        model: { type: "string", enum: RepairQuote.modelKeys(), description: "The battery model, if there is no passport id." },
        soh_pct: { type: "number", minimum: 0, maximum: 100, description: "State of health in percent, from the owner's shared health report." },
        weakest_group_capacity_pct: { type: "number", minimum: 0, maximum: 100, description: "Capacity of the weakest cell group in percent, from the health report." },
        negative_event_types: { type: "array", maxItems: 10, items: { type: "string", maxLength: 40 }, description: "Types of negative events from the health report, such as deep discharge or mechanical impact." },
      },
    };
  }

  /**
   * Quote through the page's own method.
   *
   * :param args: The validated arguments.
   * :return: A promise of the quote.
   */
  static quote(args) {
    return App.page.quoteRepair(args);
  }
}

export { SiteActions };

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
