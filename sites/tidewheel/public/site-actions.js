// Registers Tidewheel's page operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
import { App } from "./js/passport-page.js";
import { PassportStore } from "./js/passport-store.js";

/**
 * Describes the passport page's operations as actions the agents can call.
 *
 * Each action wraps a method the page's own forms use, so the assistant and the page
 * follow one set of rules. Nothing here can unlock restricted data: the owner's code
 * stays in the page's own form, and the repair dossier needs an operator's token.
 */
class SiteActions {
  /**
   * Register every page action. Waits for the page, so the schemas list real passport ids.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   * :return: A promise that resolves when all actions are registered.
   */
  static async registerActions(actions) {
    await App.start();
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.readPassportAction());
    actions.register(SiteActions.showPassportAction());
    actions.register(SiteActions.accessRulesAction());
  }

  /**
   * Describe the read of the page's current state.
   *
   * :return: The action definition.
   */
  static readStateAction() {
    return {
      name: "get_passport_state",
      description: "Read this page: the list of Tidewheel battery passports, the passport shown now with its public fields and data facts, the locked parts and how each can be opened, the battery's health only if its owner unlocked it in this page's own form, and the page facts (the registry's link, the contact address and how owners unlock health). Changes nothing. Call it before answering about the passport on screen or giving the page's links, and again in each turn that needs it: the visitor can also use the page.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: SiteActions.readState,
    };
  }

  /**
   * Return the page state.
   *
   * :return: The state.
   */
  static readState() {
    return App.page.getState();
  }

  /**
   * Describe the read of one passport's public part.
   *
   * :return: The action definition.
   */
  static readPassportAction() {
    return {
      name: "get_passport",
      description: "Read the public part of one Tidewheel battery passport (Annex XIII point 1): model, capacity, chemistry, carbon footprint, recycled content, performance, lifetime, warranty, safety and end-of-life facts, the new battery price, data facts with a SHA-256, and which parts are locked and who may open them. Changes nothing on the page. Call it for any question about a battery by its passport id.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["passport_id"],
        properties: {
          passport_id: { type: "string", enum: PassportStore.passportIds(), description: "The passport id the visitor gave or chose, from the QR code on the battery." },
        },
      },
      execute: SiteActions.readPassport,
    };
  }

  /**
   * Read one passport's public part through the store the page uses.
   *
   * :param args: {passport_id}.
   * :return: A promise of the release, or {ok: false, reason}.
   */
  static readPassport(args) {
    return PassportStore.publicPassport(args.passport_id, new URL(document.URL).origin);
  }

  /**
   * Describe the write that shows a passport on the page.
   *
   * :return: The action definition.
   */
  static showPassportAction() {
    return {
      name: "show_passport",
      description: "Show one passport on this page, replacing the one on screen. Call it only when the visitor asks to see or open a passport. Returns the new page state, or ok false with a reason.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["passport_id"],
        properties: {
          passport_id: { type: "string", enum: PassportStore.passportIds(), description: "The passport id to show." },
        },
      },
      execute: SiteActions.showPassport,
    };
  }

  /**
   * Show a passport through the page's own method.
   *
   * :param args: {passport_id}.
   * :return: A promise of the new state.
   */
  static showPassport(args) {
    return App.page.showPassport(args.passport_id);
  }

  /**
   * Describe the read of the access rules.
   *
   * :return: The action definition.
   */
  static accessRulesAction() {
    return {
      name: "get_access_rules",
      description: "Read who may see which part of an EU battery passport and why: the four tiers with their legal basis in Regulation (EU) 2023/1542, what each locked part holds and who may open it, the purposes the regulation names, the registry roles each purpose needs, and where the registry's signed trust list is. Changes nothing. Only annex_guide calls it, to answer the passport assistant's questions about access, legitimate interest, privacy or the law.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: SiteActions.accessRules,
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

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
