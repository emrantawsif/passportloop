/**
 * The access rules of the EU battery passport, as data the gate can apply.
 *
 * Source: Regulation (EU) 2023/1542, Article 77(2) and Annex XIII (tiers and purposes),
 * and Article 14(2) (read-only access to state-of-health data for the purchaser).
 * The Commission's implementing act on "persons with a legitimate interest"
 * (Article 77(9)) was not yet adopted when this was written. The roles below are
 * therefore the demo's reading, and are meant to be swapped once that act exists.
 */
export class PassportPolicy {
  /**
   * The four tiers of a battery passport.
   */
  static TIERS = {
    public: {
      label: "Public information on the battery model",
      legal_basis: "Regulation (EU) 2023/1542, Annex XIII point 1",
    },
    legitimate_interest_model: {
      label: "Battery-model information for persons with a legitimate interest",
      legal_basis: "Regulation (EU) 2023/1542, Annex XIII point 2; Article 77(2), third subparagraph, point (a)",
    },
    authority: {
      label: "Information for notified bodies, market surveillance authorities and the Commission",
      legal_basis: "Regulation (EU) 2023/1542, Annex XIII point 3",
    },
    individual: {
      label: "Data on one individual battery, for persons with a legitimate interest",
      legal_basis: "Regulation (EU) 2023/1542, Annex XIII point 4; Article 77(2), third subparagraph, point (b); Article 14(2)",
    },
  };

  /**
   * Purposes for the battery-model tier, and the registry role each one needs.
   * Article 77(2), third subparagraph, point (a): dismantling, safety and detailed
   * composition, essential to allow repairers, remanufacturers, second-life operators and
   * recyclers to do their work. The map has no prototype, so a name such as "toString" is
   * never a purpose.
   */
  static MODEL_PURPOSES = Object.freeze({
    __proto__: null,
    repair: "repairer",
    remanufacturing: "remanufacturer",
    second_life: "second_life_operator",
    recycling: "recycler",
  });

  /**
   * Purposes for the individual-battery tier, which needs the purchaser's own consent.
   * Article 14(2) gives the purchaser, or a third party acting on their behalf,
   * read-only access for these purposes. No prototype, as for MODEL_PURPOSES.
   */
  static INDIVIDUAL_PURPOSES = Object.freeze({
    __proto__: null,
    energy_market: "Article 14(2)(a): making the battery available to independent aggregators or market participants",
    residual_value_assessment: "Article 14(2)(b): evaluating the residual value, remaining lifetime and capability for further use",
    reuse_repurposing_remanufacturing: "Article 14(2)(c): facilitating preparation for re-use, repurposing or remanufacturing",
  });

  /**
   * Registry roles that may read the authority tier.
   */
  static AUTHORITY_ROLES = ["market_surveillance", "notified_body"];

  /**
   * How long an owner's consent stays usable after they confirm it, in milliseconds.
   */
  static CONSENT_LIFETIME_MS = 10 * 60 * 1000;

  /**
   * How long a released block stays valid for the recipient, in days.
   */
  static RELEASE_VALIDITY_DAYS = 30;

  /**
   * Tell whether a tier name is known.
   *
   * :param tierName: The tier's key.
   * :return: True for one of TIERS. A value that is not a string, such as ["public"], is never a tier.
   */
  static isTier(tierName) {
    return typeof tierName === "string" && Object.hasOwn(PassportPolicy.TIERS, tierName);
  }

  /**
   * Normalise an owner code the way people type it: upper case, no spaces.
   *
   * :param ownerCode: The code as typed.
   * :return: The normalised code.
   */
  static normaliseOwnerCode(ownerCode) {
    return String(ownerCode).toUpperCase().replace(/\s+/g, "");
  }
}
