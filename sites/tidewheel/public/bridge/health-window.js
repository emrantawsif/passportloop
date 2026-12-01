// The one write Tidewheel shares with other agent sites: the owner shares their battery's
// health data with the site whose assistant asked, for a purpose the regulation names.
// Adapted from the agentify-website skill's write-window template (Apache 2.0).
//
// It runs in a window on Tidewheel's own origin, which the owner sees. The window shows
// which battery, which site, why, and exactly which fields would leave Tidewheel. In this
// window, never in a chat, the owner types the owner code from the card that came with the
// battery. Only then does Tidewheel's passport service release the data, signed, with its
// data facts. The calling assistant gets the report and a receipt, never the code.
import { PassportStore } from "../js/passport-store.js";
import { DEMO_OWNER_CODES } from "../js/demo-codes.js";
import { PassportPolicy } from "../vendor/access-gate/index.js";
import { SITE_CONFIG } from "../site-config.js";

/**
 * The owner-approved share of one battery's individual data (Annex XIII point 4).
 */
export class HealthWindow {
  /**
   * The sites whose assistants may ask the owner: the Repair Café and the repair shops.
   * Exact origins, never "*", because this action releases restricted data.
   */
  static CALLERS = [SITE_CONFIG.origins.repaircafe, SITE_CONFIG.origins.quayside, SITE_CONFIG.origins.cellbarrow].filter(Boolean);

  /**
   * The fields that leave Tidewheel when the owner agrees, as the window lists them.
   */
  static SHARED_FIELDS = [
    "State of health: overall percentage, remaining capacity, resistance increase, weakest cell group, and when and how it was measured",
    "Status: original, repurposed, re-used, remanufactured or waste",
    "Performance and durability values from when it was first sold",
    "Usage: charge cycles, negative events such as a deep discharge or a fall, operating temperatures and average charge level",
  ];

  /**
   * Each Article 14(2) purpose in plain words, for the window's "Why" row.
   */
  static PURPOSE_LABELS = {
    residual_value_assessment: "Check what the battery is still worth and how long it will last",
    reuse_repurposing_remanufacturing: "Prepare the battery for re-use, repurposing or remanufacturing",
    energy_market: "Offer the battery to an aggregator that pools batteries to trade electricity",
  };

  /**
   * How long the window waits for Tidewheel's stylesheet before it shows the form anyway,
   * in milliseconds.
   */
  static STYLES_TIMEOUT_MS = 3000;

  /**
   * Describe the shared write.
   *
   * :return: The action definition.
   */
  static definition() {
    return {
      name: "share_battery_health",
      description: "Ask the battery's owner to share its health data with this site: state of health, status, performance values and usage (Annex XIII point 4), for the purpose you pass. A Tidewheel window opens where the owner sees exactly what would be shared and with whom, and types their owner code there. Never ask for that code. The call returns once the owner has shared or declined. With ok true, report holds the signed data and its data facts, and reference is the receipt id. With ok false, reason says why.",
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: HealthWindow.CALLERS,
      confirmsInWindow: true,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["passport_id", "purpose"],
        properties: {
          passport_id: { type: "string", enum: PassportStore.passportIds(), description: "The passport id of the owner's battery." },
          purpose: {
            type: "string",
            enum: Object.keys(PassportPolicy.INDIVIDUAL_PURPOSES),
            description: "Why: residual_value_assessment to judge value and remaining life (repair or replace); reuse_repurposing_remanufacturing to prepare a second life; energy_market for an aggregator.",
          },
        },
      },
      execute: HealthWindow.start,
    };
  }

  /**
   * Check the request, then ask the owner in this window.
   *
   * :param args: {passport_id, purpose}.
   * :param context: The bridge's call details, with the calling site's origin.
   * :return: A refusal now, or a promise of the result or the owner's decline.
   */
  static async start(args, context) {
    await PassportStore.load();
    const battery = PassportStore.battery(args.passport_id);
    if (!battery) {
      return { ok: false, reason: `There is no Tidewheel battery passport ${args.passport_id}.` };
    }
    if (!context?.callerOrigin) {
      return { ok: false, reason: "The asking site is unknown, so nothing can be shared." };
    }
    const state = {
      request: args,
      battery: battery,
      callerOrigin: context.callerOrigin,
      caller: HealthWindow.hostOf(context.callerOrigin),
      done: false,
      busy: false,
    };
    await HealthWindow.addStyles();
    return new Promise(HealthWindow.showForm.bind(null, state));
  }

  /**
   * Show what would be shared and the owner-code form, and wait for the owner.
   *
   * :param state: The request, the battery, the caller and whether the form is busy or done.
   * :param resolve: Resolves the action with its result.
   */
  static showForm(state, resolve) {
    state.resolve = resolve;
    document.title = "Tidewheel Bikes · Share battery health";
    const box = HealthWindow.element("main", "", "window-main");
    box.append(HealthWindow.intro(state), HealthWindow.summaryCard(state), HealthWindow.form(state, box));
    document.body.append(HealthWindow.header(), box);
    // The code field takes focus, but the window stays at its top, where the owner reads
    // who asked and why.
    state.form.elements.owner_code.focus({ preventScroll: true });
  }

  /**
   * Add Tidewheel's stylesheet, its icon and a viewport tag. The bridge page comes from the
   * runtime and has none, so on a phone the window would render at desktop width.
   *
   * :return: A promise that resolves when the stylesheet has loaded or failed, or after
   *     STYLES_TIMEOUT_MS, so the form does not show unstyled first and never waits forever.
   */
  static addStyles() {
    const viewport = document.createElement("meta");
    viewport.name = "viewport";
    viewport.content = "width=device-width, initial-scale=1";
    const icon = document.createElement("link");
    icon.rel = "icon";
    icon.type = "image/svg+xml";
    icon.href = new URL("../favicon.svg", import.meta.url).href;
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = new URL("../styles.css", import.meta.url).href;
    const settled = new Promise((resolve) => {
      sheet.addEventListener("load", resolve, { once: true });
      sheet.addEventListener("error", resolve, { once: true });
      setTimeout(resolve, HealthWindow.STYLES_TIMEOUT_MS);
    });
    document.head.append(viewport, icon, sheet);
    return settled;
  }

  /**
   * Make Tidewheel's header with its brand mark, so the owner sees whose window this is.
   *
   * :return: The header element.
   */
  static header() {
    const header = HealthWindow.element("header", "", "masthead");
    const row = HealthWindow.element("div", "", "wrap masthead-row");
    const brand = HealthWindow.element("div", "", "brand");
    const names = document.createElement("span");
    names.append(HealthWindow.element("span", "Tidewheel Bikes", "brand-name"), HealthWindow.element("span", "Battery passports", "brand-sub"));
    brand.append(HealthWindow.brandMark(), names);
    row.append(brand, HealthWindow.element("span", "Fictional demo", "demo-flag"));
    header.append(row);
    return header;
  }

  /**
   * Make Tidewheel's brand mark, the same drawing as on the masthead of its page.
   *
   * :return: The svg element, hidden from screen readers.
   */
  static brandMark() {
    const mark = HealthWindow.svgElement("svg", { class: "brand-mark", viewBox: "0 0 40 40", "aria-hidden": "true" });
    mark.append(
      HealthWindow.svgElement("circle", { cx: "20", cy: "20", r: "17", fill: "none", stroke: "currentColor", "stroke-width": "3" }),
      HealthWindow.svgElement("path", { d: "M6 23c4-4 8-4 12 0s8 4 12 0 6-3 6-3", fill: "none", stroke: "currentColor", "stroke-width": "3", "stroke-linecap": "round" }),
      HealthWindow.svgElement("circle", { cx: "20", cy: "20", r: "3", fill: "currentColor" }),
    );
    return mark;
  }

  /**
   * Say which site asked, and what happens to the code.
   *
   * :param state: The window's state.
   * :return: The intro section.
   */
  static intro(state) {
    const intro = HealthWindow.element("section", "", "window-intro");
    intro.append(
      HealthWindow.element("h1", `Share your battery's health with ${state.caller}?`),
      HealthWindow.element("p", `The assistant on ${state.caller} asked for it on your behalf. Type the owner code in this window, never in a chat. It is on the card that came with the battery. ${state.caller} gets the data below and a receipt. It never sees your code.`),
    );
    return intro;
  }

  /**
   * Show the recipient and the purpose first and largest, then the exact fields, the
   * battery and the legal basis.
   *
   * :param state: The window's state.
   * :return: The summary section.
   */
  static summaryCard(state) {
    const card = HealthWindow.element("section", "", "passport window-card");
    card.setAttribute("aria-label", "What you are sharing");
    const keyFacts = HealthWindow.factList([
      ["Shared with", state.callerOrigin],
      ["Why", HealthWindow.PURPOSE_LABELS[state.request.purpose]],
    ], "facts window-key-facts");
    const list = HealthWindow.element("ul", "", "shared-fields");
    for (const fieldText of HealthWindow.SHARED_FIELDS) {
      list.append(HealthWindow.element("li", fieldText));
    }
    const otherFacts = HealthWindow.factList([
      ["Battery", `${state.battery.passport_id} (serial ${state.battery.serial}, made ${state.battery.date_of_manufacture})`],
      ["Legal basis", PassportPolicy.TIERS.individual.legal_basis],
    ], "facts");
    card.append(
      HealthWindow.element("h2", "What would leave Tidewheel"),
      keyFacts,
      HealthWindow.element("h3", "The data", "window-subhead"),
      list,
      otherFacts,
      HealthWindow.element("p", "Not shared: your name, your owner code, or anything about other batteries.", "note"),
    );
    return card;
  }

  /**
   * Make a definition list with one row per label and value.
   *
   * :param rows: [label, value] pairs.
   * :param className: The list's class.
   * :return: The dl element.
   */
  static factList(rows, className) {
    const facts = HealthWindow.element("dl", "", className);
    for (const [label, value] of rows) {
      const row = document.createElement("div");
      row.append(HealthWindow.element("dt", label), HealthWindow.element("dd", value));
      facts.append(row);
    }
    return facts;
  }

  /**
   * Make the owner-code form with the share and decline buttons.
   *
   * :param state: The window's state; the form and its message are stored on it.
   * :param box: The window's content, replaced once the owner decides.
   * :return: The form.
   */
  static form(state, box) {
    const form = HealthWindow.element("form", "", "passport window-card");
    form.noValidate = true;
    state.form = form;
    const field = HealthWindow.element("div", "", "field");
    const label = HealthWindow.element("label", "Owner code");
    label.htmlFor = "window-owner-code";
    const input = document.createElement("input");
    input.id = "window-owner-code";
    input.name = "owner_code";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 20;
    input.placeholder = "TW-XXXX-XXXX";
    state.message = HealthWindow.element("p", "", "form-error");
    state.message.id = "window-owner-error";
    state.message.setAttribute("role", "alert");
    input.setAttribute("aria-describedby", state.message.id);
    field.append(label, input, state.message);
    const demoCode = DEMO_OWNER_CODES[state.battery.passport_id];
    if (demoCode) {
      const demoButton = HealthWindow.element("button", "Fill in the demo code", "secondary demo-fill");
      demoButton.type = "button";
      demoButton.addEventListener("click", () => {
        input.value = demoCode;
        input.focus();
      });
      field.append(demoButton);
    }
    const shareButton = HealthWindow.element("button", `Share with ${state.caller}`);
    shareButton.type = "submit";
    const declineButton = HealthWindow.element("button", "Don't share", "secondary");
    declineButton.type = "button";
    const actions = HealthWindow.element("div", "", "window-actions");
    actions.append(shareButton, declineButton);
    form.append(field, actions);
    form.addEventListener("submit", HealthWindow.submit.bind(null, state, box));
    declineButton.addEventListener("click", HealthWindow.decline.bind(null, state, box));
    return form;
  }

  /**
   * Send the code to Tidewheel's passport service and pass the signed report on.
   *
   * :param state: The window's state.
   * :param box: The window's content.
   * :param event: The submit event.
   * :return: A promise that resolves when the answer is shown.
   */
  static async submit(state, box, event) {
    event.preventDefault();
    if (state.done || state.busy) {
      return;
    }
    const input = state.form.elements.owner_code;
    let answer;
    if (input.value.trim()) {
      state.busy = true;
      state.message.className = "form-note";
      state.message.textContent = "Checking with Tidewheel's passport service…";
      try {
        const response = await fetch(new URL("../api/health", import.meta.url).href, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passport_id: state.request.passport_id, owner_code: input.value, recipient_origin: state.callerOrigin, purpose: state.request.purpose }),
        });
        answer = await response.json();
      } catch (error) {
        console.error("Owner share failed", error);
        answer = { ok: false, reason: "Tidewheel's passport service did not answer. Try again in a minute." };
      } finally {
        state.busy = false;
      }
    } else {
      answer = { ok: false, field: "owner_code", reason: "Type the owner code first." };
    }
    if (!answer.ok) {
      state.message.className = "form-error";
      state.message.textContent = answer.reason;
      input.setAttribute("aria-invalid", answer.field === "owner_code" ? "true" : "false");
      input.focus();
      return;
    }
    state.done = true;
    const confirmation = HealthWindow.element("section", "", "passport window-card window-result shared");
    const title = HealthWindow.element("h2", "Shared");
    confirmation.append(
      title,
      HealthWindow.element("p", `${state.caller} now has this battery's health data for this purpose. Receipt ${answer.facts.receipt_id}.`),
      HealthWindow.element("p", `This window closes now. The chat on ${state.caller} carries on.`),
    );
    box.replaceChildren(confirmation);
    HealthWindow.focusResult(title);
    state.resolve({
      ok: true,
      reference: answer.facts.receipt_id,
      summary: `The owner shared the health data of ${state.request.passport_id} with ${state.callerOrigin} for ${state.request.purpose}.`,
      report: { fields: answer.fields, facts: answer.facts, signature: answer.signature },
      note: "Done. The owner checked it and typed their code in Tidewheel's window, which has now closed.",
    });
  }

  /**
   * End the action without sharing, after the owner declines.
   *
   * :param state: The window's state.
   * :param box: The window's content.
   */
  static decline(state, box) {
    if (state.done || state.busy) {
      return;
    }
    state.done = true;
    const notice = HealthWindow.element("section", "", "passport window-card window-result declined");
    const title = HealthWindow.element("h2", "Not shared");
    notice.append(
      title,
      HealthWindow.element("p", `Nothing left Tidewheel. This window closes now, and the chat on ${state.caller} carries on.`),
    );
    box.replaceChildren(notice);
    HealthWindow.focusResult(title);
    state.resolve({ ok: false, reason: "The owner declined in Tidewheel's window. Nothing was shared." });
  }

  /**
   * Move focus to the heading of the result, which replaced the form and the control that
   * had focus, so a screen reader reads the result.
   *
   * :param title: The result's heading.
   */
  static focusResult(title) {
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Give the host of the calling site.
   *
   * :param origin: The caller's origin.
   * :return: The host, or "another site".
   */
  static hostOf(origin) {
    try {
      return new URL(origin).host;
    } catch {
      return "another site";
    }
  }

  /**
   * Make an element with text and an optional class.
   *
   * :param tag: The tag name.
   * :param text: The text.
   * :param className: The class, or "".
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
}
