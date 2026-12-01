// The links at the top of every PassportLoop site to all five demo sites and to the code,
// so a visitor can move between the sites.

/**
 * Builds the bar of links to the five demo sites and to the code.
 *
 * The links use the origins in the site config that tools/build_all.mjs writes for each
 * site, so a local build links to the local sites and a deployed build to the deployed
 * ones. The bar is made with createElement and textContent only, so it also works on a
 * page that requires Trusted Types.
 */
export class NetworkBar {
  /**
   * The five demo sites in the order the bar shows them. Each key is the site's key in the
   * site config, and each label is its link's text.
   */
  static SITES = [
    { key: "repaircafe", label: "Repair Café" },
    { key: "tidewheel", label: "Tidewheel Bikes" },
    { key: "quayside", label: "Quayside Volt Repair" },
    { key: "cellbarrow", label: "Cellbarrow Fix-It" },
    { key: "registry", label: "Battery Registry" },
  ];

  /**
   * The public repository with the code of all five sites.
   */
  static CODE_URL = "https://github.com/emrantawsif/passportloop";

  /**
   * Fill an element with the bar, replacing whatever it holds. The bar is a label, a list
   * with a link to each site that has an origin in the site config, and a link to the
   * code. The current site's link has aria-current="page".
   *
   * :param element: The element that holds the bar, such as a nav with an aria-label.
   * :param siteConfig: The site config, with origins by site key and self, the key of the
   *     site the page belongs to.
   * :param currentKey: The key of the site to mark as the current page. Defaults to
   *     siteConfig.self.
   * :return: True when the bar was built, or false when there is no element.
   */
  static mount(element, siteConfig, currentKey = siteConfig?.self) {
    if (!element) {
      return false;
    }
    const pageDocument = element.ownerDocument;
    const origins = siteConfig?.origins || {};
    const barLabel = pageDocument.createElement("span");
    barLabel.className = "network-bar-label";
    barLabel.textContent = "PassportLoop demo";
    const siteList = pageDocument.createElement("ul");
    siteList.className = "network-bar-sites";
    for (const site of NetworkBar.SITES) {
      // A site with no origin in this environment's config gets no link.
      if (origins[site.key]) {
        siteList.append(NetworkBar.siteItem(pageDocument, site, origins[site.key], site.key === currentKey));
      }
    }
    const codeLink = pageDocument.createElement("a");
    codeLink.className = "network-bar-code";
    codeLink.href = NetworkBar.CODE_URL;
    codeLink.textContent = "Code on GitHub";
    element.replaceChildren(barLabel, siteList, codeLink);
    return true;
  }

  /**
   * Make the list item with the link to one site's home page.
   *
   * :param pageDocument: The document that makes the elements.
   * :param site: One entry of SITES.
   * :param origin: The site's origin, such as "https://passportloop-tidewheel-bikes.pages.dev".
   * :param isCurrentSite: True for the site the page belongs to.
   * :return: The li element.
   */
  static siteItem(pageDocument, site, origin, isCurrentSite) {
    const siteLink = pageDocument.createElement("a");
    siteLink.href = `${origin}/`;
    siteLink.textContent = site.label;
    if (isCurrentSite) {
      siteLink.setAttribute("aria-current", "page");
    }
    const listItem = pageDocument.createElement("li");
    listItem.append(siteLink);
    return listItem;
  }
}
