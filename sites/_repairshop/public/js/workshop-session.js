// The shop's workshop session: the short-lived access token its server signs for signed-in
// staff, and the shop's own status in the registry's signed trust list.
//
// The token stays in this page's memory. It leaves only as a private Authorization header
// for Tidewheel's MCP server, added to the assistant's private context (sly_data), which
// no model ever reads.
import { SITE_CONFIG } from "../site-config.js";
import { TrustList } from "../vendor/access-gate/index.js";

/**
 * Holds the staff token and reports the shop's registry status.
 */
export class WorkshopSession {
  /**
   * The token, while signed in.
   */
  static token = null;

  /**
   * When the token expires, as a Date.
   */
  static expiresAt = null;

  /**
   * The timer that signs out when the token expires.
   */
  static expiryTimer = null;

  /**
   * Functions to call when the session changes.
   */
  static listeners = new Set();

  /**
   * Sign in with the staff PIN through the shop's own server.
   *
   * :param pin: The staff PIN, typed in the page's own form.
   * :return: A promise of {ok, expires_at} or {ok: false, reason, field}.
   */
  static async signIn(pin) {
    let answer;
    try {
      const response = await fetch(new URL("/api/staff/sign-in", document.URL).href, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: pin }),
      });
      answer = await response.json();
    } catch (error) {
      console.error("Staff sign-in failed", error);
      return { ok: false, reason: "The shop's server could not be reached. Try again." };
    }
    if (answer.ok) {
      WorkshopSession.token = answer.token;
      WorkshopSession.expiresAt = new Date(answer.expires_at);
      // Sign out when the token expires, so the page and the assistant agree.
      clearTimeout(WorkshopSession.expiryTimer);
      WorkshopSession.expiryTimer = setTimeout(WorkshopSession.signOut, WorkshopSession.expiresAt.getTime() - Date.now());
      WorkshopSession.notify();
    }
    return answer.ok ? { ok: true, expires_at: answer.expires_at } : answer;
  }

  /**
   * Forget the token.
   */
  static signOut() {
    clearTimeout(WorkshopSession.expiryTimer);
    WorkshopSession.token = null;
    WorkshopSession.expiresAt = null;
    WorkshopSession.notify();
  }

  /**
   * Tell whether a valid token is held.
   *
   * :return: True while signed in and before expiry.
   */
  static isActive() {
    return Boolean(WorkshopSession.token && WorkshopSession.expiresAt && Date.now() < WorkshopSession.expiresAt.getTime());
  }

  /**
   * The private context the assistant's turns carry: the token, only as an HTTP header for
   * Tidewheel's MCP server.
   *
   * :return: {http_headers} while signed in, or {}.
   */
  static privateContext() {
    if (!WorkshopSession.isActive()) {
      return {};
    }
    return { http_headers: { [SITE_CONFIG.tidewheel_mcp_url]: { Authorization: `Bearer ${WorkshopSession.token}` } } };
  }

  /**
   * What the page and the assistant may know about the session: never the token itself.
   *
   * :return: {signed_in, expires_at}.
   */
  static summary() {
    return {
      signed_in: WorkshopSession.isActive(),
      expires_at: WorkshopSession.isActive() ? WorkshopSession.expiresAt.toISOString() : null,
    };
  }

  /**
   * Read this shop's entry in the registry's signed trust list.
   *
   * :return: A promise of the entry's status, or {listed: false, reason}.
   */
  static async registryStatus() {
    try {
      const response = await fetch(SITE_CONFIG.registry_trust_list_url, { cache: "no-store" });
      const signedList = await response.json();
      const verification = await TrustList.verify(signedList, SITE_CONFIG.registry_public_jwk, new Date());
      if (!verification.ok) {
        return { listed: false, reason: verification.reason };
      }
      const entry = TrustList.operatorFor(verification.list, SITE_CONFIG.origin);
      if (!entry) {
        return { listed: false, reason: "This shop is not in the registry." };
      }
      return {
        listed: true,
        status: entry.status,
        roles: entry.roles,
        certificate: entry.certificate,
        revoked_at: entry.revoked_at || null,
        reason: entry.reason || null,
        list_valid_until: verification.list.valid_until,
      };
    } catch (error) {
      console.error("Registry check failed", error);
      return { listed: false, reason: "The registry could not be reached." };
    }
  }

  /**
   * Call a function whenever the session changes.
   *
   * :param listener: The function.
   */
  static onChange(listener) {
    WorkshopSession.listeners.add(listener);
  }

  /**
   * Tell every listener that the session changed.
   */
  static notify() {
    for (const listener of WorkshopSession.listeners) {
      listener(WorkshopSession.summary());
    }
  }
}
