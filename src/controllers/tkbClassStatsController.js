"use strict";

const createPoolConnection = require("../config/databasePool");
const { getHeDaoTaoNameMap } = require("../helpers/heDaoTaoHelper");
const {
  toLookupKey,
  loadLecturerMaps,
  validateAndClassifyLecturer,
  splitCourseNameAndClass,
  calculateCoHuuDinhMuc,
  matchesHeDaoTaoFilter,
} = require("../helpers/tkbLecturerHelper");

const DEFAULT_CO_HUU_GIANG_DAY = 280;
const DEFAULT_CO_HUU_VUOT_GIO = 280;

/**
 * Convert numeric/string QC value into exact integer hundredths to avoid float drift.
 * @param {*} value
 * @returns {number}
 */
function toHundredths(value) {
  if (value === null || value === undefined || value === "") return 0;
  const cleaned = String(value).trim().replace(",", ".");
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

/**
 * Convert integer hundredths back to a 2-decimal number.
 * @param {number} hundredths
 * @returns {number}
 */
function fromHundredths(hundredths) {
  return Number((hundredths / 100).toFixed(2));
}

/**
 * Render the TKB lecturer class statistics page (2 tabs: GVM & GV Cơ hữu).
 */
const renderTkbStatsPage = async (req, res) => {
  res.render("tkb.thongKeLopTheoGv.ejs");
};

/**
 * Group validated period rows by lecturer, including cross-department classes
 * for lecturers who teach at least one class in `effectiveDepartment`.
 */
function buildGroupedStats({
  periodRows,
  yearlyHundredthsByKey,
  effectiveDepartment,
  lecturerType,
  dinhMucGvmNormal,
  dinhMucGvmNghiHuu,
  dinhMucCoHuuBase,
  dinhMucCoHuuVuotGio,
}) {
  // 1. Identify which lecturers belong to the selected department (or ALL)
  const qualifyingKeys = new Set();
  for (const item of periodRows) {
    if (item.validation.lecturerType !== lecturerType) continue;
    if (
      effectiveDepartment === "ALL" ||
      String(item.row.major || "").trim() === effectiveDepartment
    ) {
      qualifyingKeys.add(item.lecturerKey);
    }
  }

  // 2. Collect all period classes for those qualifying lecturers (including other khoas)
  const groupsMap = new Map();
  for (const item of periodRows) {
    if (item.validation.lecturerType !== lecturerType) continue;
    if (!qualifyingKeys.has(item.lecturerKey)) continue;

    const { row, validation, lecturerKey } = item;
    const info = validation.lecturerInfo;

    if (!groupsMap.has(lecturerKey)) {
      if (lecturerType === "GVM") {
        const isNghiHuu = Number(info.isNghiHuu) === 1 ? 1 : 0;
        const dinhMuc = isNghiHuu === 1 ? dinhMucGvmNghiHuu : dinhMucGvmNormal;
        groupsMap.set(lecturerKey, {
          lecturerKey,
          giangVien: validation.canonicalName,
          lecturerType: "GVM",
          id_Gvm: info.id_Gvm,
          maPhongBan: info.MaPhongBan || "",
          hoc_vien_duyet:
            info.hoc_vien_duyet !== undefined && info.hoc_vien_duyet !== null
              ? Number(info.hoc_vien_duyet)
              : 1,
          isNghiHuu,
          dinhMuc,
          tongSoTietHundredths: 0,
          tongSoTietCaNam: fromHundredths(
            yearlyHundredthsByKey.get(lecturerKey) || 0
          ),
          courses: [],
        });
      } else {
        const { phanTramMienGiam, dinhMuc } = calculateCoHuuDinhMuc(
          info.PhanTramMienGiam,
          dinhMucCoHuuBase
        );
        const dinhMucToiDa = Number((dinhMuc + dinhMucCoHuuVuotGio).toFixed(2));
        const tongSoTietCaNam = fromHundredths(
          yearlyHundredthsByKey.get(lecturerKey) || 0
        );
        const soTietVuotGio = Math.max(
          0,
          Number((tongSoTietCaNam - dinhMuc).toFixed(2))
        );
        groupsMap.set(lecturerKey, {
          lecturerKey,
          giangVien: validation.canonicalName,
          lecturerType: "CO_HUU",
          id_User: info.id_User,
          maPhongBan: info.MaPhongBan || "",
          phanTramMienGiam,
          lyDoMienGiam: String(info.LyDoMienGiam || "").trim(),
          dinhMuc,
          vuotGio: dinhMucCoHuuVuotGio,
          soTietVuotGio,
          dinhMucToiDa,
          tongSoTietHundredths: 0,
          tongSoTietCaNam,
          courses: [],
        });
      }
    }

    const group = groupsMap.get(lecturerKey);
    const { TenHocPhan, Lop } = splitCourseNameAndClass(row.course_name);
    const qcHundredths = toHundredths(row.qc);
    group.tongSoTietHundredths += qcHundredths;

    group.courses.push({
      id: row.id,
      TenHocPhan,
      Lop,
      courseNameRaw: row.course_name || "",
      SoTinChi: row.credit_hours ?? "",
      Dot: row.dot,
      KiHoc: row.ki_hoc,
      NamHoc: row.nam_hoc,
      NgayBatDau: row.start_date,
      NgayKetThuc: row.end_date,
      SoTiet: fromHundredths(qcHundredths),
      Khoa: row.major || "",
      he_dao_tao: row.he_dao_tao,
    });
  }

  // 3. Finalize totals and sort
  const groups = Array.from(groupsMap.values()).map((group) => {
    group.courses.sort((a, b) => {
      if (Number(a.Dot) !== Number(b.Dot)) return Number(a.Dot) - Number(b.Dot);
      if (Number(a.KiHoc) !== Number(b.KiHoc))
        return Number(a.KiHoc) - Number(b.KiHoc);
      return String(a.TenHocPhan).localeCompare(String(b.TenHocPhan), "vi");
    });

    const tongSoTiet = fromHundredths(group.tongSoTietHundredths);
    delete group.tongSoTietHundredths;
    return {
      ...group,
      tongSoTiet,
    };
  });

  groups.sort((a, b) => {
    if (b.tongSoTietCaNam !== a.tongSoTietCaNam) {
      return b.tongSoTietCaNam - a.tongSoTietCaNam;
    }
    if (b.tongSoTiet !== a.tongSoTiet) {
      return b.tongSoTiet - a.tongSoTiet;
    }
    return a.giangVien.localeCompare(b.giangVien, "vi");
  });

  return groups;
}

/**
 * POST /api/v1/tkb/thong-ke-giang-vien
 * Return TKB-based class statistics for both GVM and GV Cơ hữu in one response.
 */
const getTkbStatsData = async (req, res) => {
  const { dot, ki, nam, department, he_dao_tao } = req.body || {};

  if (!nam) {
    return res
      .status(400)
      .json({ success: false, message: "Thiếu tham số năm học." });
  }

  // Enforce faculty scoping on backend for Khoa accounts
  const sessionIsKhoa = Number(req.session?.isKhoa);
  const sessionMaPhongBan = req.session?.MaPhongBan;
  const effectiveDepartment =
    sessionIsKhoa === 1 && sessionMaPhongBan
      ? String(sessionMaPhongBan).trim()
      : String(department || "ALL").trim() || "ALL";

  let connection;
  try {
    connection = await createPoolConnection();

    const [
      [scheduleRows],
      lecturerMaps,
      [dinhMucRows],
      heDaoTaoNameMap,
    ] = await Promise.all([
      connection.query(
        `SELECT
          id,
          course_name,
          credit_hours,
          major,
          lecturer,
          start_date,
          end_date,
          qc,
          dot,
          ki_hoc,
          nam_hoc,
          he_dao_tao
        FROM course_schedule_details
        WHERE nam_hoc = ?`,
        [nam]
      ),
      loadLecturerMaps(connection),
      connection.query(
        `SELECT GiangDay, GiangDayChuaNghiHuu, GiangDayDaNghiHuu, VuotGio
         FROM sotietdinhmuc
         LIMIT 1`
      ),
      getHeDaoTaoNameMap(connection),
    ]);

    const dmRow = dinhMucRows[0] || {};
    const dinhMucGvmNormal =
      Number(dmRow.GiangDayChuaNghiHuu) || Number(dmRow.GiangDay) || 280;
    const dinhMucGvmNghiHuu = Number(dmRow.GiangDayDaNghiHuu) || 560;
    const dinhMucCoHuuBase =
      Number(dmRow.GiangDay) ||
      Number(dmRow.GiangDayChuaNghiHuu) ||
      DEFAULT_CO_HUU_GIANG_DAY;
    const dinhMucCoHuuVuotGio =
      Number(dmRow.VuotGio) || DEFAULT_CO_HUU_VUOT_GIO;

    // Yearly totals purely from course_schedule_details in this academic year
    const yearlyGvmHundredths = new Map();
    const yearlyCoHuuHundredths = new Map();
    const validPeriodRows = [];
    let invalidPeriodCount = 0;

    const filterDot = String(dot ?? "").trim();
    const filterKi = String(ki ?? "ALL").trim();
    const filterHe = String(he_dao_tao ?? "0").trim();

    for (const row of scheduleRows) {
      const validation = validateAndClassifyLecturer(row.lecturer, lecturerMaps);

      const matchesDot =
        !filterDot ||
        filterDot.toUpperCase() === "ALL" ||
        String(row.dot) === filterDot;
      const matchesKi =
        !filterKi ||
        filterKi.toUpperCase() === "ALL" ||
        String(row.ki_hoc) === filterKi;
      const matchesHe = matchesHeDaoTaoFilter(
        row.he_dao_tao,
        filterHe,
        heDaoTaoNameMap
      );
      const matchesPeriod = matchesDot && matchesKi && matchesHe;

      if (!validation.valid) {
        if (
          matchesPeriod &&
          (effectiveDepartment === "ALL" ||
            String(row.major || "").trim() === effectiveDepartment)
        ) {
          invalidPeriodCount += 1;
        }
        continue;
      }

      const lecturerKey = toLookupKey(validation.canonicalName);
      const qcHundredths = toHundredths(row.qc);

      if (validation.lecturerType === "GVM") {
        yearlyGvmHundredths.set(
          lecturerKey,
          (yearlyGvmHundredths.get(lecturerKey) || 0) + qcHundredths
        );
      } else {
        yearlyCoHuuHundredths.set(
          lecturerKey,
          (yearlyCoHuuHundredths.get(lecturerKey) || 0) + qcHundredths
        );
      }

      if (matchesPeriod) {
        validPeriodRows.push({ row, validation, lecturerKey });
      }
    }

    const gvm = buildGroupedStats({
      periodRows: validPeriodRows,
      yearlyHundredthsByKey: yearlyGvmHundredths,
      effectiveDepartment,
      lecturerType: "GVM",
      dinhMucGvmNormal,
      dinhMucGvmNghiHuu,
    });

    const coHuu = buildGroupedStats({
      periodRows: validPeriodRows,
      yearlyHundredthsByKey: yearlyCoHuuHundredths,
      effectiveDepartment,
      lecturerType: "CO_HUU",
      dinhMucGvmNormal,
      dinhMucGvmNghiHuu,
      dinhMucCoHuuBase,
      dinhMucCoHuuVuotGio,
    });

    return res.json({
      success: true,
      gvm,
      coHuu,
      dinhMuc: {
        normal: dinhMucGvmNormal,
        nghiHuu: dinhMucGvmNghiHuu,
        coHuuBase: dinhMucCoHuuBase,
        coHuuVuotGio: dinhMucCoHuuVuotGio,
      },
      summary: {
        gvmCount: gvm.length,
        coHuuCount: coHuu.length,
        invalidPeriodCount,
      },
    });
  } catch (error) {
    console.error("Error fetching TKB lecturer stats:", error);
    return res
      .status(500)
      .json({ success: false, message: "Internal Server Error" });
  } finally {
    if (connection) connection.release();
  }
};

module.exports = {
  renderTkbStatsPage,
  getTkbStatsData,
};
