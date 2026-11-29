/**
 * Canonical JSON, so that the same data always gives the same text, digest and signature.
 *
 * Object keys are sorted at every level. Arrays keep their order. Keys whose value is
 * undefined are left out, as JSON.stringify does.
 */
export class CanonicalJson {
  /**
   * Serialise a value as canonical JSON text.
   *
   * :param value: Plain JSON data: objects, arrays, strings, numbers, booleans or null.
   * :return: The canonical JSON text.
   */
  static stringify(value) {
    return JSON.stringify(CanonicalJson.sortValue(value));
  }

  /**
   * Return a copy of a value with every object's keys in sorted order.
   *
   * :param value: Plain JSON data.
   * :return: The sorted copy.
   */
  static sortValue(value) {
    if (Array.isArray(value)) {
      return value.map(CanonicalJson.sortValue);
    }
    if (value !== null && typeof value === "object") {
      const sortedObject = {};
      for (const key of Object.keys(value).sort()) {
        if (value[key] !== undefined) {
          sortedObject[key] = CanonicalJson.sortValue(value[key]);
        }
      }
      return sortedObject;
    }
    return value;
  }
}
