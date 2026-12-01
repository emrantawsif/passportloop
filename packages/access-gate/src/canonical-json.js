/**
 * Canonical JSON, so that the same data always gives the same text, digest and signature.
 *
 * Object keys are sorted by plain string comparison (UTF-16 code units) at every level.
 * Arrays keep their order. Keys whose value is undefined are left out, as JSON.stringify
 * does. The text is written key by key. A sorted object would move integer-like keys such
 * as "10" to the front and would lose a "__proto__" member.
 */
export class CanonicalJson {
  /**
   * Serialise a value as canonical JSON text.
   *
   * :param value: Plain JSON data: objects, arrays, strings, numbers, booleans or null.
   * :return: The canonical JSON text.
   */
  static stringify(value) {
    if (Array.isArray(value)) {
      return `[${value.map((item) => (item === undefined ? "null" : CanonicalJson.stringify(item))).join(",")}]`;
    }
    if (value !== null && typeof value === "object") {
      const members = Object.keys(value)
        .sort()
        .filter((key) => value[key] !== undefined)
        .map((key) => `${JSON.stringify(key)}:${CanonicalJson.stringify(value[key])}`);
      return `{${members.join(",")}}`;
    }
    return JSON.stringify(value);
  }

  /**
   * Return a copy of a value with every object's keys in sorted order, for display.
   * Digests and signatures always use stringify.
   *
   * :param value: Plain JSON data.
   * :return: The sorted copy.
   */
  static sortValue(value) {
    if (Array.isArray(value)) {
      return value.map(CanonicalJson.sortValue);
    }
    if (value !== null && typeof value === "object") {
      // Object.fromEntries defines each key as an own member, so "__proto__" stays data.
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .filter((key) => value[key] !== undefined)
          .map((key) => [key, CanonicalJson.sortValue(value[key])]),
      );
    }
    return value;
  }
}
