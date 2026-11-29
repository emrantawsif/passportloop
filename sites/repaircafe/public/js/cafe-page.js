// The Marrow Point Repair Café's advisor page: a trust panel from the registry's signed
// list, the comparison of the owner's options, and a hash-chained log of the owner's
// decisions. The site actions call the same methods (App.page).
import { SITE_CONFIG } from "../site-config.js";
import { AccessLog, CanonicalJson, PassportCrypto, TrustList } from "../vendor/access-gate/index.js";
import { OptionsEngine } from "./options-engine.js";

/**
 * The page object: its state, its operations and its rendering.
 */
export class CafePage {
  /**
   * Where the owner's decisions are kept in this browser.
   */
  static DECISIONS_KEY = "repaircafe.decisions.v1";

  /**
   * Start with no comparison.
   */
  constructor() {
    this.registry = null;
    this.comparison = null;
    this.comparisonDigest = null;
    this.decisions = CafePage.loadDecisions();
  }

  /**
   * Fill the trust panel and the decision log.
   *
   * :return: A promise that resolves when the page is ready.
   */
  async init() {
    document.getElementById("tidewheel-link").href = `${SITE_CONFIG.origins.tidewheel}/`;
    document.getElementById("registry-link").href = `${SITE_CONFIG.origins.registry}/`;
    this.registry = await this.readRegistry();
    this.renderTrustPanel();
    this.renderDecisions();
  }

  /**
   * The page's state for the assistant.
   *
   * :return: The state.
   */
  getState() {
    return {
      today: new Date().toISOString().slice(0, 10),
      registry: this.registry,
      comparison_on_page: this.comparison,
      decisions: this.decisions.slice(-5).map((record) => ({ ...record.entry, hash: record.hash })),
      page_facts: {
        tidewheel_passports: `${SITE_CONFIG.origins.tidewheel}/`,
        quayside_volt_repair: `${SITE_CONFIG.origins.quayside}/`,
        cellbarrow_fix_it: `${SITE_CONFIG.origins.cellbarrow}/`,
        registry: `${SITE_CONFIG.origins.registry}/`,
        cafe_hours: "Repair Café evenings: every Thursday 18:00–21:00, Marrow Point library (fictional).",
      },
    };
  }

  /**
   * Read and verify the registry's signed trust list.
   *
   * :return: A promise of {verified, valid_until, operators} or {verified: false, reason}.
   */
  async readRegistry() {
    try {
      const response = await fetch(SITE_CONFIG.registry_trust_list_url, { cache: "no-store" });
      const signedList = await response.json();
      const verification = await TrustList.verify(signedList, SITE_CONFIG.registry_public_jwk, new Date());
      if (!verification.ok) {
        return { verified: false, reason: verification.reason };
      }
      return {
        verified: true,
        valid_until: verification.list.valid_until,
        operators: verification.list.operators.map((entry) => ({
          name: entry.name,
          origin: entry.origin,
          roles: entry.roles,
          status: entry.status,
          certificate: entry.certificate,
          revoked_at: entry.revoked_at || null,
          reason: entry.reason || null,
        })),
      };
    } catch (error) {
      return { verified: false, reason: `The registry could not be reached: ${error.message}` };
    }
  }

  /**
   * Check one repairer's registration, by name or by site address.
   *
   * :param nameOrOrigin: The shop's name or its site address.
   * :return: A promise of the entry, or {listed: false, reason}.
   */
  async checkRepairer(nameOrOrigin) {
    this.registry = await this.readRegistry();
    this.renderTrustPanel();
    if (!this.registry.verified) {
      return { listed: false, reason: this.registry.reason };
    }
    const wanted = String(nameOrOrigin).trim().toLowerCase();
    const entry = this.registry.operators.find((operatorEntry) => operatorEntry.name.toLowerCase() === wanted || operatorEntry.origin.toLowerCase() === wanted.replace(/\/$/, ""));
    if (!entry) {
      return { listed: false, reason: `${nameOrOrigin} is not in the registry of operators with a legitimate interest.` };
    }
    return { listed: true, checked_against: "the registry's signed trust list, verified in this browser", ...entry };
  }

  /**
   * Compare the owner's options and show the table on the page.
   *
   * :param input: The comparison input (see OptionsEngine.compare).
   * :return: A promise of the comparison, or {ok: false, reason, field}.
   */
  async compareOptions(input) {
    const comparison = OptionsEngine.compare(input, new Date());
    if (!comparison.ok) {
      return comparison;
    }
    this.comparison = comparison;
    this.comparisonDigest = await PassportCrypto.sha256Hex(CanonicalJson.stringify(comparison));
    this.renderComparison();
    return { ...comparison, comparison_sha256: this.comparisonDigest };
  }

  /**
   * Check a decision without recording it, for the confirmation dialog.
   *
   * :param args: {passport_id, option_id}.
   * :return: {ok: true, option} or {ok: false, reason}.
   */
  checkDecision(args) {
    if (!this.comparison) {
      return { ok: false, reason: "There is no comparison on this page yet. Compare the options first." };
    }
    if (this.comparison.passport_id && args.passport_id !== this.comparison.passport_id) {
      return { ok: false, reason: `The comparison on this page is for ${this.comparison.passport_id}, not ${args.passport_id}.` };
    }
    const option = this.comparison.options.find((candidate) => candidate.id === args.option_id);
    if (!option) {
      return { ok: false, reason: `"${args.option_id}" is not one of the options on this page: ${this.comparison.options.map((candidate) => candidate.id).join(", ")}.` };
    }
    return { ok: true, option: option };
  }

  /**
   * Record the owner's decision with a receipt, in a hash-chained log in this browser.
   *
   * :param args: {passport_id, option_id, note}.
   * :return: A promise of {ok: true, receipt} or {ok: false, reason}.
   */
  async recordDecision(args) {
    const check = this.checkDecision(args);
    if (!check.ok) {
      return check;
    }
    const entry = {
      decision_id: `dec-${(await PassportCrypto.sha256Hex(`${args.passport_id}|${args.option_id}|${Date.now()}`)).slice(0, 12)}`,
      passport_id: args.passport_id,
      option_id: check.option.id,
      option_title: check.option.title,
      cost_eur: check.option.cost_eur,
      note: args.note || "",
      comparison_sha256: this.comparisonDigest,
      decided_at: new Date().toISOString(),
      decided_by: "the battery's owner, on the Repair Café page",
    };
    const record = await AccessLog.nextRecord(this.decisions, entry);
    this.decisions.push(record);
    CafePage.saveDecisions(this.decisions);
    this.renderDecisions();
    return { ok: true, receipt: { ...entry, hash: record.hash, previous_hash: record.previous_hash } };
  }

  /**
   * Show the registry's operators.
   */
  renderTrustPanel() {
    const list = document.getElementById("trust-list");
    const status = document.getElementById("trust-status");
    if (!this.registry?.verified) {
      status.textContent = this.registry?.reason || "Registry unavailable.";
      status.className = "trust-status bad";
      list.replaceChildren();
      return;
    }
    status.textContent = `Signed list verified in your browser · valid until ${new Date(this.registry.valid_until).toLocaleDateString("en-GB")}`;
    status.className = "trust-status ok";
    list.replaceChildren(...this.registry.operators.map((entry) => {
      const item = document.createElement("li");
      item.className = entry.status === "active" ? "ok" : "bad";
      item.textContent = entry.status === "active"
        ? `${entry.name}: registered ${entry.roles.join(", ")} (${entry.certificate})`
        : `${entry.name}: credential ${entry.status} on ${entry.revoked_at}, ${entry.reason}`;
      return item;
    }));
  }

  /**
   * Show the comparison table.
   */
  renderComparison() {
    const box = document.getElementById("comparison");
    box.hidden = false;
    const comparison = this.comparison;
    document.getElementById("comparison-title").textContent = `Options for ${comparison.model_name || "your battery"}${comparison.passport_id ? ` (${comparison.passport_id})` : ""}`;
    const body = document.getElementById("comparison-rows");
    body.replaceChildren(...comparison.options.map((option) => {
      const row = document.createElement("tr");
      const titleCell = document.createElement("th");
      titleCell.scope = "row";
      titleCell.textContent = option.title;
      if (option.best_value) {
        titleCell.append(CafePage.tag("best value per year", "tag-value"));
      }
      if (option.lowest_co2) {
        titleCell.append(CafePage.tag("lowest CO₂", "tag-co2"));
      }
      for (const flag of option.flags) {
        titleCell.append(CafePage.element("span", flag, "flag"));
      }
      row.append(
        titleCell,
        CafePage.element("td", `€${option.cost_eur}`),
        CafePage.element("td", `${option.range_km_now} km`),
        CafePage.element("td", option.useful_years_estimate == null ? "n/a" : `${option.useful_years_estimate} yrs`),
        CafePage.element("td", option.cost_per_useful_year_eur == null ? "n/a" : `€${option.cost_per_useful_year_eur}`),
        CafePage.element("td", `${option.extra_co2_kg} kg`),
      );
      return row;
    }));
    document.getElementById("comparison-notes").replaceChildren(...comparison.notes.map((note) => CafePage.element("li", note)));
  }

  /**
   * Show the decision log.
   */
  renderDecisions() {
    const list = document.getElementById("decision-log");
    const section = document.getElementById("decisions");
    section.hidden = this.decisions.length === 0;
    list.replaceChildren(...this.decisions.slice(-5).reverse().map((record) => {
      const item = document.createElement("li");
      item.append(
        CafePage.element("strong", `${record.entry.passport_id}: ${record.entry.option_title}`),
        CafePage.element("span", ` · ${new Date(record.entry.decided_at).toLocaleString("en-GB")} · receipt ${record.entry.decision_id} · hash ${record.hash.slice(0, 16)}…`, "receipt-line"),
      );
      return item;
    }));
  }

  /**
   * Read the decision log from this browser.
   *
   * :return: The records.
   */
  static loadDecisions() {
    try {
      return JSON.parse(localStorage.getItem(CafePage.DECISIONS_KEY) || "[]");
    } catch {
      return [];
    }
  }

  /**
   * Save the decision log in this browser.
   *
   * :param records: The records.
   */
  static saveDecisions(records) {
    try {
      localStorage.setItem(CafePage.DECISIONS_KEY, JSON.stringify(records));
    } catch {
      // The receipt is still returned; it just will not survive a reload.
    }
  }

  /**
   * Make a small tag.
   *
   * :param text: Its text.
   * :param className: Its class.
   * :return: The element.
   */
  static tag(text, className) {
    return CafePage.element("span", text, `tag ${className}`);
  }

  /**
   * Make an element with text and an optional class.
   *
   * :param tag: The tag.
   * :param text: The text.
   * :param className: The class.
   * :return: The element.
   */
  static element(tag, text, className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) {
      element.className = className;
    }
    return element;
  }
}

/**
 * Holds the one page object, so the site actions use the same state as the page.
 */
export class App {
  /**
   * The page object, once started.
   */
  static page = null;

  /**
   * The promise of the started page.
   */
  static ready = null;

  /**
   * Start the page once.
   *
   * :return: A promise of the page object.
   */
  static start() {
    if (!App.ready) {
      App.page = new CafePage();
      App.ready = App.page.init().then(() => App.page);
    }
    return App.ready;
  }
}

if (typeof document !== "undefined" && document.getElementById("trust-list")) {
  App.start().catch((error) => console.error("The Repair Café page could not start", error));
}
