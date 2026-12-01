// The actions Tidewheel shares with other agent sites, through its action bridge.
// The build names this file in bridge/agent-manifest.json. When another site's assistant
// calls Tidewheel's network, the bridge loads it in a hidden frame on Tidewheel's origin,
// which has no page. Only names in the manifest's "actions.agentTools" reach the agents.
import { PassportStore } from "../js/passport-store.js";
import { HealthWindow } from "./health-window.js";

/**
 * Shares the public reads with every site, and the owner-approved health share with the
 * sites listed in HealthWindow.CALLERS.
 *
 * A read runs here, in a hidden frame on Tidewheel's origin, with Tidewheel's own code.
 * The browser tells this frame which page is asking (context.callerOrigin), so the data
 * facts name the real recipient.
 */
class BridgeActions {
  /**
   * Every site on the web: these reads return only the public part of a passport and the
   * public rules, which the page itself shows to anyone.
   */
  static EVERY_SITE = ["*"];

  /**
   * Register the shared actions, once the passport list is loaded for the schemas.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   * :return: A promise that resolves when all actions are registered.
   */
  static async registerActions(actions) {
    await PassportStore.load();
    actions.register(BridgeActions.readPassportAction());
    actions.register(BridgeActions.accessRulesAction());
    actions.register(HealthWindow.definition());
  }

  /**
   * Describe the shared read of one passport's public part. Same name and input as the page's.
   *
   * :return: The action definition.
   */
  static readPassportAction() {
    return {
      name: "get_passport",
      description: "Read the public part of one Tidewheel battery passport (Annex XIII point 1): model, capacity, chemistry, carbon footprint, recycled content, performance, lifetime, warranty, safety and end-of-life facts, the new battery price, data facts with a SHA-256, and which parts are locked and who may open them. Changes nothing. Call it for any question about a battery by its passport id.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["passport_id"],
        properties: {
          passport_id: { type: "string", enum: PassportStore.passportIds(), description: "The passport id from the request, from the QR code on the battery." },
        },
      },
      execute: BridgeActions.readPassport,
    };
  }

  /**
   * Read one passport's public part, naming the calling site as the recipient.
   *
   * :param args: {passport_id}.
   * :param context: The bridge's call details, with the calling page's origin.
   * :return: A promise of the release, or {ok: false, reason}.
   */
  static readPassport(args, context) {
    return PassportStore.publicPassport(args.passport_id, context?.callerOrigin || "unknown");
  }

  /**
   * Describe the shared read of the access rules.
   *
   * :return: The action definition.
   */
  static accessRulesAction() {
    return {
      name: "get_access_rules",
      description: "Read who may see which part of an EU battery passport and why: the four tiers with their legal basis in Regulation (EU) 2023/1542, what each locked part holds and who may open it, the purposes the regulation names, the registry roles each purpose needs, and where the registry's signed trust list is. Changes nothing. Only annex_guide calls it, to answer the passport assistant's questions about access, legitimate interest, privacy or the law.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: BridgeActions.accessRules,
    };
  }

  /**
   * Return the access rules.
   *
   * :return: The rules.
   */
  static accessRules() {
    return PassportStore.accessRules();
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
