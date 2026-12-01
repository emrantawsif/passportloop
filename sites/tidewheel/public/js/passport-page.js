// Tidewheel's passport page: look up a battery passport, read its public part, and let the
// owner unlock their battery's health with the owner code from the card that came with the
// battery. The site actions call the same methods as the page's own forms (App.page).
import { PassportStore } from "./passport-store.js";
import { SITE_CONFIG } from "../site-config.js";
import { DEMO_OWNER_CODES } from "./demo-codes.js";
import { NetworkBar } from "../vendor/site-chrome/network-bar.js";

/**
 * The page object: its state, its operations and its rendering.
 */
export class PassportPage {
  /**
   * Each Article 14(2) purpose in plain words, for the line under the unlocked health data.
   */
  static PURPOSE_TEXT = {
    residual_value_assessment: "checking what the battery is still worth and how long it will last",
    reuse_repurposing_remanufacturing: "preparing the battery for re-use, repurposing or remanufacturing",
    energy_market: "offering the battery to an aggregator that pools batteries to trade electricity",
  };

  /**
   * The badge at the top of each locked part's card, by the tier the part belongs to.
   */
  static TIER_BADGES = {
    legitimate_interest_model: { text: "Registered operators", className: "tier-operators" },
    individual: { text: "Owner", className: "tier-owner" },
    authority: { text: "Authorities only", className: "tier-authority" },
  };

  /**
   * The word shown next to a health meter for each of its bands. The low and high
   * attributes of the meters in index.html set where the bands start.
   */
  static HEALTH_BANDS = {
    good: { text: "Good", className: "band-good" },
    worn: { text: "Worn but usable", className: "band-worn" },
    weak: { text: "Weak", className: "band-weak" },
  };

  /**
   * Start with no passport selected.
   */
  constructor() {
    this.selectedId = null;
    this.publicRelease = null;
    this.unlockedHealth = {};
  }

  /**
   * Load the data, wire the forms and show the passport named in the address, if any.
   *
   * :return: A promise that resolves when the page is ready.
   */
  async init() {
    await PassportStore.load();
    document.getElementById("registry-link").href = `${SITE_CONFIG.origins.registry}/`;
    this.fillPassportChoices();
    document.getElementById("lookup-form").addEventListener("submit", this.onLookup.bind(this));
    document.getElementById("lookup-hint").addEventListener("click", this.onDemoLink.bind(this));
    document.getElementById("owner-form").addEventListener("submit", this.onUnlock.bind(this));
    document.getElementById("owner-demo-fill").addEventListener("click", () => {
      const ownerInput = document.getElementById("owner-code");
      ownerInput.value = DEMO_OWNER_CODES[this.selectedId] || "";
      ownerInput.focus();
    });
    const requestedId = new URL(document.URL).searchParams.get("id");
    await this.showPassport(requestedId || PassportStore.passportIds()[0]);
  }

  /**
   * The page's state as plain JSON for the assistant: the selected passport's public part,
   * what it leaves out, and the health data only if the owner unlocked it on this page.
   *
   * :return: The state.
   */
  getState() {
    const now = new Date();
    const selected = this.publicRelease?.ok ? this.publicRelease : null;
    return {
      today: `${now.toISOString().slice(0, 10)} (${now.toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" })})`,
      passports: PassportStore.passportList(),
      selected_passport_id: this.selectedId,
      selected_public_passport: selected ? { fields: selected.fields, facts: selected.facts } : null,
      restricted_parts: PassportStore.restrictedParts(),
      unlocked_health_on_this_page: this.unlockedHealth[this.selectedId] || null,
      page_facts: {
        registry: document.getElementById("registry-link")?.href || null,
        contact: "passport@tidewheel.example",
        owner_unlock: "Owners type the owner code from the card that came with the battery into the 'Your battery's health' form on this page. The assistant never asks for that code.",
      },
    };
  }

  /**
   * Show one passport on the page.
   *
   * :param passportId: The passport id.
   * :return: A promise of the new state, or {ok: false, reason}.
   */
  async showPassport(passportId) {
    const released = await PassportStore.publicPassport(passportId, new URL(document.URL).origin);
    if (!released.ok) {
      this.showLookupMessage(released.reason);
      if (!this.selectedId) {
        document.getElementById("passport-id").value = String(passportId || "").trim();
      }
      return { ok: false, reason: released.reason, field: "passport_id" };
    }
    this.showLookupMessage("");
    if (this.selectedId !== released.fields.passport_id) {
      document.getElementById("owner-code").value = "";
    }
    this.selectedId = released.fields.passport_id;
    this.publicRelease = released;
    document.getElementById("passport-id").value = this.selectedId;
    this.renderPassport();
    return { ok: true, ...this.getState() };
  }

  /**
   * Ask Tidewheel's passport service for this battery's health, for this page, with the
   * owner's code. Only the page's own form calls it: the code never goes to an assistant.
   *
   * :param ownerCode: The owner code from the card that came with the battery.
   * :param purpose: One of the purposes Article 14(2) names.
   * :return: A promise of the service's answer.
   */
  async unlockHealth(ownerCode, purpose) {
    const passportId = this.selectedId;
    const response = await fetch(new URL("/api/health", document.URL).href, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passport_id: passportId, owner_code: ownerCode, recipient_origin: new URL(document.URL).origin, purpose: purpose }),
    });
    const answer = await response.json();
    if (answer.ok) {
      this.unlockedHealth[passportId] = { fields: answer.fields, facts: answer.facts, signature: answer.signature };
    }
    return answer;
  }

  /**
   * Handle the lookup form.
   *
   * :param event: The submit event.
   */
  async onLookup(event) {
    event.preventDefault();
    const result = await this.showPassport(document.getElementById("passport-id").value);
    if (result.ok) {
      document.getElementById("passport-title").focus();
    }
  }

  /**
   * Open a demo passport from the links under the lookup field without reloading the page,
   * so the chat stays. A click with a modifier key keeps the link's normal behaviour.
   *
   * :param event: The click event.
   */
  async onDemoLink(event) {
    const link = event.target.closest("a[data-passport-id]");
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    const result = await this.showPassport(link.dataset.passportId);
    if (result.ok) {
      document.getElementById("passport-title").focus();
    }
  }

  /**
   * Handle the owner's unlock form.
   *
   * :param event: The submit event.
   */
  async onUnlock(event) {
    event.preventDefault();
    const passportId = this.selectedId;
    const codeInput = document.getElementById("owner-code");
    const message = document.getElementById("owner-message");
    const button = event.target.querySelector("button[type=submit]");
    let answer;
    if (codeInput.value.trim()) {
      button.disabled = true;
      message.classList.remove("form-error");
      message.textContent = "Checking with Tidewheel's passport service…";
      try {
        answer = await this.unlockHealth(codeInput.value, document.getElementById("owner-purpose").value);
      } catch (error) {
        console.error("Owner unlock failed", error);
        answer = { ok: false, reason: "Tidewheel's passport service did not answer. Try again in a minute." };
      } finally {
        button.disabled = false;
      }
    } else {
      answer = { ok: false, field: "owner_code", reason: "Type the owner code first." };
    }
    if (passportId !== this.selectedId) {
      // Another passport was opened while the service answered, so its form stays as it is.
      message.textContent = answer.ok
        ? `Health data for ${passportId} is unlocked. Open that passport to see it.`
        : `Health data for ${passportId} was not unlocked. Open that passport to try again.`;
      return;
    }
    if (!answer.ok) {
      message.classList.add("form-error");
      message.textContent = answer.reason;
      codeInput.setAttribute("aria-invalid", answer.field === "owner_code" ? "true" : "false");
      codeInput.focus();
      return;
    }
    codeInput.value = "";
    codeInput.setAttribute("aria-invalid", "false");
    message.textContent = `Health data for ${passportId} is shown below.`;
    this.renderHealth();
    document.getElementById("health-title").focus();
  }

  /**
   * Fill the list of demo passport ids for the lookup field.
   */
  fillPassportChoices() {
    const choices = document.getElementById("passport-choices");
    choices.replaceChildren(...PassportStore.passportList().map((passport) => {
      const option = document.createElement("option");
      option.value = passport.passport_id;
      option.label = `${passport.model}, made ${passport.date_of_manufacture}`;
      return option;
    }));
  }

  /**
   * Show or clear the lookup form's message.
   *
   * :param text: The message, or "" to clear it.
   */
  showLookupMessage(text) {
    const message = document.getElementById("lookup-message");
    message.textContent = text;
    message.hidden = !text;
    document.getElementById("passport-id").setAttribute("aria-invalid", text ? "true" : "false");
  }

  /**
   * Render the selected passport's public part, its restricted parts and the owner panel.
   */
  renderPassport() {
    const fields = this.publicRelease.fields;
    const general = fields.general;
    document.getElementById("passport").hidden = false;
    document.getElementById("passport-title").textContent = general.model;
    document.getElementById("passport-subtitle").textContent = `Passport ${fields.passport_id} · serial ${fields.serial} · made ${fields.date_of_manufacture} · ${general.battery_category}`;
    this.renderFacts("facts-key", [
      ["Capacity", general.capacity],
      ["Chemistry", general.chemistry],
      ["Weight", `${general.weight_kg} kg`],
      ["Voltage", `${fields.voltage.min_v}–${fields.voltage.max_v} V (nominal ${fields.voltage.nominal_v} V)`],
      ["Expected lifetime", `${fields.expected_lifetime.cycles} cycles`],
      ["Warranty (calendar life)", `${fields.commercial_warranty_calendar_life_months} months`],
      ["New battery price", `€${fields.list_price_new_eur}`],
    ]);
    this.renderFacts("facts-climate", [
      ["Carbon footprint", `${fields.carbon_footprint.total_kg_co2e} kg CO₂e (${fields.carbon_footprint.per_kwh_kg_co2e} kg per kWh)`],
      ["Recycled cobalt / lithium / nickel", `${fields.recycled_content.cobalt_pct} % / ${fields.recycled_content.lithium_pct} % / ${fields.recycled_content.nickel_pct} %`],
      ["Renewable content", `${fields.renewable_content_share_pct} %`],
      ["Critical raw materials", general.critical_raw_materials_over_0_1_pct.join(", ")],
      ["Hazardous substances", general.hazardous_substances.join("; ")],
      ["Responsible sourcing", fields.responsible_sourcing.due_diligence_report],
    ]);
    this.renderFacts("facts-performance", [
      ["Rated capacity", `${fields.rated_capacity_ah} Ah`],
      ["Power", `${fields.original_power_capability.continuous_w} W continuous, ${fields.original_power_capability.peak_w} W peak (${fields.original_power_capability.peak_limit})`],
      ["Round-trip efficiency", `${fields.round_trip_efficiency_pct.initial} % new, ${fields.round_trip_efficiency_pct.at_50_pct_cycle_life} % at half its cycle life`],
      ["Internal resistance", `${fields.internal_resistance_mohm.cell} mΩ per cell, ${fields.internal_resistance_mohm.pack} mΩ pack`],
      ["Storage temperature", `${fields.storage_temperature_range_c.min} to ${fields.storage_temperature_range_c.max} °C`],
      ["Cycle-life test", `${fields.expected_lifetime.reference_test}; C-rate ${fields.c_rate_of_cycle_life_test}`],
    ]);
    this.renderFacts("facts-end", [
      ["When it is used up", fields.waste_prevention_and_management],
      ["Fire", general.usable_extinguishing_agent],
      ["Markings", fields.markings.join("; ")],
      ["EU declaration of conformity", fields.eu_declaration_of_conformity],
    ]);
    const facts = this.publicRelease.facts;
    document.getElementById("public-facts").textContent = `Public part under ${facts.legal_basis}. Data as of ${facts.as_of} · SHA-256 ${facts.sha256.slice(0, 16)}…`;
    this.renderRestricted();
    document.getElementById("owner-battery").textContent = fields.passport_id;
    const ownerMessage = document.getElementById("owner-message");
    ownerMessage.textContent = "";
    ownerMessage.classList.remove("form-error");
    document.getElementById("owner-code").setAttribute("aria-invalid", "false");
    this.renderHealth();
  }

  /**
   * Render a definition list of facts.
   *
   * :param listId: The list's element id.
   * :param rows: [label, value] pairs.
   */
  renderFacts(listId, rows) {
    document.getElementById(listId).replaceChildren(...rows.map(([label, value]) => {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = label;
      detail.textContent = value;
      row.append(term, detail);
      return row;
    }));
  }

  /**
   * Render one locked card per restricted part, with a padlock and a badge that names who
   * may open it.
   */
  renderRestricted() {
    document.getElementById("restricted-cards").replaceChildren(...PassportStore.restrictedParts().map((part) => {
      const badgeStyle = PassportPage.TIER_BADGES[part.tier];
      const card = document.createElement("article");
      card.className = badgeStyle ? `locked-card ${badgeStyle.className}` : "locked-card";
      if (badgeStyle) {
        const badgeRow = document.createElement("p");
        badgeRow.className = "locked-card-tier";
        const badge = document.createElement("span");
        badge.className = `tier-badge ${badgeStyle.className}`;
        badge.append(PassportPage.lockIcon(), badgeStyle.text);
        badgeRow.append(badge);
        card.append(badgeRow);
      }
      const title = document.createElement("h4");
      title.textContent = part.part;
      card.append(title);
      if (part.contents) {
        const contents = document.createElement("p");
        contents.textContent = part.contents;
        card.append(contents);
      }
      const who = document.createElement("p");
      who.append(PassportPage.strong("Who: "), part.who);
      const how = document.createElement("p");
      how.append(PassportPage.strong("How: "), part.how);
      const basis = document.createElement("p");
      basis.className = "basis";
      basis.textContent = part.legal_basis;
      card.append(who, how, basis);
      return card;
    }));
  }

  /**
   * Render the unlocked health data, or the locked note.
   */
  renderHealth() {
    const panel = document.getElementById("health");
    const health = this.unlockedHealth[this.selectedId];
    if (!health) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    const fields = health.fields;
    const soh = fields.state_of_health;
    PassportPage.showHealthMeter("soh", soh.soh_pct);
    PassportPage.showHealthMeter("weakest", soh.weakest_group_capacity_pct);
    const events = fields.usage.negative_events.length
      ? fields.usage.negative_events.map((item) => `${item.date}: ${item.type}. ${item.note}`).join(" · ")
      : "none recorded";
    this.renderFacts("health-facts", [
      ["Remaining capacity", `${soh.remaining_capacity_ah} Ah of ${fields.performance_and_durability.at_placing_on_market.rated_capacity_ah} Ah`],
      ["Resistance increase", `${soh.resistance_increase_pct} %`],
      ["Weakest cell group", `group ${soh.weakest_parallel_group} at ${soh.weakest_group_capacity_pct} %`],
      ["Charge cycles", String(fields.usage.charge_discharge_cycles)],
      ["Status", fields.status],
      ["Negative events", events],
      ["Measured", `${soh.measured_at.slice(0, 16).replace("T", " ")} UTC`],
      ["Method", soh.method],
    ]);
    const facts = health.facts;
    document.getElementById("health-facts-line").textContent = `Released to ${facts.released_to} for ${PassportPage.PURPOSE_TEXT[facts.purpose] || facts.purpose.replaceAll("_", " ")}, under ${facts.legal_basis}. Receipt ${facts.receipt_id} · SHA-256 ${facts.sha256.slice(0, 16)}… · signed with key ${health.signature.kid}`;
  }

  /**
   * Show a percentage on one of the two health meters, with the word for its band, so the
   * band does not depend on the meter's colour alone.
   *
   * :param idPrefix: "soh" or "weakest". The meter is <prefix>-meter, its number
   *     <prefix>-value and its word <prefix>-band.
   * :param percent: The value, from 0 to 100.
   */
  static showHealthMeter(idPrefix, percent) {
    const meter = document.getElementById(`${idPrefix}-meter`);
    let band = PassportPage.HEALTH_BANDS.weak;
    if (percent >= meter.high) {
      band = PassportPage.HEALTH_BANDS.good;
    } else if (percent >= meter.low) {
      band = PassportPage.HEALTH_BANDS.worn;
    }
    meter.value = percent;
    meter.setAttribute("aria-valuetext", `${percent} %, ${band.text.toLowerCase()}`);
    document.getElementById(`${idPrefix}-value`).textContent = `${percent} %`;
    const bandLabel = document.getElementById(`${idPrefix}-band`);
    bandLabel.textContent = band.text;
    bandLabel.className = `soh-band ${band.className}`;
  }

  /**
   * Make the small padlock for a tier badge. Screen readers skip it, since the badge's
   * text says who may open the part.
   *
   * :return: The svg element.
   */
  static lockIcon() {
    const icon = PassportPage.svgElement("svg", { class: "lock-icon", viewBox: "0 0 16 16", "aria-hidden": "true" });
    icon.append(
      PassportPage.svgElement("path", { d: "M5 7.5V5.2a3 3 0 0 1 6 0v2.3", fill: "none", stroke: "currentColor", "stroke-width": "1.8" }),
      PassportPage.svgElement("rect", { x: "3", y: "7", width: "10", height: "7.5", rx: "1.6", fill: "currentColor" }),
    );
    return icon;
  }

  /**
   * Make an SVG element with attributes.
   *
   * :param tagName: The SVG tag name.
   * :param attributes: The attribute names and values.
   * :return: The element.
   */
  static svgElement(tagName, attributes) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tagName);
    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, value);
    }
    return element;
  }

  /**
   * Make a strong element.
   *
   * :param text: Its text.
   * :return: The element.
   */
  static strong(text) {
    const element = document.createElement("strong");
    element.textContent = text;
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
   * The promise of the started page, so other modules can wait for it.
   */
  static ready = null;

  /**
   * Start the page once.
   *
   * :return: A promise of the page object.
   */
  static start() {
    if (!App.ready) {
      App.page = new PassportPage();
      App.ready = App.page.init().then(() => App.page);
    }
    return App.ready;
  }
}

if (typeof document !== "undefined" && document.getElementById("lookup-form")) {
  // The links to the other demo sites come first, so they work even if the passport data
  // does not load.
  NetworkBar.mount(document.getElementById("network-bar"), SITE_CONFIG);
  App.start().catch((error) => {
    console.error("The passport page could not start", error);
    const message = document.getElementById("lookup-message");
    if (message) {
      message.hidden = false;
      message.textContent = "The passport data could not be loaded. Reload the page to try again.";
    }
  });
}
