// The reads this shop shares with other agent sites, such as the Marrow Point Repair
// Café's advisor. The bridge loads this module in a hidden frame on the shop's origin,
// which has no page, so it uses the shop's rules and public data only.
import { RepairQuote } from "../js/repair-quote.js";
import { SHOP } from "../shop-config.js";
import { SITE_CONFIG } from "../site-config.js";

/**
 * Shares the shop's public facts and its quote rules with every site.
 */
class BridgeActions {
  /**
   * Every site on the web: both reads return only what the shop's page shows anyone.
   */
  static EVERY_SITE = ["*"];

  /**
   * Register the shared reads.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register({
      name: "get_shop_info",
      description: "Read this repair shop's public facts: address, opening hours, price list, cell prices and the battery models it quotes. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: BridgeActions.shopInfo,
    });
    actions.register({
      name: "quote_repair",
      description: "Quote a repair of a Tidewheel e-bike battery from this shop's fixed price list. Give the model (coastline-500 or harbour-625) and any health values from the owner's shared report: state of health, the weakest cell group's capacity and negative events. Returns the recommendation, lines, total, expected state of health after the repair, share of cells replaced and validity. Changes nothing and books nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["model"],
        properties: {
          model: { type: "string", enum: RepairQuote.modelKeys(), description: "The battery model from its passport: coastline-500 or harbour-625." },
          soh_pct: { type: "number", minimum: 0, maximum: 100, description: "State of health in percent." },
          weakest_group_capacity_pct: { type: "number", minimum: 0, maximum: 100, description: "Capacity of the weakest cell group in percent." },
          negative_event_types: { type: "array", maxItems: 10, items: { type: "string", maxLength: 40 }, description: "Types of negative events, such as deep discharge or mechanical impact." },
        },
      },
      execute: BridgeActions.quote,
    });
  }

  /**
   * The shop's public facts.
   *
   * :return: The facts.
   */
  static shopInfo() {
    return {
      shop: { name: SHOP.name, address: SHOP.address, hours: SHOP.hours, tagline: SHOP.tagline, site: `${SITE_CONFIG.origin}/` },
      prices_eur: SHOP.pricing,
      cell_prices_eur: SHOP.cell_prices_eur,
      models_with_price_list: RepairQuote.modelKeys(),
      registry_note: `Check this shop's registration in the registry's signed list: ${SITE_CONFIG.registry_trust_list_url}`,
    };
  }

  /**
   * Quote with the shop's own rules.
   *
   * :param args: The validated arguments.
   * :return: The quote.
   */
  static quote(args) {
    return RepairQuote.quote(args);
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
