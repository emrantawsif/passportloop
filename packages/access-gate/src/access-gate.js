import { CanonicalJson } from "./canonical-json.js";
import { PassportCrypto } from "./passport-crypto.js";
import { PassportPolicy } from "./passport-policy.js";
import { TrustList } from "./trust-list.js";

/**
 * Decides who may read which tier of a battery passport, and releases only that tier.
 *
 * The decision is plain code that uses only data the model cannot change:
 * - the calling page's origin, which the browser gives the bridge;
 * - a trust list the registry signed and the gate verified;
 * - an owner consent that the maker's own window created after checking the owner's code.
 *
 * Every refusal says why. Every release carries data facts: the tier, its legal basis, the
 * source, the dates, a SHA-256 of the released fields, the recipient and a receipt id.
 */
export class AccessGate {
  /**
   * Decide whether a caller may read a tier for a purpose.
   *
   * :param request: {tier, purpose, callerOrigin, passportId}.
   * :param evidence: {verifiedList, ownerConsent}. verifiedList is a payload from
   *     TrustList.verify, or null when the list could not be verified. ownerConsent is
   *     the maker window's record, or null.
   * :param now: The current time, as a Date.
   * :return: {allowed: true, basis} or {allowed: false, reason}.
   */
  static decide(request, evidence, now = new Date()) {
    const tierName = request.tier;
    if (!PassportPolicy.isTier(tierName)) {
      return { allowed: false, reason: `Unknown passport tier "${tierName}".` };
    }
    if (tierName === "public") {
      return { allowed: true, basis: "Public information: anyone may read it." };
    }
    if (tierName === "individual") {
      return AccessGate.decideIndividual(request, evidence.ownerConsent, now);
    }
    if (!evidence.verifiedList) {
      return { allowed: false, reason: "No verified registry trust list is available, so restricted information stays closed." };
    }
    const operatorEntry = TrustList.operatorFor(evidence.verifiedList, request.callerOrigin);
    const operatorProblem = AccessGate.operatorProblem(operatorEntry, request.callerOrigin, now);
    if (operatorProblem) {
      return { allowed: false, reason: operatorProblem };
    }
    if (tierName === "authority") {
      const authorityRole = operatorEntry.roles.find((roleName) => PassportPolicy.AUTHORITY_ROLES.includes(roleName));
      if (!authorityRole) {
        return { allowed: false, reason: `${operatorEntry.name} is registered, but not as a notified body or market surveillance authority.` };
      }
      return { allowed: true, basis: `Registered as ${authorityRole} with ${evidence.verifiedList.issuer}.` };
    }
    const requiredRole = PassportPolicy.MODEL_PURPOSES[request.purpose];
    if (!requiredRole) {
      return {
        allowed: false,
        reason: `The purpose "${request.purpose}" is not one the regulation names for this information. Use one of: ${Object.keys(PassportPolicy.MODEL_PURPOSES).join(", ")}.`,
      };
    }
    if (!operatorEntry.roles.includes(requiredRole)) {
      return {
        allowed: false,
        reason: `${operatorEntry.name} is registered as ${operatorEntry.roles.join(", ")}, not as ${requiredRole}, so it may not read this for "${request.purpose}".`,
      };
    }
    return { allowed: true, basis: `Registered as ${requiredRole} with ${evidence.verifiedList.issuer} (certificate ${operatorEntry.certificate || "n/a"}).` };
  }

  /**
   * Explain why a registry entry cannot be used, or return null when it can.
   *
   * :param operatorEntry: The entry for the caller's origin, or null.
   * :param callerOrigin: The caller's origin.
   * :param now: The current time, as a Date.
   * :return: The reason, or null.
   */
  static operatorProblem(operatorEntry, callerOrigin, now) {
    if (!operatorEntry) {
      return `The site ${callerOrigin} is not in the registry of operators with a legitimate interest.`;
    }
    if (operatorEntry.status === "revoked") {
      return `The registry revoked the credential of ${operatorEntry.name} on ${operatorEntry.revoked_at || "an unknown date"}: ${operatorEntry.reason || "no reason given"}.`;
    }
    if (operatorEntry.status !== "active") {
      return `The registry lists ${operatorEntry.name} as "${operatorEntry.status}", not active.`;
    }
    if (operatorEntry.valid_until && now.getTime() > Date.parse(operatorEntry.valid_until)) {
      return `The credential of ${operatorEntry.name} expired on ${operatorEntry.valid_until}.`;
    }
    return null;
  }

  /**
   * Decide on the individual-battery tier, which needs the purchaser's fresh consent.
   *
   * :param request: {purpose, callerOrigin, passportId}.
   * :param ownerConsent: {passport_id, recipient_origin, purpose, confirmed_at, method}, or null.
   * :param now: The current time, as a Date.
   * :return: {allowed: true, basis} or {allowed: false, reason}.
   */
  static decideIndividual(request, ownerConsent, now) {
    const purposeText = PassportPolicy.INDIVIDUAL_PURPOSES[request.purpose];
    if (!purposeText) {
      return {
        allowed: false,
        reason: `The purpose "${request.purpose}" is not one Article 14(2) names. Use one of: ${Object.keys(PassportPolicy.INDIVIDUAL_PURPOSES).join(", ")}.`,
      };
    }
    if (!ownerConsent) {
      return { allowed: false, reason: "Data on an individual battery needs the owner's own consent, given on the maker's page." };
    }
    if (ownerConsent.passport_id !== request.passportId) {
      return { allowed: false, reason: "The owner's consent is for a different battery." };
    }
    if (ownerConsent.recipient_origin !== request.callerOrigin) {
      return { allowed: false, reason: "The owner's consent names a different recipient site." };
    }
    if (ownerConsent.purpose !== request.purpose) {
      return { allowed: false, reason: "The owner's consent is for a different purpose." };
    }
    const confirmedAtMs = Date.parse(ownerConsent.confirmed_at);
    if (!Number.isFinite(confirmedAtMs) || now.getTime() - confirmedAtMs > PassportPolicy.CONSENT_LIFETIME_MS || confirmedAtMs > now.getTime()) {
      return { allowed: false, reason: "The owner's consent is no longer fresh. Ask the owner to confirm again." };
    }
    return { allowed: true, basis: `The owner confirmed it on the maker's page (${purposeText}).` };
  }

  /**
   * Decide, and when allowed release one tier of a passport with its data facts.
   *
   * :param passport: The full passport record, with a block per tier and passport_id.
   * :param request: {tier, purpose, callerOrigin, passportId}.
   * :param evidence: {verifiedList, ownerConsent}.
   * :param options: {source, now}. source names who serves the data.
   * :return: A promise of {ok: true, tier, fields, facts} or {ok: false, tier, reason, legal_basis}.
   */
  static async release(passport, request, evidence, options = {}) {
    const now = options.now || new Date();
    const decision = AccessGate.decide(request, evidence, now);
    const tierInfo = PassportPolicy.TIERS[request.tier];
    if (!decision.allowed) {
      return {
        ok: false,
        tier: request.tier,
        reason: decision.reason,
        legal_basis: tierInfo ? tierInfo.legal_basis : null,
      };
    }
    const fields = passport.tiers[request.tier];
    if (fields === undefined) {
      return { ok: false, tier: request.tier, reason: "This passport has no data for that tier.", legal_basis: tierInfo.legal_basis };
    }
    const facts = await AccessGate.dataFacts({
      tier: request.tier,
      fields: fields,
      passportId: passport.passport_id,
      recipientOrigin: request.callerOrigin,
      purpose: request.purpose || "public_information",
      basis: decision.basis,
      source: options.source || "battery passport service",
      asOf: passport.as_of,
      now: now,
    });
    return { ok: true, tier: request.tier, fields: CanonicalJson.sortValue(fields), facts: facts };
  }

  /**
   * Describe a released block: what it is, where it comes from, how fresh it is, a digest
   * anyone can check, and to whom and why it was released.
   *
   * :param details: {tier, fields, passportId, recipientOrigin, purpose, basis, source, asOf, now}.
   * :return: A promise of the data facts.
   */
  static async dataFacts(details) {
    const fieldsDigest = await PassportCrypto.sha256Hex(CanonicalJson.stringify(details.fields));
    const releasedAt = details.now.toISOString();
    const validUntil = new Date(details.now.getTime() + PassportPolicy.RELEASE_VALIDITY_DAYS * 86400000).toISOString();
    const receiptDigest = await PassportCrypto.sha256Hex(
      [details.passportId, details.tier, details.recipientOrigin, details.purpose, releasedAt, fieldsDigest].join("|"),
    );
    return {
      tier: details.tier,
      legal_basis: PassportPolicy.TIERS[details.tier].legal_basis,
      access_basis: details.basis,
      source: details.source,
      passport_id: details.passportId,
      as_of: details.asOf || null,
      released_at: releasedAt,
      valid_until: validUntil,
      sha256: fieldsDigest,
      released_to: details.recipientOrigin,
      purpose: details.purpose,
      receipt_id: `rcpt-${receiptDigest.slice(0, 16)}`,
    };
  }

  /**
   * Check that released fields still match their data facts, such as after they were passed on.
   *
   * :param fields: The released fields.
   * :param facts: Their data facts.
   * :return: A promise of true when the digest matches.
   */
  static async fieldsMatchFacts(fields, facts) {
    return (await PassportCrypto.sha256Hex(CanonicalJson.stringify(fields))) === facts.sha256;
  }
}
