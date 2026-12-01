const { STATS_SCOPE, normalizeStatsScope } = require("../../config/nckh_v3/statsScope");

const TABLE_CHUNG = "nckh_chung";
const TABLE_SO_TIET = "nckh_so_tiet";

/**
 * Build common WHERE clause for year range / single year and approval scope.
 */
const buildStatsWhere = (namHoc, scope = STATS_SCOPE.OFFICIAL, yearRange = {}) => {
  const fromYear = Number(yearRange.fromYear);
  const toYear = Number(yearRange.toYear);
  const hasYearRange =
    yearRange.fromYear !== null &&
    yearRange.fromYear !== undefined &&
    yearRange.toYear !== null &&
    yearRange.toYear !== undefined &&
    Number.isInteger(fromYear) &&
    Number.isInteger(toYear);

  const conditions = hasYearRange
    ? ["CAST(SUBSTRING(TRIM(c.nam_hoc), 1, 4) AS UNSIGNED) BETWEEN ? AND ?"]
    : ["(c.nam_hoc = ? OR REPLACE(c.nam_hoc, ' ', '') = REPLACE(?, ' ', ''))"];
  const params = hasYearRange ? [fromYear, toYear] : [namHoc, namHoc];

  if (normalizeStatsScope(scope) === STATS_SCOPE.OFFICIAL) {
    conditions.push("c.khoa_duyet = 1", "c.vien_nc_duyet = 1");
  }

  return { where: conditions.join(" AND "), params };
};

/**
 * Fetch all lecturers with resolved department info for the filter dropdown.
 */
const listLecturersForFilter = async (connection) => {
  const query = `
    SELECT
      nv.id_User AS id,
      nv.MaNhanVien,
      nv.TenNhanVien,
      COALESCE(pb.MaPhongBan, pb_code.MaPhongBan, nv.MaPhongBan) AS MaPhongBan,
      COALESCE(pb.id, pb_code.id) AS khoaId,
      COALESCE(pb.TenPhongBan, pb_code.TenPhongBan) AS TenPhongBan
    FROM nhanvien nv
    LEFT JOIN phongban pb ON pb.id = nv.phongban_id
    LEFT JOIN phongban pb_code ON nv.phongban_id IS NULL AND pb_code.MaPhongBan = nv.MaPhongBan
    WHERE nv.TenNhanVien IS NOT NULL AND TRIM(nv.TenNhanVien) <> ''
    ORDER BY nv.TenNhanVien ASC
  `;
  const [rows] = await connection.execute(query);
  return rows;
};

/**
 * Fetch full nckh_chung rows filtered by scope, year(s), optional type, optional khoaId, optional lecturerId.
 */
const listDetailRecords = async (
  connection,
  { namHoc, fromYear, toYear, loaiNckh = "ALL", khoaId = "ALL", lecturerId = null, scope = STATS_SCOPE.OFFICIAL }
) => {
  const { where, params } = buildStatsWhere(namHoc, scope, { fromYear, toYear });
  const conditions = [where];

  if (loaiNckh && loaiNckh !== "ALL") {
    conditions.push("c.loai_nckh = ?");
    params.push(loaiNckh);
  }

  const safeKhoaId = String(khoaId || "ALL").trim();
  if (safeKhoaId !== "ALL") {
    const numKhoaId = Number(safeKhoaId);
    if (!Number.isInteger(numKhoaId) || numKhoaId <= 0) {
      throw new Error("khoaId không hợp lệ");
    }
    conditions.push(`
      EXISTS (
        SELECT 1
        FROM ${TABLE_SO_TIET} st_k
        INNER JOIN nhanvien nv_k ON nv_k.id_User = st_k.nhanvien_id
        LEFT JOIN phongban pb_k ON (pb_k.id = nv_k.phongban_id OR pb_k.MaPhongBan = nv_k.MaPhongBan)
        WHERE st_k.nckh_id = c.id AND pb_k.id = ?
      )
    `);
    params.push(numKhoaId);
  }

  if (lecturerId !== null && lecturerId !== undefined && String(lecturerId).trim() !== "") {
    const numLecturerId = Number(lecturerId);
    if (!Number.isInteger(numLecturerId) || numLecturerId <= 0) {
      throw new Error("lecturerId không hợp lệ");
    }
    conditions.push(`
      EXISTS (
        SELECT 1
        FROM ${TABLE_SO_TIET} st_l
        WHERE st_l.nckh_id = c.id AND st_l.nhanvien_id = ?
      )
    `);
    params.push(numLecturerId);
  }

  const query = `
    SELECT c.*
    FROM ${TABLE_CHUNG} c
    WHERE ${conditions.join(" AND ")}
    ORDER BY c.nam_hoc DESC, c.id DESC
  `;

  const [rows] = await connection.execute(query, params);
  return rows;
};

/**
 * Fetch all participants with department details for a list of nckh_chung IDs.
 * Uses non-duplicating phongban join (prefers nv.phongban_id, falls back to nv.MaPhongBan).
 */
const listParticipantsByNckhIds = async (connection, nckhIds) => {
  const ids = (Array.isArray(nckhIds) ? nckhIds : [])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);

  if (ids.length === 0) {
    return [];
  }

  const placeholders = ids.map(() => "?").join(", ");
  const query = `
    SELECT
      st.id,
      st.nckh_id,
      st.nhanvien_id,
      st.ten_ngoai,
      st.don_vi_ngoai,
      st.vai_tro,
      st.so_tiet,
      st.nam_thuc_hien,
      nv.TenNhanVien,
      nv.MaNhanVien,
      COALESCE(pb.id, pb_code.id) AS pb_id,
      COALESCE(pb.MaPhongBan, pb_code.MaPhongBan, nv.MaPhongBan) AS pb_ma,
      COALESCE(pb.TenPhongBan, pb_code.TenPhongBan) AS pb_ten
    FROM ${TABLE_SO_TIET} st
    LEFT JOIN nhanvien nv ON nv.id_User = st.nhanvien_id
    LEFT JOIN phongban pb ON pb.id = nv.phongban_id
    LEFT JOIN phongban pb_code ON nv.phongban_id IS NULL AND pb_code.MaPhongBan = nv.MaPhongBan
    WHERE st.nckh_id IN (${placeholders})
    ORDER BY st.nckh_id ASC, st.nam_thuc_hien ASC, st.id ASC
  `;

  const [rows] = await connection.execute(query, ids);
  return rows;
};

module.exports = {
  listLecturersForFilter,
  listDetailRecords,
  listParticipantsByNckhIds,
};
