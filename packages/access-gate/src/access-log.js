import { CanonicalJson } from "./canonical-json.js";
import { PassportCrypto } from "./passport-crypto.js";

/**
 * A hash-chained log of releases and refusals, so that a changed or deleted entry shows.
 *
 * Each record is {entry, previous_hash, hash}. The hash is the SHA-256 of the previous
 * hash and the canonical JSON of the entry. The first record's previous hash is GENESIS.
 */
export class AccessLog {
  /**
   * The previous hash of the first record.
   */
  static GENESIS = "0".repeat(64);

  /**
   * Make the next record of a chain.
   *
   * :param records: The chain so far, oldest first.
   * :param entry: The plain JSON entry to add, such as a receipt or a refusal.
   * :return: A promise of the new record.
   */
  static async nextRecord(records, entry) {
    const previousHash = records.length ? records[records.length - 1].hash : AccessLog.GENESIS;
    const recordHash = await PassportCrypto.sha256Hex(previousHash + CanonicalJson.stringify(entry));
    return { entry: entry, previous_hash: previousHash, hash: recordHash };
  }

  /**
   * Check a whole chain.
   *
   * :param records: The chain, oldest first.
   * :return: A promise of {ok: true} or {ok: false, index, reason}.
   */
  static async verifyChain(records) {
    let expectedPrevious = AccessLog.GENESIS;
    for (let recordIndex = 0; recordIndex < records.length; recordIndex += 1) {
      const record = records[recordIndex];
      if (record.previous_hash !== expectedPrevious) {
        return { ok: false, index: recordIndex, reason: "A record is missing or out of order." };
      }
      const recomputedHash = await PassportCrypto.sha256Hex(record.previous_hash + CanonicalJson.stringify(record.entry));
      if (recomputedHash !== record.hash) {
        return { ok: false, index: recordIndex, reason: "A record was changed after it was written." };
      }
      expectedPrevious = record.hash;
    }
    return { ok: true };
  }
}
