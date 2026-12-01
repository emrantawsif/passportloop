// Tests for the bar of links to the five demo sites, run against a small stand-in for the
// DOM, so they need no browser and no build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NetworkBar } from "../packages/site-chrome/src/network-bar.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// In the order of config/sites.prod.json, which is not the bar's order.
const ORIGINS = {
  tidewheel: "https://passportloop-tidewheel-bikes.pages.dev",
  quayside: "https://passportloop-quayside.pages.dev",
  cellbarrow: "https://passportloop-cellbarrow.pages.dev",
  repaircafe: "https://passportloop-repaircafe.pages.dev",
  registry: "https://passportloop-registry.pages.dev",
};
const SITE_CONFIG = {
  environment: "prod",
  origins: ORIGINS,
  self: "repaircafe",
  name: "Marrow Point Repair Café",
  origin: ORIGINS.repaircafe,
};

/**
 * A stand-in for a DOM element with only the parts NetworkBar may use. Setting innerHTML
 * throws, as it does on a page that requires Trusted Types.
 */
class FakeElement {
  /**
   * Make an element.
   *
   * :param tagName: The tag name, such as "a".
   * :param ownerDocument: The fake document that made the element.
   */
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = new Map();
    this.textContent = "";
    this.className = "";
    this.href = "";
  }

  /**
   * Add elements after the current children.
   *
   * :param nodes: The elements to add.
   */
  append(...nodes) {
    this.children.push(...nodes);
  }

  /**
   * Replace all children.
   *
   * :param nodes: The new children.
   */
  replaceChildren(...nodes) {
    this.children = nodes;
  }

  /**
   * Set an attribute.
   *
   * :param name: The attribute's name.
   * :param value: Its value, kept as text.
   */
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  /**
   * Read an attribute.
   *
   * :param name: The attribute's name.
   * :return: Its value, or null when it is not set.
   */
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  /**
   * Refuse HTML text.
   *
   * :param html: The HTML that was about to be set.
   * :raises TypeError: Always.
   */
  set innerHTML(html) {
    throw new TypeError(`NetworkBar must not set innerHTML (${String(html).length} characters).`);
  }
}

/**
 * Make an empty nav element in a fresh stand-in document. Elements know that document as
 * their ownerDocument, as in a browser.
 *
 * :return: The nav element.
 */
function emptyNav() {
  const pageDocument = { createElement: (tagName) => new FakeElement(tagName, pageDocument) };
  return pageDocument.createElement("nav");
}

/**
 * Find the site links in a mounted bar.
 *
 * :param bar: The element the bar was mounted in.
 * :return: The site links, in the bar's order.
 */
function siteLinks(bar) {
  const siteList = bar.children.find((child) => child.className === "network-bar-sites");
  return siteList.children.map((listItem) => listItem.children[0]);
}

/**
 * Name the links marked as the current page.
 *
 * :param bar: The element the bar was mounted in.
 * :return: The text of each site link with aria-current="page".
 */
function currentLabels(bar) {
  return siteLinks(bar).filter((siteLink) => siteLink.getAttribute("aria-current") === "page").map((siteLink) => siteLink.textContent);
}

test("the bar holds its label, the list of sites and the code link, in that order", () => {
  const bar = emptyNav();
  assert.equal(NetworkBar.mount(bar, SITE_CONFIG), true);
  assert.deepEqual(bar.children.map((child) => [child.tagName, child.className]), [
    ["SPAN", "network-bar-label"],
    ["UL", "network-bar-sites"],
    ["A", "network-bar-code"],
  ]);
  assert.equal(bar.children[0].textContent, "PassportLoop demo");
  for (const listItem of bar.children[1].children) {
    assert.equal(listItem.tagName, "LI");
    assert.deepEqual(listItem.children.map((child) => child.tagName), ["A"]);
  }
  assert.equal(bar.children[2].textContent, "Code on GitHub");
  assert.equal(bar.children[2].href, "https://github.com/emrantawsif/passportloop");
  assert.equal(bar.children[2].href, NetworkBar.CODE_URL);
});

test("the five sites are linked in the bar's own order, each to its home page", () => {
  const bar = emptyNav();
  NetworkBar.mount(bar, SITE_CONFIG);
  assert.deepEqual(siteLinks(bar).map((siteLink) => [siteLink.textContent, siteLink.href]), [
    ["Repair Café", "https://passportloop-repaircafe.pages.dev/"],
    ["Tidewheel Bikes", "https://passportloop-tidewheel-bikes.pages.dev/"],
    ["Quayside Volt Repair", "https://passportloop-quayside.pages.dev/"],
    ["Cellbarrow Fix-It", "https://passportloop-cellbarrow.pages.dev/"],
    ["Battery Registry", "https://passportloop-registry.pages.dev/"],
  ]);
  assert.deepEqual(NetworkBar.SITES.map((site) => site.key), ["repaircafe", "tidewheel", "quayside", "cellbarrow", "registry"]);
});

test("only the current site's link is marked as the current page", () => {
  const bar = emptyNav();
  // A current key given here wins over the config's self, which is the café.
  NetworkBar.mount(bar, SITE_CONFIG, "quayside");
  assert.deepEqual(currentLabels(bar), ["Quayside Volt Repair"]);
  const unmarked = siteLinks(bar).filter((siteLink) => siteLink.getAttribute("aria-current") === null);
  assert.equal(unmarked.length, 4);
  assert.equal(bar.children[2].getAttribute("aria-current"), null, "the code link is never the current page");
});

test("with no current key given, the site named in the config's self is marked", () => {
  const bar = emptyNav();
  NetworkBar.mount(bar, { ...SITE_CONFIG, self: "registry" });
  assert.deepEqual(currentLabels(bar), ["Battery Registry"]);
  NetworkBar.mount(bar, SITE_CONFIG);
  assert.deepEqual(currentLabels(bar), ["Repair Café"]);
});

test("a site with no origin in the config gets no link", () => {
  const origins = { ...ORIGINS, registry: "" };
  delete origins.cellbarrow;
  const bar = emptyNav();
  assert.equal(NetworkBar.mount(bar, { ...SITE_CONFIG, origins: origins }), true);
  assert.deepEqual(siteLinks(bar).map((siteLink) => siteLink.textContent), ["Repair Café", "Tidewheel Bikes", "Quayside Volt Repair"]);
});

test("with no site config the bar keeps its label and the code link and lists no site", () => {
  const bar = emptyNav();
  assert.equal(NetworkBar.mount(bar, undefined), true);
  assert.equal(bar.children.length, 3);
  assert.deepEqual(siteLinks(bar), []);
  assert.equal(bar.children[2].href, NetworkBar.CODE_URL);
});

test("a missing element returns false", () => {
  assert.equal(NetworkBar.mount(null, SITE_CONFIG), false);
  assert.equal(NetworkBar.mount(undefined, SITE_CONFIG, "tidewheel"), false);
  assert.equal(NetworkBar.mount(null, undefined), false, "a missing config does not throw either");
});

test("mounting again replaces everything in the element", () => {
  const bar = emptyNav();
  bar.append(bar.ownerDocument.createElement("p"));
  NetworkBar.mount(bar, SITE_CONFIG);
  NetworkBar.mount(bar, SITE_CONFIG, "tidewheel");
  assert.deepEqual(bar.children.map((child) => child.tagName), ["SPAN", "UL", "A"]);
  assert.equal(siteLinks(bar).length, 5);
  assert.deepEqual(currentLabels(bar), ["Tidewheel Bikes"]);
});

test("each site in the local and the deployed config gets a link, and each site marks its own", () => {
  for (const environmentName of ["local", "prod"]) {
    const environment = JSON.parse(readFileSync(join(REPO_ROOT, "config", `sites.${environmentName}.json`), "utf8"));
    // The same origins map that tools/build_all.mjs puts in each site's site-config.js.
    const origins = Object.fromEntries(Object.entries(environment.sites).map(([siteKey, site]) => [siteKey, site.origin]));
    const expectedHrefs = Object.values(origins).map((origin) => `${origin}/`).sort();
    for (const siteKey of Object.keys(origins)) {
      const bar = emptyNav();
      NetworkBar.mount(bar, { origins: origins, self: siteKey });
      const links = siteLinks(bar);
      assert.deepEqual(links.map((siteLink) => siteLink.href).sort(), expectedHrefs, `${environmentName} config, on ${siteKey}`);
      const marked = links.filter((siteLink) => siteLink.getAttribute("aria-current") === "page");
      assert.deepEqual(marked.map((siteLink) => siteLink.href), [`${origins[siteKey]}/`], `${environmentName} config, on ${siteKey}`);
    }
  }
});
