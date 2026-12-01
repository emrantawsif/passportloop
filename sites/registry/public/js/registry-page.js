import { SITE_CONFIG } from "../site-config.js";
import { NetworkBar } from "../vendor/site-chrome/network-bar.js";
import { TrustList } from "../vendor/access-gate/index.js";

/**
 * Shows the registry's signed trust list and checks its signature in the visitor's browser.
 */
class RegistryPage {
  /**
   * The table's column names, which each operator cell also carries for the phone layout.
   */
  static COLUMNS = { site: "Site", roles: "Roles", status: "Status", certificate: "Certificate" };

  /**
   * Show the links to the other demo sites, then load the list, verify it with the
   * registry's public key from the site config, and fill the page.
   *
   * :return: A promise that resolves when the page is filled.
   */
  static async start() {
    // The links to the other demo sites come first, so they work even if the rest fails.
    NetworkBar.mount(document.getElementById("network-bar"), SITE_CONFIG);
    const statusLine = document.getElementById("verify-status");
    try {
      const signedList = await RegistryPage.readJson("./trust-list.json");
      const verification = await TrustList.verify(signedList, SITE_CONFIG.registry_public_jwk, new Date());
      if (verification.ok) {
        statusLine.textContent = "Signature verified in your browser";
        statusLine.classList.add("ok");
      } else {
        statusLine.textContent = verification.reason;
        statusLine.classList.add("bad");
      }
      RegistryPage.showFacts(signedList);
      RegistryPage.showOperators(signedList.payload.operators);
    } catch (error) {
      console.error("The trust list could not be read", error);
      statusLine.textContent = "The trust list could not be read. Reload the page to try again.";
      statusLine.classList.add("bad");
    }
  }

  /**
   * Fetch and parse a JSON file.
   *
   * :param url: The file's address.
   * :return: A promise of the parsed JSON.
   * :raises Error: When the file cannot be read.
   */
  static async readJson(url) {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`${url} answered ${response.status}`);
    }
    return response.json();
  }

  /**
   * Show the list's issuer, dates, version and key id.
   *
   * :param signedList: The signed list.
   */
  static showFacts(signedList) {
    const factList = document.getElementById("list-facts");
    const facts = [
      ["Issuer", signedList.payload.issuer],
      ["Issued", RegistryPage.formatDate(signedList.payload.issued_at)],
      ["Valid until", RegistryPage.formatDate(signedList.payload.valid_until)],
      ["Signing key", signedList.signature.kid || "n/a"],
    ];
    factList.replaceChildren(...facts.map(([label, value]) => {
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
   * Show one table row per operator. The operator's name heads the row. An active entry
   * gets a green badge and any other status a red one, as on the café's trust panel.
   *
   * :param operators: The list's operators.
   */
  static showOperators(operators) {
    const tableBody = document.getElementById("operator-rows");
    tableBody.replaceChildren(...operators.map((operatorEntry) => {
      const row = document.createElement("tr");
      const nameCell = document.createElement("th");
      nameCell.scope = "row";
      nameCell.textContent = operatorEntry.name;
      const statusCell = RegistryPage.cell("", RegistryPage.COLUMNS.status);
      const badge = document.createElement("span");
      badge.className = operatorEntry.status === "active" ? "badge ok" : "badge bad";
      badge.textContent = RegistryPage.statusLabel(operatorEntry.status);
      statusCell.append(badge);
      if (operatorEntry.status === "revoked") {
        const reason = document.createElement("span");
        reason.className = "revoked-reason";
        const when = operatorEntry.revoked_at ? ` on ${new Date(operatorEntry.revoked_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : "";
        const why = operatorEntry.reason ? ` because ${operatorEntry.reason}` : "";
        reason.textContent = `Registry credential revoked${when}${why}.`;
        statusCell.append(reason);
      }
      const siteLink = document.createElement("a");
      siteLink.href = `${operatorEntry.origin}/`;
      siteLink.textContent = new URL(operatorEntry.origin).host;
      const siteCell = RegistryPage.cell("", RegistryPage.COLUMNS.site);
      siteCell.append(siteLink);
      const certificateCell = RegistryPage.cell(operatorEntry.certificate || "n/a", RegistryPage.COLUMNS.certificate);
      certificateCell.className = "certificate";
      row.append(
        nameCell,
        siteCell,
        RegistryPage.cell(operatorEntry.roles.join(", ").replaceAll("_", " "), RegistryPage.COLUMNS.roles),
        statusCell,
        certificateCell,
      );
      return row;
    }));
  }

  /**
   * Make a table cell with text and its column's name.
   *
   * :param text: The text.
   * :param columnName: The column's name, shown before the value in the phone layout.
   * :return: The cell.
   */
  static cell(text, columnName) {
    const tableCell = document.createElement("td");
    tableCell.textContent = text;
    tableCell.dataset.label = columnName;
    return tableCell;
  }

  /**
   * Word a status for the badge, such as "Active" or "Revoked".
   *
   * :param status: The status from the list, such as "active".
   * :return: The text.
   */
  static statusLabel(status) {
    const text = String(status || "unknown").replaceAll("_", " ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  /**
   * Format an ISO time for people.
   *
   * :param isoText: The ISO time.
   * :return: The readable date and time.
   */
  static formatDate(isoText) {
    return new Date(isoText).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  }
}

// Start only in a browser page.
if (typeof document !== "undefined") {
  RegistryPage.start();
}
