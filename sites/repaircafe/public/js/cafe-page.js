// The Marrow Point Repair Café's advisor page: a trust panel from the registry's signed
// list, the comparison of the owner's options, a hash-chained log of the owner's
// decisions, and the four steps above the chat, which show how far the advisor has got.
// The site actions call the same methods (App.page).
import { SITE_CONFIG } from "../site-config.js";
import { NetworkBar } from "../vendor/site-chrome/network-bar.js";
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
   * The link after the quotes step's line once the comparison is on the page.
   */
  static COMPARISON_LINK = { href: "#comparison", text: "See the comparison" };

  /**
   * Start with no comparison.
   */
  constructor() {
    this.registry = null;
    this.comparison = null;
    this.comparisonDigest = null;
    this.decisions = CafePage.loadDecisions();
    this.decisionChain = null;
    // The battery whose decision the choice step shows, once the owner has recorded one.
    this.recordedPassportId = null;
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
    this.decisionChain = await AccessLog.verifyChain(this.decisions);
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
        cafe_hours: "Repair evenings: every Thursday, 18:00–21:00, at Marrow Point library.",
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
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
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
      console.error("The registry's list could not be read", error);
      return { verified: false, reason: "The registry could not be reached. Reload the page to try again." };
    }
  }

  /**
   * Check one repairer's registration, by name or by site address. Until a comparison is
   * on the page, the quotes step shows the check.
   *
   * :param nameOrOrigin: The shop's name or its site address.
   * :return: A promise of the entry, {listed: false, reason} when the shop is not in the
   *     list, or {ok: false, reason} when the list could not be verified.
   */
  async checkRepairer(nameOrOrigin) {
    if (CafePage.stepState("step-quotes") !== "done") {
      CafePage.markStep("step-quotes", "current", `Checking ${nameOrOrigin} in the registry`);
    }
    this.registry = await this.readRegistry();
    this.renderTrustPanel();
    const entry = this.registry.verified ? this.findOperator(nameOrOrigin) : undefined;
    // Once the check is over, the step says so, unless a comparison finished meanwhile.
    if (CafePage.stepState("step-quotes") === "current") {
      CafePage.markStep("step-quotes", "current", this.registry.verified ? `Checked ${entry ? entry.name : nameOrOrigin} in the registry` : `Could not check ${nameOrOrigin} in the registry`);
    }
    if (!this.registry.verified) {
      return { ok: false, reason: this.registry.reason };
    }
    if (!entry) {
      const names = this.registry.operators.map((operatorEntry) => operatorEntry.name).join(", ");
      return { listed: false, reason: `"${nameOrOrigin}" matches no shop in the registry by exact name or site address. The registry lists ${names}.` };
    }
    return { listed: true, checked_against: "the registry's signed trust list, verified in this browser", ...entry };
  }

  /**
   * Find a shop in the verified registry list by its exact name or its site address.
   *
   * :param nameOrOrigin: The shop's name or its site address.
   * :return: The list entry, or undefined when the shop is not in the list.
   */
  findOperator(nameOrOrigin) {
    const wanted = String(nameOrOrigin).trim().toLowerCase();
    const wantedOrigin = URL.canParse(wanted) ? new URL(wanted).origin : null;
    return this.registry.operators.find((operatorEntry) => operatorEntry.name.toLowerCase() === wanted || operatorEntry.origin.toLowerCase() === wantedOrigin);
  }

  /**
   * A shop's status in the verified registry list.
   *
   * :param shopName: The shop's name, as its quote gives it.
   * :return: The list's status, such as "active" or "revoked", "not_registered" when the
   *     shop is not in the list, or "unknown" when the list could not be verified.
   */
  registryStatus(shopName) {
    if (!this.registry.verified) {
      return "unknown";
    }
    return this.findOperator(shopName)?.status || "not_registered";
  }

  /**
   * Compare the owner's options and show the table on the page. Each quote's registry
   * status is read from the registry's verified list. A status in the input is ignored.
   *
   * :param input: The comparison input (see OptionsEngine.compare).
   * :return: A promise of the comparison, or {ok: false, reason, field}.
   */
  async compareOptions(input) {
    this.registry = await this.readRegistry();
    this.renderTrustPanel();
    const quotes = (input.quotes || []).map((quote) => ({ ...quote, registry_status: this.registryStatus(quote.shop) }));
    const comparison = OptionsEngine.compare({ ...input, quotes: quotes }, new Date());
    if (!comparison.ok) {
      return comparison;
    }
    this.comparison = comparison;
    this.comparisonDigest = await PassportCrypto.sha256Hex(CanonicalJson.stringify(comparison));
    this.renderComparison();
    this.markComparisonSteps(input.soh_pct);
    return { ...comparison, comparison_sha256: this.comparisonDigest };
  }

  /**
   * Mark the passport, health and quotes steps done once a comparison is on the page. A
   * comparison of another battery than the one whose decision the choice step shows
   * clears that step, as its decision is still to be made.
   *
   * :param stateOfHealth: The state of health the comparison used, or undefined.
   */
  markComparisonSteps(stateOfHealth) {
    const comparison = this.comparison;
    CafePage.markStep("step-passport", "done", CafePage.batteryLine(comparison.model_name, comparison.passport_id));
    if (stateOfHealth != null) {
      CafePage.markStep("step-health", "done", `State of health ${stateOfHealth} %`);
    }
    const repairs = comparison.options.filter((option) => option.id.startsWith("repair:"));
    const warned = repairs.filter((option) => option.flags.length > 0);
    CafePage.markStep("step-quotes", "done", CafePage.quotesSummary(repairs.length, warned.length), CafePage.COMPARISON_LINK);
    if (this.recordedPassportId !== comparison.passport_id) {
      CafePage.markStep("step-choice", null);
    }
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
      warnings: check.option.flags,
      note: args.note || "",
      comparison_sha256: this.comparisonDigest,
      decided_at: new Date().toISOString(),
      decided_by: "the battery's owner, on the Repair Café page",
    };
    const record = await AccessLog.append(this.decisions, entry);
    CafePage.saveDecisions(this.decisions);
    this.renderDecisions();
    this.recordedPassportId = entry.passport_id;
    CafePage.markStep("step-choice", "done", `Recorded: ${entry.option_title}`);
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
    status.textContent = `Signature verified in your browser. Valid until ${CafePage.formatDate(this.registry.valid_until)}.`;
    status.className = "trust-status ok";
    list.replaceChildren(...this.registry.operators.map((entry) => {
      const item = document.createElement("li");
      item.className = entry.status === "active" ? "ok" : "bad";
      if (entry.status === "active") {
        item.textContent = `${entry.name}: registered ${entry.roles.join(", ")}, certificate ${entry.certificate}`;
      } else {
        const when = entry.revoked_at ? ` on ${CafePage.formatDate(entry.revoked_at)}` : "";
        const why = entry.reason ? ` because ${entry.reason}` : "";
        item.textContent = `${entry.name}: registry credential ${entry.status}${when}${why}.`;
      }
      return item;
    }));
  }

  /**
   * Show the comparison table. On a phone each row is a card, so each figure's cell also
   * carries its column's name, read from the table's header.
   */
  renderComparison() {
    const box = document.getElementById("comparison");
    box.hidden = false;
    const comparison = this.comparison;
    document.getElementById("comparison-title").textContent = `Options for ${comparison.model_name || "your battery"}${comparison.passport_id ? ` (${comparison.passport_id})` : ""}`;
    const columnNames = Array.from(box.querySelectorAll("thead th"), (headerCell) => headerCell.textContent.trim());
    const body = document.getElementById("comparison-rows");
    body.replaceChildren(...comparison.options.map((option) => {
      // The roles keep the table's meaning for screen readers when the phone layout
      // displays the rows as cards.
      const row = document.createElement("tr");
      row.setAttribute("role", "row");
      const titleCell = document.createElement("th");
      titleCell.scope = "row";
      titleCell.setAttribute("role", "rowheader");
      titleCell.textContent = option.title;
      // A space before each tag separates the words for screen readers, and a tag that
      // wraps to the next line starts in line with the title.
      if (option.best_value) {
        titleCell.append(" ", CafePage.tag("best value per year", "tag-value"));
      }
      if (option.less_co2_than_new) {
        titleCell.append(" ", CafePage.tag("less CO₂ than new", "tag-co2"));
      }
      for (const flag of option.flags) {
        titleCell.append(CafePage.element("span", flag, "flag"));
      }
      if (option.warranty_months != null) {
        const validUntil = Date.parse(option.quote_valid_until);
        const validity = Number.isFinite(validUntil) ? `, quote valid until ${CafePage.formatDate(validUntil)}` : "";
        titleCell.append(CafePage.element("span", `${option.warranty_months}-month warranty on the work${validity}`, "option-info"));
      }
      if (option.info) {
        titleCell.append(CafePage.element("span", option.info, "option-info"));
      }
      const figures = [
        CafePage.euros(option.cost_eur),
        `${option.range_km_now} km`,
        option.useful_years_estimate == null ? "n/a" : `${option.useful_years_estimate} yrs`,
        option.cost_per_useful_year_eur == null ? "n/a" : `€${option.cost_per_useful_year_eur}`,
        `${option.extra_co2_kg} kg`,
      ];
      row.append(titleCell, ...figures.map((figure, index) => CafePage.figureCell(figure, columnNames[index + 1])));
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
    const chainWarning = document.getElementById("decision-chain");
    if (chainWarning) {
      chainWarning.hidden = this.decisionChain?.ok !== false;
      chainWarning.textContent = chainWarning.hidden ? "" : `This log was changed outside this page. ${this.decisionChain.reason}`;
    }
    list.replaceChildren(...this.decisions.slice(-5).reverse().map((record) => {
      const item = document.createElement("li");
      item.append(
        CafePage.element("strong", `${record.entry.passport_id}: ${record.entry.option_title}`),
        CafePage.element("span", ` · ${new Date(record.entry.decided_at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} · receipt ${record.entry.decision_id} · hash ${record.hash.slice(0, 16)}…`, "receipt-line"),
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
   * Show how far the advisor has got in one of the four steps above the chat: the step's
   * state and a line under it, with an optional link after the line.
   *
   * :param stepId: The step's id, such as "step-quotes".
   * :param state: "current" or "done", or null to clear the step.
   * :param detailText: The line under the step, as text or an element, or "" for none.
   * :param link: The link after the line, as {href, text}, or null for none.
   */
  static markStep(stepId, state, detailText = "", link = null) {
    const step = document.getElementById(stepId);
    const detail = step ? step.querySelector(".step-detail") : null;
    if (!detail) {
      return;
    }
    if (state) {
      step.dataset.state = state;
    } else {
      delete step.dataset.state;
    }
    detail.replaceChildren(...(detailText ? [detailText] : []));
    if (link) {
      const anchor = CafePage.element("a", link.text);
      anchor.href = link.href;
      detail.append(" ", anchor);
    }
  }

  /**
   * Read a step's state.
   *
   * :param stepId: The step's id, such as "step-quotes".
   * :return: "current", "done", or undefined when the step has none or is not on the page.
   */
  static stepState(stepId) {
    return document.getElementById(stepId)?.dataset.state;
  }

  /**
   * Make the passport step's line, such as "Tidewheel Coastline 500, TW-LMT-000123". The
   * passport id stays on one line, so a narrow step never breaks it at a hyphen.
   *
   * :param modelName: The battery's model name, or null.
   * :param passportId: The battery's passport id, or null.
   * :return: A span with the line, or "" when neither is known.
   */
  static batteryLine(modelName, passportId) {
    if (!modelName && !passportId) {
      return "";
    }
    const line = document.createElement("span");
    if (modelName) {
      line.append(passportId ? `${modelName}, ` : modelName);
    }
    if (passportId) {
      line.append(CafePage.element("span", passportId, "step-id"));
    }
    return line;
  }

  /**
   * Sum up the shops' quotes in a comparison, such as "2 quotes compared, 1 with a warning."
   *
   * :param quoteCount: The number of repair options in the comparison.
   * :param warnedCount: How many of them carry a warning.
   * :return: The text.
   */
  static quotesSummary(quoteCount, warnedCount) {
    if (quoteCount === 0) {
      return "No repair quotes compared.";
    }
    const quotes = quoteCount === 1 ? "1 quote" : `${quoteCount} quotes`;
    return `${quotes} compared, ${warnedCount === 0 ? "none" : warnedCount} with a warning.`;
  }

  /**
   * Make one figure's cell in the comparison table, with its column's name for the phone
   * layout, which shows the name before the figure.
   *
   * :param text: The figure.
   * :param columnName: The name of the cell's column, or undefined.
   * :return: The td element.
   */
  static figureCell(text, columnName) {
    const cell = CafePage.element("td", text);
    cell.setAttribute("role", "cell");
    if (columnName) {
      cell.dataset.label = columnName;
    }
    return cell;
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

  /**
   * Format a date as, for example, 20 Nov 2026. UTC keeps a date-only value such as
   * 2026-11-20 on its own day in every time zone.
   *
   * :param value: An ISO date or date-time.
   * :return: The text.
   */
  static formatDate(value) {
    return new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  }

  /**
   * Format an amount in euros, with cents only when it has them, such as €86 or €91.60.
   *
   * :param amount: The amount.
   * :return: The text.
   */
  static euros(amount) {
    return Number.isInteger(amount) ? `€${amount}` : `€${amount.toFixed(2)}`;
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
  // The links to the other demo sites come first, so they show even if the rest fails.
  NetworkBar.mount(document.getElementById("network-bar"), SITE_CONFIG);
  App.start().catch((error) => console.error("The Repair Café page could not start", error));
}
