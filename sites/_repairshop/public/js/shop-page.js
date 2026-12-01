// A repair shop's page: services and prices, a quote for a Tidewheel battery, and the
// workshop area where staff sign in so the assistant can ask Tidewheel for a repair dossier.
// The site actions call the same methods (App.page).
import { SHOP } from "../shop-config.js";
import { SITE_CONFIG } from "../site-config.js";
import { NetworkBar } from "../vendor/site-chrome/network-bar.js";
import { RepairQuote } from "./repair-quote.js";
import { WorkshopSession } from "./workshop-session.js";

/**
 * The page object: its state, its operations and its rendering.
 */
export class ShopPage {
  /**
   * Start with no quote and an unknown registry status.
   */
  constructor() {
    this.lastQuote = null;
    this.registry = null;
    this.tidewheelPassports = null;
  }

  /**
   * Fill the page, wire its forms and check the registry.
   *
   * :return: A promise that resolves when the page is ready.
   */
  async init() {
    // The links to the other demo sites come first, so they work even if the rest fails.
    NetworkBar.mount(document.getElementById("network-bar"), SITE_CONFIG);
    this.renderPrices();
    document.getElementById("quote-form").addEventListener("submit", this.onQuote.bind(this));
    document.getElementById("staff-form").addEventListener("submit", this.onSignIn.bind(this));
    document.getElementById("staff-sign-out").addEventListener("click", this.onSignOut.bind(this));
    document.getElementById("staff-demo-sign-in").addEventListener("click", this.onDemoSignIn.bind(this));
    document.getElementById("registry-link").href = `${SITE_CONFIG.origins.registry}/`;
    document.getElementById("registry-source-link").href = `${SITE_CONFIG.origins.registry}/`;
    document.getElementById("tidewheel-link").href = `${SITE_CONFIG.origins.tidewheel}/`;
    WorkshopSession.onChange(this.renderSession.bind(this));
    this.renderSession(WorkshopSession.summary());
    this.registry = await WorkshopSession.registryStatus();
    this.renderRegistry();
  }

  /**
   * The page's state for the assistant. It never contains the staff token.
   *
   * :return: The state.
   */
  getState() {
    return {
      today: new Date().toISOString().slice(0, 10),
      shop: { name: SHOP.name, address: SHOP.address, hours: SHOP.hours, tagline: SHOP.tagline },
      prices_eur: SHOP.pricing,
      cell_prices_eur: SHOP.cell_prices_eur,
      models_with_price_list: RepairQuote.modelKeys(),
      registry_status: this.registry,
      workshop: WorkshopSession.summary(),
      last_quote_on_page: this.lastQuote,
      page_facts: {
        tidewheel_passports: `${SITE_CONFIG.origins.tidewheel}/`,
        registry: `${SITE_CONFIG.origins.registry}/`,
        booking: `Repairs are booked in person at ${SHOP.address}, ${SHOP.hours}.`,
      },
    };
  }

  /**
   * Quote a repair through the shop's rules, finding the model from a passport id if given.
   *
   * :param request: {passport_id, model, soh_pct, weakest_group_capacity_pct, negative_event_types}.
   * :return: A promise of the quote, or {ok: false, reason, field}.
   */
  async quoteRepair(request) {
    let model = request.model;
    let passportId = null;
    if (request.passport_id) {
      let passport;
      try {
        passport = await this.findPassport(request.passport_id);
      } catch (error) {
        console.error("Tidewheel's passport list could not be read", error);
        return { ok: false, field: "passport_id", reason: "Tidewheel's passport list could not be reached, so the battery model is unknown. Try again in a moment." };
      }
      if (!passport) {
        return { ok: false, field: "passport_id", reason: `Tidewheel has no public passport "${request.passport_id}".` };
      }
      model = passport.model;
      passportId = passport.passport_id;
    }
    if (!model) {
      return { ok: false, field: "passport_id", reason: "Give the battery's passport id or its model." };
    }
    const quote = RepairQuote.quote({ ...request, model: model });
    return quote.ok ? { ...quote, passport_id: passportId } : quote;
  }

  /**
   * Find a battery in Tidewheel's public passport file, which any site may read.
   *
   * :param passportId: The passport id.
   * :return: A promise of the battery's public entry, or null.
   * :raises Error: When Tidewheel's passport file cannot be read.
   */
  async findPassport(passportId) {
    if (!this.tidewheelPassports) {
      const response = await fetch(`${SITE_CONFIG.origins.tidewheel}/data/passports-public.json`, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`passports-public.json answered ${response.status}`);
      }
      this.tidewheelPassports = await response.json();
    }
    const wantedId = String(passportId).trim().toUpperCase();
    return this.tidewheelPassports.batteries.find((battery) => battery.passport_id === wantedId) || null;
  }

  /**
   * Handle the quote form.
   *
   * :param event: The submit event.
   */
  async onQuote(event) {
    event.preventDefault();
    const form = event.target;
    if (!form.elements.passport_id.value.trim()) {
      this.showQuote({ ok: false, field: "passport_id", reason: "Enter the battery's passport ID." });
      return;
    }
    const numberOrNull = (value) => (value === "" ? null : Number(value));
    const quote = await this.quoteRepair({
      passport_id: form.elements.passport_id.value,
      soh_pct: numberOrNull(form.elements.soh_pct.value),
      weakest_group_capacity_pct: numberOrNull(form.elements.weakest_pct.value),
      negative_event_types: [...form.querySelectorAll("input[name=events]:checked")].map((checkbox) => checkbox.value),
    });
    this.showQuote(quote);
  }

  /**
   * Show a quote as a receipt card, or the reason there is none.
   *
   * :param quote: The quote.
   */
  showQuote(quote) {
    const box = document.getElementById("quote-result");
    // The assistant reads lastQuote as the quote shown on the page, so an error clears it.
    this.lastQuote = quote.ok ? quote : null;
    if (!quote.ok) {
      box.replaceChildren(ShopPage.element("p", quote.reason, "form-error"));
      return;
    }
    box.replaceChildren(ShopPage.receipt(quote));
  }

  /**
   * Make the receipt card for a quote: the shop's name and the battery, the summary, the
   * lines with their prices and the total, then how long the quote is valid, the warranty
   * and how to book the repair.
   *
   * :param quote: A quote with ok true.
   * :return: The card.
   */
  static receipt(quote) {
    const card = ShopPage.element("article", "", "receipt");
    card.setAttribute("aria-labelledby", "receipt-title");
    const title = ShopPage.element("h3", quote.shop, "receipt-title");
    title.id = "receipt-title";
    // Each part of the line stays whole when the line wraps, such as "Coastline 500".
    const facts = ["Repair quote", quote.passport_id, SHOP.model_cells[quote.model]?.name].filter(Boolean);
    const head = ShopPage.element("header", "", "receipt-head");
    head.append(title, ShopPage.element("p", facts.map((fact) => fact.replaceAll(" ", "\u00a0")).join(" · "), "receipt-meta"));
    card.append(
      head,
      ShopPage.element("p", quote.summary, "quote-summary"),
      ShopPage.receiptLines(quote),
      ShopPage.receiptTerms(quote),
    );
    return card;
  }

  /**
   * Make the table of a quote's lines, with a total row when the lines add up. A quote
   * without health values has no total: its lines are the options to choose from.
   *
   * :param quote: A quote with ok true.
   * :return: The table.
   */
  static receiptLines(quote) {
    const hasTotal = quote.total_eur !== null;
    const table = ShopPage.element("table", "", "receipt-lines");
    const headRow = document.createElement("tr");
    headRow.append(ShopPage.headerCell(hasTotal ? "Item" : "Option", "col"), ShopPage.headerCell("Price", "col", "amount"));
    const head = document.createElement("thead");
    head.append(headRow);
    const body = document.createElement("tbody");
    for (const line of quote.lines) {
      const row = document.createElement("tr");
      row.append(ShopPage.textCell(line.item), ShopPage.element("td", ShopPage.euro(line.eur), "amount"));
      body.append(row);
    }
    table.append(ShopPage.element("caption", hasTotal ? "Quote lines" : "Price of each option", "visually-hidden"), head, body);
    if (hasTotal) {
      const totalRow = document.createElement("tr");
      totalRow.className = "total";
      totalRow.append(ShopPage.headerCell("Total", "row"), ShopPage.element("td", ShopPage.euro(quote.total_eur), "amount"));
      const foot = document.createElement("tfoot");
      foot.append(totalRow);
      table.append(foot);
    }
    return table;
  }

  /**
   * Make the list of a quote's terms: how long it is valid, the warranty on the work and
   * where to book the repair.
   *
   * :param quote: A quote with ok true.
   * :return: The description list.
   */
  static receiptTerms(quote) {
    const terms = [
      ["Valid until", ShopPage.formatDay(quote.valid_until)],
      ["Warranty", `${quote.work_warranty_months} months on our work`],
      ["Booking", `In person at ${SHOP.address}, ${SHOP.hours}`],
    ];
    const list = ShopPage.element("dl", "", "receipt-terms");
    for (const [label, value] of terms) {
      const row = document.createElement("div");
      row.append(ShopPage.element("dt", label), ShopPage.element("dd", value));
      list.append(row);
    }
    return list;
  }

  /**
   * Handle the staff sign-in form.
   *
   * :param event: The submit event.
   */
  async onSignIn(event) {
    event.preventDefault();
    const pinInput = document.getElementById("staff-pin");
    const message = document.getElementById("staff-message");
    message.textContent = "Signing in…";
    const answer = await WorkshopSession.signIn(pinInput.value);
    pinInput.value = "";
    ShopPage.showSignInResult(answer);
  }

  /**
   * Demo only: sign in with the fictional demo staff PIN, so judges need not type it.
   */
  async onDemoSignIn() {
    document.getElementById("staff-message").textContent = "Signing in with the demo PIN…";
    ShopPage.showSignInResult(await WorkshopSession.signIn(SHOP.demo_pin));
  }

  /**
   * Show the result of a sign-in. Signing in hides the control that had focus, so focus
   * moves to the Sign out button.
   *
   * :param answer: The result of WorkshopSession.signIn.
   */
  static showSignInResult(answer) {
    document.getElementById("staff-message").textContent = answer.ok ? "" : answer.reason;
    if (answer.ok) {
      document.getElementById("staff-sign-out").focus();
    }
  }

  /**
   * Sign out. The Sign out button is then hidden, so focus moves to the PIN field.
   */
  onSignOut() {
    WorkshopSession.signOut();
    document.getElementById("staff-pin").focus();
  }

  /**
   * Show whether workshop staff are signed in.
   *
   * :param session: {signed_in, expires_at}.
   */
  renderSession(session) {
    document.getElementById("staff-form").hidden = session.signed_in;
    document.getElementById("staff-active").hidden = !session.signed_in;
    document.getElementById("staff-demo").hidden = session.signed_in;
    if (session.signed_in) {
      document.getElementById("staff-expiry").textContent = new Date(session.expires_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    }
  }

  /**
   * Show the shop's registry status.
   */
  renderRegistry() {
    const badge = document.getElementById("registry-status");
    const registry = this.registry;
    if (!registry?.listed) {
      badge.textContent = registry?.reason || "Registry status unknown";
      badge.className = "registry-badge bad";
      return;
    }
    if (registry.status === "active") {
      badge.textContent = `Registered repairer · ${registry.certificate}`;
      badge.className = "registry-badge ok";
    } else {
      const when = registry.revoked_at ? ` on ${ShopPage.formatDay(registry.revoked_at)}` : "";
      const why = registry.reason ? ` because ${registry.reason}` : "";
      badge.textContent = `Registry credential ${registry.status}${when}${why}.`;
      badge.className = "registry-badge bad";
    }
  }

  /**
   * Fill the price list.
   */
  renderPrices() {
    const pricing = SHOP.pricing;
    const rows = [
      ["Diagnosis or safety inspection", pricing.diagnosis_eur],
      ["Labour to replace one cell group", pricing.labour_per_group_eur],
      ["Labour for a full re-cell", pricing.labour_full_recell_eur],
      ["Battery management system replacement", pricing.bms_replacement_eur],
      ...Object.values(SHOP.model_cells).map((cells) => [`${cells.name} cell (${cells.cell_part}), each`, SHOP.cell_prices_eur[cells.cell_part]]),
    ];
    const table = document.getElementById("price-rows");
    table.replaceChildren(...rows.map(([label, amount]) => {
      const row = document.createElement("tr");
      row.append(ShopPage.textCell(label), ShopPage.element("td", ShopPage.euro(amount), "amount"));
      return row;
    }));
    document.getElementById("warranty").textContent = `${pricing.work_warranty_months} months`;
  }

  /**
   * Format euros.
   *
   * :param amount: The amount.
   * :return: The text.
   */
  static euro(amount) {
    return `€${amount.toFixed(2)}`;
  }

  /**
   * Format a date for people, such as "20 Nov 2026", as the café's trust panel does.
   *
   * :param isoText: An ISO date, such as "2026-11-20", or an ISO time.
   * :return: The text.
   */
  static formatDay(isoText) {
    return new Date(isoText).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  }

  /**
   * Make a table cell with text. A part number in it, such as TW-CELL-18650-35, stays on
   * one line, so a narrow screen does not split it at a hyphen.
   *
   * :param text: The text.
   * :return: The cell.
   */
  static textCell(text) {
    const cell = document.createElement("td");
    for (const piece of String(text).split(/(TW-[A-Z0-9-]+)/)) {
      if (/^TW-[A-Z0-9-]+$/.test(piece)) {
        cell.append(ShopPage.element("span", piece, "part-number"));
      } else if (piece) {
        cell.append(piece);
      }
    }
    return cell;
  }

  /**
   * Make a table header cell.
   *
   * :param text: The text.
   * :param scope: "col" or "row".
   * :param className: The class.
   * :return: The cell.
   */
  static headerCell(text, scope, className = "") {
    const cell = ShopPage.element("th", text, className);
    cell.scope = scope;
    return cell;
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
      App.page = new ShopPage();
      App.ready = App.page.init().then(() => App.page);
    }
    return App.ready;
  }
}

if (typeof document !== "undefined" && document.getElementById("quote-form")) {
  App.start().catch((error) => console.error("The shop page could not start", error));
}
