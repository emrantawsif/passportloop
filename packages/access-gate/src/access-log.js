import { CanonicalJson } from "./canonical-json.js";
import { PassportCrypto } from "./passport-crypto.js";

/**
 * A hash-chained log of releases and refusals.
 *
 * Each record is {entry, previous_hash, hash}. The hash is the SHA-256 of the previous
 * hash and the canonical JSON of the entry. The first record's previous hash is GENESIS.
 * Changing, removing or reordering a record breaks the chain. Records cut off the end do
 * not, so keep the latest hash elsewhere if that must show too.
 */
export class AccessLog {
  /**
   * The previous hash of the first record.
   */
  static GENESIS = "0".repeat(64);

  /**
   * The last pending append of each chain, so appends to one chain run one at a time.
   */
  static pendingAppends = new WeakMap();

  /**
   * Make the next record of a chain. Callers that may log at the same time use append.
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
   * Add an entry to a chain. Appends to the same chain wait for each other, so two callers
   * that log at once never chain onto the same record.
   *
   * :param records: The chain, oldest first. The new record is pushed onto it.
   * :param entry: The plain JSON entry to add.
   * :return: A promise of the new record.
   */
  static append(records, entry) {
    const previousAppend = AccessLog.pendingAppends.get(records) || Promise.resolve();
    const thisAppend = previousAppend.then(async () => {
      const record = await AccessLog.nextRecord(records, entry);
      records.push(record);
      return record;
    });
    // A failed append must not block later ones. Its own caller still gets the error.
    AccessLog.pendingAppends.set(records, thisAppend.catch(() => null));
    return thisAppend;
  }

  /**
   * Check a chain, or the newest part of one.
   *
   * :param records: The records, oldest first.
   * :param firstPreviousHash: The previous hash the oldest record must carry. GENESIS for a
   *     whole chain, or the hash of the last record dropped from its start.
   * :return: A promise of {ok: true} or {ok: false, index, reason}.
   */
  static async verifyChain(records, firstPreviousHash = AccessLog.GENESIS) {
    let expectedPrevious = firstPreviousHash;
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
