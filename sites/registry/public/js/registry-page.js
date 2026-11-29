import { TrustList } from "../vendor/access-gate/index.js";

/**
 * Shows the registry's signed trust list and checks its signature in the visitor's browser.
 */
class RegistryPage {
  /**
   * Load the site config and the list, verify it, and fill the page.
   *
   * :return: A promise that resolves when the page is filled.
   */
  static async start() {
    const statusLine = document.getElementById("verify-status");
    try {
      const siteConfig = await RegistryPage.readJson("./site-config.json");
      const signedList = await RegistryPage.readJson("./trust-list.json");
      const verification = await TrustList.verify(signedList, siteConfig.registry_public_jwk, new Date());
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
      statusLine.textContent = `The trust list could not be read: ${error.message}`;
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
   * Show one table row per operator.
   *
   * :param operators: The list's operators.
   */
  static showOperators(operators) {
    const tableBody = document.getElementById("operator-rows");
    tableBody.replaceChildren(...operators.map((operatorEntry) => {
      const row = document.createElement("tr");
      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `badge ${operatorEntry.status}`;
      badge.textContent = operatorEntry.status;
      statusCell.append(badge);
      if (operatorEntry.status === "revoked") {
        const reason = document.createElement("span");
        reason.className = "revoked-reason";
        reason.textContent = `Revoked ${operatorEntry.revoked_at}: ${operatorEntry.reason}.`;
        statusCell.append(reason);
      }
      const siteLink = document.createElement("a");
      siteLink.href = `${operatorEntry.origin}/`;
      siteLink.textContent = new URL(operatorEntry.origin).host;
      const siteCell = document.createElement("td");
      siteCell.append(siteLink);
      row.append(
        RegistryPage.cell(operatorEntry.name),
        siteCell,
        RegistryPage.cell(operatorEntry.roles.join(", ").replaceAll("_", " ")),
        statusCell,
        RegistryPage.cell(operatorEntry.certificate || "n/a"),
      );
      return row;
    }));
  }

  /**
   * Make a table cell with text.
   *
   * :param text: The text.
   * :return: The cell.
   */
  static cell(text) {
    const tableCell = document.createElement("td");
    tableCell.textContent = text;
    return tableCell;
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

RegistryPage.start();
