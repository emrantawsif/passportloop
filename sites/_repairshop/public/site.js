// Mounts the repair shop's assistant in the page. Adapted from the agentify-website
// skill's site.js template (Apache 2.0). The page has no irreversible actions, so it adds
// no confirmation dialog of its own.
// One addition: while workshop staff are signed in, each turn carries the shop's access
// token in its private context (sly_data), only as an HTTP header for Tidewheel's MCP
// server. The network passes http_headers downstream to Tidewheel's network, whose MCP
// client sends it. No model ever sees the token.
import { WorkshopSession } from "./js/workshop-session.js";
import { SHOP } from "./shop-config.js";
/**
 * Boots the browser runtime in the page's assistant section.
 *
 * It points the runtime at this folder, so the manifest, network and actions load from
 * the same place as the page. It keeps keyboard focus in the chat after the runtime's
 * dialogs, consent cards and partner window cards.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key: what the assistant can do here.
   */
  static GREETING = `I can quote a battery repair at ${SHOP.name} from our price list. Signed-in workshop staff can also ask me for a battery's repair dossier from Tidewheel.`;

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.carryWorkshopToken(booted.engine);
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      AssistantMount.watchWindowCards();
      // Without a key the chat cannot answer yet. This is the same test as the
      // runtime's "API key required" badge in runtime/ui.js.
      const needsKey = !booted.engine.mockLLM && !booted.engine.publisherFundedLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      status.textContent = needsKey
        ? "The assistant needs an AI provider key. Add one in AI model settings below the chat."
        : "The assistant is ready.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Add the workshop token to each turn's private context, and forget cached MCP clients
   * when staff sign in or out, so the next call uses the current token.
   *
   * :param engine: The runtime engine.
   */
  static carryWorkshopToken(engine) {
    const originalStreamTurn = engine.streamTurn.bind(engine);
    engine.streamTurn = (userText, options = {}) => originalStreamTurn(userText, {
      ...options,
      slyData: { ...(options.slyData || {}), ...WorkshopSession.privateContext() },
    });
    WorkshopSession.onChange(() => engine._mcpClients?.clear());
  }

  /**
   * Replace the runtime's general first chat message with GREETING. "New chat" keeps the
   * first message, so the greeting stays for the whole visit.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * Confirm actions with the runtime's own dialog, then put focus back in the chat.
   *
   * :param items: The actions waiting for confirmation.
   * :return: True when the visitor confirms.
   */
  static async review(items) {
    // A partner's action gets the runtime's own dialog, which names the partner.
    const confirmed = await AssistantMount.defaultReview(items);
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner site.
   * Focus the card while it waits, then put focus back in the chat.
   *
   * :param info: What the card shows, such as the partner's label and host and the request.
   * :return: The card's answer, unchanged: "allow", "always" or "decline". The runtime
   *   allows the call when this returns nothing.
   */
  static async consent(info) {
    // defaultConsent() adds the card at once. The card has no role, and the stylesheet
    // hides the status line while it waits, so name the card and focus its title.
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    // Answering the card removes its buttons, so focus may fall to the page body.
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card and focus it, as focusCard() does.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    AssistantMount.focusCard(cards[cards.length - 1]);
  }

  /**
   * Watch the chat for the card the runtime shows before a partner's window opens, such
   * as Tidewheel's window for sharing a battery's health. The runtime adds that card
   * without onConsent, so name and focus it here. Opening the window or cancelling
   * removes the card's buttons, so then put focus back in the chat.
   */
  static watchWindowCards() {
    const messages = document.querySelector("#ns-msgs");
    if (messages) {
      new MutationObserver(AssistantMount.windowCardsChanged).observe(messages, { childList: true, subtree: true });
    }
  }

  /**
   * Focus each new window card, and put focus back in the chat once one is answered.
   *
   * :param records: The chat's mutation records.
   */
  static windowCardsChanged(records) {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) {
          continue;
        }
        if (node.classList.contains("ns-action-window")) {
          AssistantMount.focusCard(node);
        } else if (node.classList.contains("ns-consent-done") && node.closest(".ns-action-window")) {
          AssistantMount.keepFocusInChat();
        }
      }
    }
  }

  /**
   * Name a card in the chat after its title, for screen readers. Move focus to that title
   * when focus is in the chat or on the page body, not from the page's own form.
   *
   * :param card: The card, or undefined when there is none.
   */
  static focusCard(card) {
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // A visitor typing in the page's own form keeps focus, and their keystrokes.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    // tabIndex -1 lets the title take focus. Enter cannot activate a title, so a stray
    // Enter answers nothing.
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Put focus back in the chat input when a dialog or the consent card left it on the
   * page body. A chat form disables its controls when it is sent, so focus can fall to
   * the body, and the next Tab would start at the top of the page.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
