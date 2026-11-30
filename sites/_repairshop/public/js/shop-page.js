// A repair shop's page: services and prices, a quote for a Tidewheel battery, and the
// workshop area where staff sign in so the assistant can fetch a repair dossier.
// The site actions call the same methods (App.page).
import { SHOP } from "../shop-config.js";
import { SITE_CONFIG } from "../site-config.js";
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
    this.renderPrices();
    document.getElementById("quote-form").addEventListener("submit", this.onQuote.bind(this));
    document.getElementById("staff-form").addEventListener("submit", this.onSignIn.bind(this));
    document.getElementById("staff-sign-out").addEventListener("click", this.onSignOut.bind(this));
    document.getElementById("staff-demo-sign-in").addEventListener("click", this.onDemoSignIn.bind(this));
    document.getElementById("registry-link").href = `${SITE_CONFIG.origins.registry}/`;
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
      const passport = await this.findPassport(request.passport_id);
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
   */
  async findPassport(passportId) {
    if (!this.tidewheelPassports) {
      const response = await fetch(`${SITE_CONFIG.origins.tidewheel}/data/passports-public.json`, { cache: "no-store" });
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
    const numberOrNull = (value) => (value === "" ? null : Number(value));
    const eventsText = form.elements.events.value.trim();
    const quote = await this.quoteRepair({
      passport_id: form.elements.passport_id.value,
      soh_pct: numberOrNull(form.elements.soh_pct.value),
      weakest_group_capacity_pct: numberOrNull(form.elements.weakest_pct.value),
      negative_event_types: eventsText ? eventsText.split(",").map((text) => text.trim()) : [],
    });
    this.showQuote(quote);
  }

  /**
   * Show a quote, or the reason there is none.
   *
   * :param quote: The quote.
   */
  showQuote(quote) {
    const box = document.getElementById("quote-result");
    box.hidden = false;
    if (!quote.ok) {
      box.replaceChildren(ShopPage.element("p", quote.reason, "form-error"));
      return;
    }
    this.lastQuote = quote;
    const table = document.createElement("table");
    for (const line of quote.lines) {
      const row = document.createElement("tr");
      row.append(ShopPage.element("td", line.item), ShopPage.element("td", ShopPage.euro(line.eur), "amount"));
      table.append(row);
    }
    if (quote.total_eur !== null) {
      const totalRow = document.createElement("tr");
      totalRow.className = "total";
      totalRow.append(ShopPage.element("td", "Total"), ShopPage.element("td", ShopPage.euro(quote.total_eur), "amount"));
      table.append(totalRow);
    }
    box.replaceChildren(
      ShopPage.element("p", quote.summary, "quote-summary"),
      table,
      ShopPage.element("p", `Valid until ${quote.valid_until}. ${quote.work_warranty_months} months' warranty on our work.`, "hint"),
    );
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
    message.textContent = answer.ok ? "" : answer.reason;
  }

  /**
   * Demo only: sign in with the fictional demo staff PIN, so judges need not type it.
   */
  async onDemoSignIn() {
    const message = document.getElementById("staff-message");
    message.textContent = "Signing in with the demo PIN…";
    const answer = await WorkshopSession.signIn(SHOP.demo_pin);
    message.textContent = answer.ok ? "" : answer.reason;
  }

  /**
   * Handle signing out.
   */
  onSignOut() {
    WorkshopSession.signOut();
  }

  /**
   * Show whether workshop staff are signed in.
   *
   * :param session: {signed_in, expires_at}.
   */
  renderSession(session) {
    document.getElementById("staff-form").hidden = session.signed_in;
    document.getElementById("staff-active").hidden = !session.signed_in;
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
      badge.textContent = `Registry credential ${registry.status} on ${registry.revoked_at}: ${registry.reason}`;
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
    ];
    const table = document.getElementById("price-rows");
    table.replaceChildren(...rows.map(([label, amount]) => {
      const row = document.createElement("tr");
      row.append(ShopPage.element("td", label), ShopPage.element("td", ShopPage.euro(amount), "amount"));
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
