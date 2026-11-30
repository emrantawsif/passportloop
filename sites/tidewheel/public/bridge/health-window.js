// The one write Tidewheel shares with other agent sites: the owner shares their battery's
// health data with the site whose assistant asked, for a purpose the regulation names.
// Adapted from the agentify-website skill's write-window template (Apache 2.0).
//
// It runs in a window on Tidewheel's own origin, which the owner sees. The window shows
// which battery, which site, why, and exactly which fields would leave Tidewheel. The
// owner types the code from their purchase card here, never in a chat. Only then does
// Tidewheel's passport service release the data, signed, with its data facts. The calling
// assistant gets the report and a receipt, never the code.
import { PassportStore } from "../js/passport-store.js";
import { DEMO_OWNER_CODES } from "../js/demo-codes.js";
import { PassportPolicy } from "../vendor/access-gate/index.js";
import { SITE_CONFIG } from "../site-config.js";

/**
 * The owner-approved share of one battery's individual data (Annex XIII point 4).
 */
export class HealthWindow {
  /**
   * The sites whose assistants may ask the owner: the neutral Repair Café and the repair
   * shops. Exact origins, never "*", as the skill asks for every write.
   */
  static CALLERS = [SITE_CONFIG.origins.repaircafe, SITE_CONFIG.origins.quayside, SITE_CONFIG.origins.cellbarrow].filter(Boolean);

  /**
   * The fields that leave Tidewheel when the owner agrees, as the window lists them.
   */
  static SHARED_FIELDS = [
    "State of health: remaining capacity, resistance increase, weakest cell group, when and how it was measured",
    "Status: original, repurposed, re-used, remanufactured or waste",
    "Performance and durability values when it was first sold",
    "Usage: charge cycles, negative events (such as deep discharge or a fall) and operating temperature and charge levels",
  ];

  /**
   * Describe the shared write.
   *
   * :return: The action definition.
   */
  static definition() {
    return {
      name: "share_battery_health",
      description: "Ask the battery's owner to share its health data with this site, for one purpose: state of health, status, performance values and usage (Annex XIII point 4). A window opens on Tidewheel's site, where the owner sees exactly what would be shared and with whom, and types the code from their purchase card there, so never ask for that code. It returns only once the owner has shared or declined there: with ok true, report holds the signed data and its data facts. Returns ok false with the reason when the owner declines.",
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
    };
    return new Promise(HealthWindow.showForm.bind(null, state));
  }

  /**
   * Show what would be shared and the owner-code form, and wait for the owner.
   *
   * :param state: The request, the battery, the caller and whether the form is done.
   * :param resolve: Resolves the action with its result.
   */
  static showForm(state, resolve) {
    state.resolve = resolve;
    document.title = "Tidewheel Bikes · Share battery health";
    HealthWindow.addStyles();
    const box = HealthWindow.element("main", "", "window-main");
    box.append(HealthWindow.intro(state), HealthWindow.summaryCard(state), HealthWindow.form(state, box));
    document.body.append(HealthWindow.header(), box);
    state.form.elements.owner_code.focus();
  }

  /**
   * Add Tidewheel's stylesheet.
   */
  static addStyles() {
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = new URL("../styles.css", import.meta.url).href;
    document.head.append(sheet);
  }

  /**
   * Make Tidewheel's header, so the owner sees whose window this is.
   *
   * :return: The header element.
   */
  static header() {
    const header = HealthWindow.element("header", "", "masthead");
    const row = HealthWindow.element("div", "", "wrap masthead-row");
    row.append(HealthWindow.element("span", "Tidewheel Bikes · battery passport", "brand-name"), HealthWindow.element("span", "Fictional demo", "demo-flag"));
    header.append(row);
    return header;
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
      HealthWindow.element("p", `The assistant on ${state.caller} asked for it on your behalf. Type the owner code from your battery's card here, not in the chat. ${state.caller} gets the data below and a receipt, never your code.`),
    );
    return intro;
  }

  /**
   * Show the battery, the recipient, the purpose and the exact fields.
   *
   * :param state: The window's state.
   * :return: The summary section.
   */
  static summaryCard(state) {
    const card = HealthWindow.element("section", "", "passport window-card");
    card.setAttribute("aria-label", "What you are sharing");
    const facts = HealthWindow.element("dl", "", "facts");
    const purposeText = PassportPolicy.INDIVIDUAL_PURPOSES[state.request.purpose];
    for (const [label, value] of [
      ["Battery", `${state.battery.passport_id} (serial ${state.battery.serial}, made ${state.battery.date_of_manufacture})`],
      ["Shared with", state.callerOrigin],
      ["Why", purposeText],
      ["Legal basis", PassportPolicy.TIERS.individual.legal_basis],
    ]) {
      const row = document.createElement("div");
      row.append(HealthWindow.element("dt", label), HealthWindow.element("dd", value));
      facts.append(row);
    }
    const list = document.createElement("ul");
    for (const fieldText of HealthWindow.SHARED_FIELDS) {
      list.append(HealthWindow.element("li", fieldText));
    }
    card.append(HealthWindow.element("h2", "What would leave Tidewheel"), facts, list, HealthWindow.element("p", "Not shared: your name, your owner code, or anything about other batteries.", "note"));
    return card;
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
      const demoButton = HealthWindow.element("button", "Demo: fill in this battery's demo owner code", "secondary demo-fill");
      demoButton.type = "button";
      demoButton.addEventListener("click", () => {
        input.value = demoCode;
        input.focus();
      });
      field.append(demoButton, HealthWindow.element("p", "Fictional demo battery. A real owner types the code from the card that came with the battery.", "note"));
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
    if (state.done) {
      return;
    }
    const input = state.form.elements.owner_code;
    state.message.textContent = "Checking with Tidewheel's passport service…";
    let answer;
    try {
      const response = await fetch(new URL("../api/health", import.meta.url).href, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passport_id: state.request.passport_id, owner_code: input.value, recipient_origin: state.callerOrigin, purpose: state.request.purpose }),
      });
      answer = await response.json();
    } catch (error) {
      state.message.textContent = `The passport service could not be reached: ${error.message}`;
      return;
    }
    if (!answer.ok) {
      state.message.textContent = answer.reason;
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    state.done = true;
    const confirmation = HealthWindow.element("section", "", "passport window-card");
    confirmation.append(
      HealthWindow.element("h2", "Shared"),
      HealthWindow.element("p", `${state.caller} now has this battery's health data for this purpose. Receipt ${answer.facts.receipt_id}.`),
      HealthWindow.element("p", `This window closes now. The chat on ${state.caller} carries on.`),
    );
    box.replaceChildren(confirmation);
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
    if (state.done) {
      return;
    }
    state.done = true;
    const notice = HealthWindow.element("section", "", "passport window-card");
    notice.append(
      HealthWindow.element("h2", "Not shared"),
      HealthWindow.element("p", `Nothing left Tidewheel. This window closes now, and the chat on ${state.caller} carries on.`),
    );
    box.replaceChildren(notice);
    state.resolve({ ok: false, reason: "The owner declined in Tidewheel's window. Nothing was shared." });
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
}
