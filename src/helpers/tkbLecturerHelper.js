"use strict";

const { resolveHeDaoTaoName } = require("./heDaoTaoHelper");

const VALIDATION_STATUS = {
  VALID: "VALID",
  EMPTY_OR_GENERIC: "EMPTY_OR_GENERIC",
  MULTIPLE_LECTURERS: "MULTIPLE_LECTURERS",
  GVM_NOT_FOUND: "GVM_NOT_FOUND",
  GVM_STOPPED: "GVM_STOPPED",
  CO_HUU_MISSING_GVM_TAG: "CO_HUU_MISSING_GVM_TAG",
  CO_HUU_NOT_FOUND: "CO_HUU_NOT_FOUND",
  CO_HUU_STOPPED: "CO_HUU_STOPPED",
};

const GENERIC_LECTURER_NAMES = new Set([
  "giảng viên",
  "giảng viên mời",
  "giảng viên mới",
  "giảng viên cơ hữu",
  "gv",
  "gv mời",
  "gv mới",
  "gvm",
  "gvmời",
  "chưa phân công",
  "chưa có",
  "chưa xác định",
  "không",
  "none",
  "null",
  "n/a",
  "-",
  "--",
]);

const GVM_TAG_REGEX = /\(\s*gvm\s*\)/i;
const GVM_TAG_GLOBAL_REGEX = /\(\s*gvm\s*\)/gi;
const ACADEMIC_TITLE_PREFIX_REGEX =
  /^(?:(?:pgs|gs|ts|ths|ks|cn|gv|ncs)(?:\.\s*|\s+))+/i;

/**
 * Normalize Unicode to NFC, strip zero-width characters, and collapse whitespace.
 * @param {*} value
 * @returns {string}
 */
function normalizeUnicodeName(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Convert a name into a normalized lowercase lookup key.
 * @param {*} value
 * @returns {string}
 */
function toLookupKey(value) {
  return normalizeUnicodeName(value).toLowerCase();
}

/**
 * Strip Vietnamese academic titles/ranks from the beginning of a name
 * while preserving disambiguation parentheses (e.g. "(CNTT)", "(1)").
 * @param {string} name
 * @returns {string}
 */
function stripAcademicTitles(name) {
  let cleaned = normalizeUnicodeName(name);
  let previous = "";
  while (cleaned !== previous) {
    previous = cleaned;
    cleaned = cleaned.replace(ACADEMIC_TITLE_PREFIX_REGEX, "").trim();
  }
  return cleaned;
}

/**
 * Split a lecturer string by separators (; , / newline) outside of parentheses.
 * @param {string} raw
 * @returns {string[]}
 */
function splitLecturersOutsideParens(raw) {
  const parts = [];
  let current = "";
  let depth = 0;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "(") {
      depth++;
      current += ch;
    } else if (ch === ")") {
      if (depth > 0) depth--;
      current += ch;
    } else if (
      depth === 0 &&
      (ch === ";" || ch === "," || ch === "/" || ch === "\n" || ch === "\r")
    ) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = "";
    } else {
      current += ch;
    }
  }

  const last = current.trim();
  if (last) parts.push(last);
  return parts;
}

/**
 * Build O(1) lookup maps for invited lecturers (gvmoi) and permanent staff (nhanvien).
 * Prefers active records (TinhTrangGiangDay != 0) if duplicate names exist.
 *
 * @param {Array<object>} gvmRows
 * @param {Array<object>} nhanVienRows
 * @returns {{ gvmMap: Map<string, object>, nvMap: Map<string, object> }}
 */
function buildLecturerMaps(gvmRows = [], nhanVienRows = []) {
  const gvmMap = new Map();
  for (const row of gvmRows) {
    if (!row || !row.HoTen) continue;
    const key = toLookupKey(row.HoTen);
    if (!key) continue;
    const existing = gvmMap.get(key);
    if (
      !existing ||
      (Number(existing.TinhTrangGiangDay) === 0 &&
        Number(row.TinhTrangGiangDay) === 1)
    ) {
      gvmMap.set(key, row);
    }
  }

  const nvMap = new Map();
  for (const row of nhanVienRows) {
    if (!row || !row.TenNhanVien) continue;
    const key = toLookupKey(row.TenNhanVien);
    if (!key) continue;
    const existing = nvMap.get(key);
    if (
      !existing ||
      (Number(existing.TinhTrangGiangDay) === 0 &&
        Number(row.TinhTrangGiangDay) !== 0)
    ) {
      nvMap.set(key, row);
    }
  }

  return { gvmMap, nvMap };
}

/**
 * Look up a candidate lecturer name in a map (exact normalized first, then title-stripped).
 * @param {Map<string, object>} map
 * @param {string} name
 * @returns {object|null}
 */
function findInLecturerMap(map, name) {
  if (!map || !name) return null;
  const exactKey = toLookupKey(name);
  if (map.has(exactKey)) {
    return map.get(exactKey);
  }
  const strippedKey = toLookupKey(stripAcademicTitles(name));
  if (strippedKey && strippedKey !== exactKey && map.has(strippedKey)) {
    return map.get(strippedKey);
  }
  return null;
}

/**
 * Validate, normalize, and classify a lecturer value from `course_schedule_details.lecturer`.
 *
 * Rules:
 * - Empty or generic placeholder -> invalid (EMPTY_OR_GENERIC)
 * - Contains >= 2 lecturer names -> invalid (MULTIPLE_LECTURERS)
 * - Contains `(GVM)` -> GVM; must match active record in `gvmoi`
 * - Does not contain `(GVM)` -> CO_HUU; must match active record in `nhanvien`
 *
 * @param {*} rawLecturer
 * @param {{ gvmMap: Map<string, object>, nvMap: Map<string, object> }} maps
 */
function validateAndClassifyLecturer(rawLecturer, maps = {}) {
  const gvmMap = maps.gvmMap || new Map();
  const nvMap = maps.nvMap || new Map();

  const rawNormalized = normalizeUnicodeName(rawLecturer);
  if (!rawNormalized) {
    return {
      valid: false,
      status: VALIDATION_STATUS.EMPTY_OR_GENERIC,
      severity: "error",
      lecturerType: null,
      canonicalName: "",
      lecturerInfo: null,
      warning: "Chưa điền tên giảng viên theo TKB (không tính tiết)",
    };
  }

  // Split by multi-lecturer separators before collapsing newlines
  const rawWithNewlines = String(rawLecturer)
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim();
  const parts = splitLecturersOutsideParens(rawWithNewlines);
  const gvmTagMatches = rawNormalized.match(GVM_TAG_GLOBAL_REGEX) || [];

  if (parts.length > 1 || gvmTagMatches.length > 1) {
    return {
      valid: false,
      status: VALIDATION_STATUS.MULTIPLE_LECTURERS,
      severity: "error",
      lecturerType: null,
      canonicalName: "",
      lecturerInfo: null,
      warning:
        "Ô giảng viên ghi từ 2 tên trở lên — chỉ được điền đúng 1 giảng viên (không tính tiết)",
    };
  }

  const singleEntry = normalizeUnicodeName(parts[0] || rawNormalized);
  if (GENERIC_LECTURER_NAMES.has(singleEntry.toLowerCase())) {
    return {
      valid: false,
      status: VALIDATION_STATUS.EMPTY_OR_GENERIC,
      severity: "error",
      lecturerType: null,
      canonicalName: "",
      lecturerInfo: null,
      warning: "Chưa điền tên giảng viên cụ thể (không tính tiết)",
    };
  }

  const hasGvmTag = GVM_TAG_REGEX.test(singleEntry);

  if (hasGvmTag) {
    const nameWithoutTag = normalizeUnicodeName(
      singleEntry.replace(GVM_TAG_GLOBAL_REGEX, " ")
    );
    const cleanedName = stripAcademicTitles(nameWithoutTag);

    if (
      !cleanedName ||
      GENERIC_LECTURER_NAMES.has(nameWithoutTag.toLowerCase()) ||
      GENERIC_LECTURER_NAMES.has(cleanedName.toLowerCase())
    ) {
      return {
        valid: false,
        status: VALIDATION_STATUS.EMPTY_OR_GENERIC,
        severity: "error",
        lecturerType: "GVM",
        canonicalName: "",
        lecturerInfo: null,
        warning: "Chưa điền tên giảng viên mời cụ thể (không tính tiết)",
      };
    }

    const matchedGvm = findInLecturerMap(gvmMap, nameWithoutTag);
    if (!matchedGvm) {
      return {
        valid: false,
        status: VALIDATION_STATUS.GVM_NOT_FOUND,
        severity: "warning",
        lecturerType: "GVM",
        canonicalName: cleanedName,
        lecturerInfo: null,
        warning: `Giảng viên mời "${cleanedName}" chưa có trong danh sách giảng viên mời (không tính tiết)`,
      };
    }

    if (Number(matchedGvm.TinhTrangGiangDay) === 0) {
      return {
        valid: false,
        status: VALIDATION_STATUS.GVM_STOPPED,
        severity: "error",
        lecturerType: "GVM",
        canonicalName: normalizeUnicodeName(matchedGvm.HoTen),
        lecturerInfo: matchedGvm,
        warning: `Giảng viên mời "${normalizeUnicodeName(matchedGvm.HoTen)}" đã ngừng giảng dạy (không tính tiết)`,
      };
    }

    return {
      valid: true,
      status: VALIDATION_STATUS.VALID,
      severity: "ok",
      lecturerType: "GVM",
      canonicalName: normalizeUnicodeName(matchedGvm.HoTen),
      lecturerInfo: matchedGvm,
      warning: "",
    };
  }

  // No (GVM) tag -> classify as permanent lecturer (Cơ hữu)
  const cleanedName = stripAcademicTitles(singleEntry);
  if (!cleanedName || GENERIC_LECTURER_NAMES.has(cleanedName.toLowerCase())) {
    return {
      valid: false,
      status: VALIDATION_STATUS.EMPTY_OR_GENERIC,
      severity: "error",
      lecturerType: "CO_HUU",
      canonicalName: "",
      lecturerInfo: null,
      warning: "Chưa điền tên giảng viên cụ thể (không tính tiết)",
    };
  }

  const matchedNv = findInLecturerMap(nvMap, singleEntry);
  if (!matchedNv) {
    // Check if this name actually exists in gvmoi so we can provide a sharper warning
    const maybeGvm = findInLecturerMap(gvmMap, singleEntry);
    if (maybeGvm) {
      return {
        valid: false,
        status: VALIDATION_STATUS.CO_HUU_MISSING_GVM_TAG,
        severity: "warning",
        lecturerType: null,
        canonicalName: normalizeUnicodeName(maybeGvm.HoTen),
        lecturerInfo: null,
        warning: `Giảng viên "${normalizeUnicodeName(maybeGvm.HoTen)}" thuộc danh sách GVM nhưng thiếu ký hiệu (GVM) (không tính tiết)`,
      };
    }

    return {
      valid: false,
      status: VALIDATION_STATUS.CO_HUU_NOT_FOUND,
      severity: "warning",
      lecturerType: "CO_HUU",
      canonicalName: cleanedName,
      lecturerInfo: null,
      warning: `Không tìm thấy "${cleanedName}" trong danh sách giảng viên cơ hữu (nếu là GVM cần thêm (GVM))`,
    };
  }

  if (Number(matchedNv.TinhTrangGiangDay) === 0) {
    return {
      valid: false,
      status: VALIDATION_STATUS.CO_HUU_STOPPED,
      severity: "error",
      lecturerType: "CO_HUU",
      canonicalName: normalizeUnicodeName(matchedNv.TenNhanVien),
      lecturerInfo: matchedNv,
      warning: `Giảng viên cơ hữu "${normalizeUnicodeName(matchedNv.TenNhanVien)}" đã ngừng giảng dạy (không tính tiết)`,
    };
  }

  return {
    valid: true,
    status: VALIDATION_STATUS.VALID,
    severity: "ok",
    lecturerType: "CO_HUU",
    canonicalName: normalizeUnicodeName(matchedNv.TenNhanVien),
    lecturerInfo: matchedNv,
    warning: "",
  };
}

/**
 * Split `course_name` from `course_schedule_details` into course title (`TenHocPhan`)
 * and class code (`Lop`), matching the convention used in `importController.tachLopHocPhan`.
 *
 * Example: "An toàn mạng - 1-26 (AT20A)" -> { TenHocPhan: "An toàn mạng", Lop: "AT20A" }
 *
 * @param {*} courseName
 * @returns {{ TenHocPhan: string, Lop: string }}
 */
function splitCourseNameAndClass(courseName) {
  const normalized = normalizeUnicodeName(courseName);
  if (!normalized) {
    return { TenHocPhan: "", Lop: "" };
  }

  const parenMatches = [...normalized.matchAll(/\(\s*([^()]+?)\s*\)/g)];
  const lastParen =
    parenMatches.length > 0 ? parenMatches[parenMatches.length - 1] : null;
  const Lop = lastParen ? lastParen[1].trim() : "";

  let temp = normalized;
  if (lastParen) {
    const beforeParen = normalized.slice(0, lastParen.index);
    const afterParen = normalized.slice(lastParen.index + lastParen[0].length);
    const infoMatch = beforeParen.match(/-\s*(\d+)-(\d+)(?:-\d+)?\s*$/);
    if (infoMatch) {
      temp = beforeParen.slice(0, infoMatch.index) + afterParen;
    } else {
      temp = beforeParen + afterParen;
    }
  }

  const TenHocPhan = temp
    .replace(/\s*-\s*$/g, "")
    .replace(/\s*-\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    TenHocPhan: TenHocPhan || normalized,
    Lop,
  };
}

/**
 * Parse percentage reduction and compute permanent lecturer's annual quota.
 * Formula: baseDinhMuc * (100 - PhanTramMienGiam) / 100 (default base = 280 from sotietdinhmuc.GiangDay).
 *
 * @param {*} phanTramMienGiam
 * @param {number} [baseDinhMuc=280]
 * @returns {{ phanTramMienGiam: number, dinhMuc: number }}
 */
function calculateCoHuuDinhMuc(phanTramMienGiam, baseDinhMuc = 280) {
  let pct = 0;
  if (phanTramMienGiam !== null && phanTramMienGiam !== undefined) {
    const cleaned = String(phanTramMienGiam).replace("%", "").replace(",", ".").trim();
    const parsed = parseFloat(cleaned);
    if (!Number.isNaN(parsed)) {
      pct = Math.max(0, Math.min(100, parsed));
    }
  }
  const base = Number(baseDinhMuc) > 0 ? Number(baseDinhMuc) : 280;
  const dinhMuc = Number(((base * (100 - pct)) / 100).toFixed(2));
  return { phanTramMienGiam: pct, dinhMuc };
}

/**
 * Check whether a row's `he_dao_tao` matches the selected filter value,
 * supporting both numeric IDs ("1", 1, "01") and legacy display names ("Đại học (Đóng học phí)").
 *
 * @param {*} rowHeDaoTao
 * @param {*} filterHeDaoTao
 * @param {Map<string, string>} heDaoTaoNameMap
 * @returns {boolean}
 */
function matchesHeDaoTaoFilter(rowHeDaoTao, filterHeDaoTao, heDaoTaoNameMap) {
  const filterKey = normalizeUnicodeName(filterHeDaoTao);
  if (!filterKey || filterKey === "0" || filterKey.toUpperCase() === "ALL") {
    return true;
  }

  const rowKey = normalizeUnicodeName(rowHeDaoTao);
  if (!rowKey) return false;

  if (rowKey === filterKey) return true;

  if (/^\d+$/.test(rowKey) && /^\d+$/.test(filterKey)) {
    if (Number(rowKey) === Number(filterKey)) return true;
  }

  if (heDaoTaoNameMap) {
    const resolvedRow = normalizeUnicodeName(
      resolveHeDaoTaoName(rowKey, heDaoTaoNameMap)
    ).toLowerCase();
    const resolvedFilter = normalizeUnicodeName(
      resolveHeDaoTaoName(filterKey, heDaoTaoNameMap)
    ).toLowerCase();
    if (resolvedRow && resolvedFilter && resolvedRow === resolvedFilter) {
      return true;
    }
  }

  return false;
}

/**
 * Fetch active/all lecturer lookup maps directly from a MySQL connection/pool.
 * @param {object} queryable
 * @returns {Promise<{ gvmMap: Map<string, object>, nvMap: Map<string, object> }>}
 */
async function loadLecturerMaps(queryable) {
  const [[gvmRows], [nvRows]] = await Promise.all([
    queryable.query(
      `SELECT id_Gvm, HoTen, MaPhongBan, hoc_vien_duyet, isNghiHuu, TinhTrangGiangDay
       FROM gvmoi
       WHERE id_Gvm != 1`
    ),
    queryable.query(
      `SELECT id_User, TenNhanVien, MaPhongBan, PhanTramMienGiam, LyDoMienGiam, TinhTrangGiangDay
       FROM nhanvien`
    ),
  ]);

  return buildLecturerMaps(gvmRows, nvRows);
}

module.exports = {
  VALIDATION_STATUS,
  normalizeUnicodeName,
  toLookupKey,
  stripAcademicTitles,
  splitLecturersOutsideParens,
  buildLecturerMaps,
  validateAndClassifyLecturer,
  splitCourseNameAndClass,
  calculateCoHuuDinhMuc,
  matchesHeDaoTaoFilter,
  loadLecturerMaps,
};
