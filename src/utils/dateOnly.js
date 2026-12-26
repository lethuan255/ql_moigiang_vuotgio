const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Normalize a MySQL DATE value (Date object or string) into a plain "YYYY-MM-DD" string
 * using local calendar fields so JSON serialization never shifts dates across timezones.
 */
const toDateOnlyString = (value) => {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (DATE_ONLY_REGEX.test(trimmed)) return trimmed;

    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return trimmed;

    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  return String(value);
};

/**
 * Format a date-only value (YYYY-MM-DD, ISO string, or Date) as DD/MM/YYYY
 * without shifting plain YYYY-MM-DD strings across timezones.
 */
const formatDateOnlyVN = (value) => {
  if (value === null || value === undefined || value === "") {
    return "";
  }

  if (typeof value === "string") {
    const match = value.trim().match(DATE_ONLY_REGEX);
    if (match) {
      return `${match[3]}/${match[2]}/${match[1]}`;
    }
  }

  const normalized = toDateOnlyString(value);
  if (!normalized) return "";
  const match = normalized.match(DATE_ONLY_REGEX);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  return normalized;
};

module.exports = {
  toDateOnlyString,
  formatDateOnlyVN,
};
