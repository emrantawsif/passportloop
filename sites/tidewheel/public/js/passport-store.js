// Tidewheel's public passport data and rules. No page code here: the page, the site
// actions and the action bridge (which has no page) all use this module.
import { AccessGate, PassportPolicy } from "../vendor/access-gate/index.js";
import { SITE_CONFIG } from "../site-config.js";

/**
 * Reads the public tier of Tidewheel's battery passports and describes who may see what.
 */
export class PassportStore {
  /**
   * Where the public passport file lives, next to this module's site.
   */
  static DATA_URL = new URL("../data/passports-public.json", import.meta.url).href;

  /**
   * The public data, once loaded.
   */
  static publicData = null;

  /**
   * Load the public passport file once.
   *
   * :return: A promise of the public data.
   * :raises Error: When the file cannot be read.
   */
  static async load() {
    if (!PassportStore.publicData) {
      const response = await fetch(PassportStore.DATA_URL, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`The passport data could not be read (HTTP ${response.status}).`);
      }
      PassportStore.publicData = await response.json();
    }
    return PassportStore.publicData;
  }

  /**
   * The passport ids, for schemas and the page's list. Needs load() first.
   *
   * :return: The ids.
   */
  static passportIds() {
    return PassportStore.publicData ? PassportStore.publicData.batteries.map((battery) => battery.passport_id) : [];
  }

  /**
   * Find one battery's public entry. Needs load() first.
   *
   * :param passportId: The passport id, in any letter case.
   * :return: The battery entry, or null.
   */
  static battery(passportId) {
    const wantedId = String(passportId || "").trim().toUpperCase();
    return PassportStore.publicData?.batteries.find((battery) => battery.passport_id === wantedId) || null;
  }

  /**
   * A short list of all passports, for choosing one.
   *
   * :return: The list.
   */
  static passportList() {
    return PassportStore.publicData.batteries.map((battery) => ({
      passport_id: battery.passport_id,
      model: PassportStore.publicData.models[battery.model].public.general.model,
      date_of_manufacture: battery.date_of_manufacture,
    }));
  }

  /**
   * Release the public tier of one passport with its data facts.
   *
   * :param passportId: The passport id.
   * :param callerOrigin: The site the data goes to (this site, or the calling site).
   * :return: A promise of the release, or {ok: false, reason}.
   */
  static async publicPassport(passportId, callerOrigin) {
    await PassportStore.load();
    const battery = PassportStore.battery(passportId);
    if (!battery) {
      const typedId = String(passportId || "").trim();
      const reason = typedId
        ? `There is no Tidewheel battery passport "${typedId}". Passport IDs look like TW-LMT-000123 and are printed under the QR code on the battery.`
        : "Type a passport ID, such as TW-LMT-000123.";
      return { ok: false, reason: reason };
    }
    const model = PassportStore.publicData.models[battery.model];
    const record = {
      passport_id: battery.passport_id,
      as_of: PassportStore.publicData.as_of,
      tiers: {
        public: {
          passport_id: battery.passport_id,
          serial: battery.serial,
          date_of_manufacture: battery.date_of_manufacture,
          list_price_new_eur: model.list_price_eur,
          ...model.public,
        },
      },
    };
    const released = await AccessGate.release(
      record,
      { tier: "public", purpose: "public_information", callerOrigin: callerOrigin, passportId: battery.passport_id },
      { verifiedList: null, ownerConsent: null },
      { source: "Tidewheel Bikes battery passport service (fictional demo)" },
    );
    return { ...released, restricted_parts: PassportStore.restrictedParts() };
  }

  /**
   * What the public view leaves out, and how each part can be reached. Each part names its
   * tier, a key of PassportPolicy.TIERS.
   *
   * :return: One line per restricted part.
   */
  static restrictedParts() {
    return [
      {
        part: "Repair dossier",
        tier: "legitimate_interest_model",
        contents: "Detailed composition, part numbers and spare part sources, dismantling steps, tools and safety measures.",
        legal_basis: PassportPolicy.TIERS.legitimate_interest_model.legal_basis,
        who: "Registered repairers, remanufacturers, second-life operators and recyclers",
        how: "Staff sign in on their company's own site, and Tidewheel checks the company in the registry.",
      },
      {
        part: "This battery's state of health, status and usage",
        tier: "individual",
        legal_basis: PassportPolicy.TIERS.individual.legal_basis,
        who: "The battery's owner, or a site acting for them",
        how: "On a Tidewheel page, the owner types the code from the card that came with the battery. Only the site the owner approves gets the data.",
      },
      {
        part: "Test reports",
        tier: "authority",
        legal_basis: PassportPolicy.TIERS.authority.legal_basis,
        who: "Notified bodies, market surveillance authorities and the Commission",
        how: "Authorities request them from Tidewheel directly. This site does not publish them.",
      },
    ];
  }

  /**
   * Who may see which part of a battery passport, and why.
   *
   * :return: The rules, with the purposes the regulation names.
   */
  static accessRules() {
    return {
      regulation: "Regulation (EU) 2023/1542 (EU Battery Regulation), Article 77, Article 14 and Annex XIII",
      passport_mandatory_from: "2027-02-18, for LMT batteries (e-bikes, e-scooters), EV batteries and industrial batteries above 2 kWh placed on the market or put into service from that date (Article 77(1))",
      tiers: Object.entries(PassportPolicy.TIERS).map(([tierName, tier]) => ({ tier: tierName, label: tier.label, legal_basis: tier.legal_basis })),
      restricted_parts: PassportStore.restrictedParts(),
      battery_model_purposes: Object.entries(PassportPolicy.MODEL_PURPOSES).map(([purpose, role]) => ({ purpose: purpose, registry_role_needed: role })),
      individual_battery_purposes: Object.entries(PassportPolicy.INDIVIDUAL_PURPOSES).map(([purpose, text]) => ({ purpose: purpose, basis: text })),
      registry: {
        name: SITE_CONFIG.origins.registry ? "Marrow Point Battery Registry" : "none",
        trust_list: SITE_CONFIG.registry_trust_list_url,
        note: "Who counts as a person with a legitimate interest is for the Commission's implementing act under Article 77(9); this demo uses a signed registry list in its place.",
      },
    };
  }
}
