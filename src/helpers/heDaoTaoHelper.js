"use strict";

/**
 * Load a map of training system ID (trimmed string) -> training system name
 * from the `he_dao_tao` table.
 * @param {object} queryable - MySQL connection or pool supporting `.query()`
 * @returns {Promise<Map<string, string>>}
 */
async function getHeDaoTaoNameMap(queryable) {
  const [rows] = await queryable.query("SELECT id, he_dao_tao FROM he_dao_tao");
  const map = new Map();
  for (const row of rows) {
    if (row.id !== null && row.id !== undefined) {
      map.set(String(row.id).trim(), row.he_dao_tao);
    }
  }
  return map;
}

/**
 * Resolve a raw `he_dao_tao` value (ID or legacy text) to its display name.
 * Preserves existing text values and unknown IDs instead of dropping data.
 * @param {*} rawValue
 * @param {Map<string, string>} heDaoTaoMap
 * @returns {string}
 */
function resolveHeDaoTaoName(rawValue, heDaoTaoMap) {
  if (rawValue === null || rawValue === undefined) return "";
  const key = String(rawValue).trim();
  if (!key) return "";
  if (heDaoTaoMap && heDaoTaoMap.has(key)) {
    return heDaoTaoMap.get(key) ?? "";
  }
  if (heDaoTaoMap && /^\d+$/.test(key)) {
    const normalizedId = String(Number(key));
    if (heDaoTaoMap.has(normalizedId)) {
      return heDaoTaoMap.get(normalizedId) ?? "";
    }
  }
  return String(rawValue);
}

module.exports = {
  getHeDaoTaoNameMap,
  resolveHeDaoTaoName,
};
