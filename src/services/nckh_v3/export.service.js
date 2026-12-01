const ExcelJS = require("exceljs");
const createPoolConnection = require("../../config/databasePool");
const exportRepo = require("../../repositories/nckh_v3/export.repo");
const statsService = require("./stats.service");
const detailStatsService = require("./detailStats.service");
const { STATS_SCOPE } = require("../../config/nckh_v3/statsScope");
const { NCKH_TYPE_OPTIONS } = require("../../config/nckh_v3/types");

const resolveExportYearFilter = (namHoc, options = {}) => {
  const hasRange = Boolean(String(options.namHocFrom || "").trim() || String(options.namHocTo || "").trim());
  const yearRange = hasRange
    ? {
        namHocFrom: String(options.namHocFrom || "").trim(),
        namHocTo: String(options.namHocTo || "").trim(),
      }
    : null;
  const resolved = statsService.resolveNamHocFilter(namHoc, yearRange);
  return {
    ...resolved,
    yearRange,
    label: yearRange ? `Từ ${yearRange.namHocFrom} đến ${yearRange.namHocTo}` : resolved.namHoc,
    hasRange: Boolean(resolved.fromYear && resolved.toYear),
  };
};

class ExportService {
  /**
   * Export lecturer statistics to Excel.
   * Each lecturer gets one sheet grouped by NCKH type and a total of their credited hours.
   */
  async exportLecturerStats(namHoc, khoaId, keyword, scope, options = {}) {
    let connection;
    try {
      connection = await createPoolConnection();
      const yearFilter = resolveExportYearFilter(namHoc, options);
      const lecturerId = String(options.lecturerId || "").trim() || null;
      if (lecturerId && (!Number.isInteger(Number(lecturerId)) || Number(lecturerId) <= 0)) {
        throw new Error("lecturerId không hợp lệ");
      }
      
      // 1. Get filtered list of lecturers
      const lecturers = await statsService.getLecturerSummary(
        yearFilter.namHoc,
        lecturerId ? "ALL" : khoaId,
        lecturerId ? "" : keyword,
        scope,
        lecturerId,
        yearFilter.yearRange
      );
      if (!lecturers.length) {
        throw new Error("Không có dữ liệu để xuất");
      }

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "NCKH V3 System";
      workbook.lastModifiedBy = "NCKH V3 System";
      workbook.created = new Date();
      workbook.calcProperties.fullCalcOnLoad = true;

      // 2. Iterate through each lecturer and create a sheet
      for (const lecturer of lecturers) {
        // Sheet name limited to 31 chars and invalid chars replaced
        const safeName = (lecturer.tenNhanVien || "Lecturer")
          .replace(/[*?:\\/\[\]]/g, "")
          .substring(0, 31);
        
        const worksheet = workbook.addWorksheet(safeName);

        // Header info
        worksheet.mergeCells("A1:K1");
        const titleCell = worksheet.getCell("A1");
        titleCell.value = `THỐNG KÊ CHI TIẾT NGHIÊN CỨU KHOA HỌC - NĂM HỌC ${yearFilter.label}`;
        titleCell.font = { size: 14, bold: true };
        titleCell.alignment = { horizontal: "center" };

        worksheet.mergeCells("A2:K2");
        const lecturerInfoCell = worksheet.getCell("A2");
        lecturerInfoCell.value = `Giảng viên: ${lecturer.tenNhanVien} - Khoa: ${lecturer.lecturerKhoaName || "N/A"}`;
        lecturerInfoCell.font = { size: 12, italic: true };
        lecturerInfoCell.alignment = { horizontal: "center" };

        worksheet.addRow([]); // Blank row

        // Get records for this lecturer
        const records = await statsService.getLecturerRecords(
          lecturer.lecturerId,
          yearFilter.namHoc,
          scope,
          yearFilter.yearRange
        );
        
        const headerRow = worksheet.addRow([
          "STT",
          "Năm học",
          "Loại NCKH",
          "Phân loại",
          "Tên công trình",
          "Tên tạp chí / hội thảo",
          "Vai trò",
          "Tiết giảng viên",
          "Tổng tiết công trình",
          "Tác giả chính",
          "Thành viên",
        ]);
        headerRow.font = { bold: true };
        headerRow.eachCell((cell) => {
          cell.border = {
            top: { style: "thin" },
            left: { style: "thin" },
            bottom: { style: "thin" },
            right: { style: "thin" },
          };
          cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E0E0" } };
        });

        const recordsByType = new Map();
        records.forEach((record) => {
          const typeLabel = record.loaiNckhLabel || record.loaiNckh || "Khác";
          if (!recordsByType.has(typeLabel)) recordsByType.set(typeLabel, []);
          recordsByType.get(typeLabel).push(record);
        });

        const groupSubtotalRows = [];
        let sequence = 0;
        for (const [typeLabel, typeRecords] of recordsByType) {
          const groupHeaderRow = worksheet.addRow([`${typeLabel} (${typeRecords.length} công trình)`, "", "", "", "", "", "", "", "", "", ""]);
          worksheet.mergeCells(`A${groupHeaderRow.number}:K${groupHeaderRow.number}`);
          for (let column = 1; column <= 11; column += 1) {
            const cell = groupHeaderRow.getCell(column);
            cell.font = { bold: true, color: { argb: "FF1F4E78" } };
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDDEBF7" } };
            cell.alignment = { horizontal: "left", vertical: "middle" };
            cell.border = {
              top: { style: "thin" },
              left: { style: "thin" },
              bottom: { style: "thin" },
              right: { style: "thin" },
            };
          }
          groupHeaderRow.height = 22;

          const firstGroupDataRow = worksheet.rowCount + 1;
          typeRecords.forEach((rec) => {
            const dataRow = worksheet.addRow([
              ++sequence,
              rec.namHoc,
              rec.loaiNckhLabel || rec.loaiNckh,
              rec.phanLoai,
              rec.tenCongTrinh,
              rec.tenTapChi,
              rec.vaiTroGiangVien,
              Number(rec.soTietGiangVien || 0),
              Number(rec.tongSoTietCongTrinh || 0),
              rec.tacGiaChinh,
              rec.thanhVien,
            ]);
            dataRow.eachCell((cell, colNumber) => {
              cell.border = {
                top: { style: "thin" },
                left: { style: "thin" },
                bottom: { style: "thin" },
                right: { style: "thin" },
              };
              cell.alignment = {
                horizontal: [1, 2, 8, 9].includes(colNumber) ? "center" : "left",
                vertical: "middle",
                wrapText: true,
              };
              if ([8, 9].includes(colNumber)) cell.numFmt = "#,##0.00";
            });
          });

          const lastGroupDataRow = worksheet.rowCount;
          const groupLecturerHours = typeRecords.reduce((total, rec) => total + Number(rec.soTietGiangVien || 0), 0);
          const groupResearchHours = typeRecords.reduce((total, rec) => total + Number(rec.tongSoTietCongTrinh || 0), 0);
          const groupTotalRow = worksheet.addRow([
            `Tổng ${typeLabel}`,
            "",
            "",
            "",
            "",
            "",
            "",
            { formula: `SUM(H${firstGroupDataRow}:H${lastGroupDataRow})`, result: groupLecturerHours },
            { formula: `SUM(I${firstGroupDataRow}:I${lastGroupDataRow})`, result: groupResearchHours },
            "",
            "",
          ]);
          worksheet.mergeCells(`A${groupTotalRow.number}:G${groupTotalRow.number}`);
          groupSubtotalRows.push(groupTotalRow.number);
          groupTotalRow.font = { bold: true };
          groupTotalRow.eachCell((cell, colNumber) => {
            cell.border = {
              top: { style: "thin" },
              left: { style: "thin" },
              bottom: { style: "thin" },
              right: { style: "thin" },
            };
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F9FF" } };
            cell.alignment = { horizontal: [8, 9].includes(colNumber) ? "center" : "left", vertical: "middle" };
            if ([8, 9].includes(colNumber)) cell.numFmt = "#,##0.00";
          });
        }

        const totalLecturerHours = records.reduce((total, rec) => total + Number(rec.soTietGiangVien || 0), 0);
        const totalResearchHours = records.reduce((total, rec) => total + Number(rec.tongSoTietCongTrinh || 0), 0);
        const lecturerHoursCell = {
          formula: groupSubtotalRows.length ? `SUM(${groupSubtotalRows.map((row) => `H${row}`).join(",")})` : "0",
          result: totalLecturerHours,
        };
        const researchHoursCell = {
          formula: groupSubtotalRows.length ? `SUM(${groupSubtotalRows.map((row) => `I${row}`).join(",")})` : "0",
          result: totalResearchHours,
        };
        const totalRow = worksheet.addRow(["TỔNG TIẾT CỦA GIẢNG VIÊN", "", "", "", "", "", "", lecturerHoursCell, researchHoursCell, "", ""]);
        worksheet.mergeCells(`A${totalRow.number}:G${totalRow.number}`);
        totalRow.font = { bold: true };
        totalRow.eachCell((cell, colNumber) => {
          cell.border = {
            top: { style: "thin" },
            left: { style: "thin" },
            bottom: { style: "thin" },
            right: { style: "thin" },
          };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
          cell.alignment = { horizontal: [8, 9].includes(colNumber) ? "center" : "left", vertical: "middle" };
          if ([8, 9].includes(colNumber)) cell.numFmt = "#,##0.00";
        });

        worksheet.views = [{ state: "frozen", ySplit: headerRow.number }];
        // Auto-fit columns
        worksheet.columns = [
          { width: 5 },  // STT
          { width: 16 }, // Năm học
          { width: 22 }, // Loại NCKH
          { width: 24 }, // Phân loại
          { width: 50 }, // Tên công trình
          { width: 40 }, // Tên tạp chí / hội thảo
          { width: 22 }, // Vai trò
          { width: 16 }, // Tiết giảng viên
          { width: 20 }, // Tổng tiết công trình
          { width: 30 }, // Tác giả chính
          { width: 30 }  // Thành viên
        ];
      }

      return workbook;
    } finally {
      if (connection) connection.release();
    }
  }

  /**
   * Export faculty statistics to Excel.
   * If khoaId is 'ALL', create a sheet for each department.
   */
  async exportFacultyStats(namHoc, khoaId, scope, options = {}) {
    let connection;
    try {
      connection = await createPoolConnection();
      const yearFilter = resolveExportYearFilter(namHoc, options);
      const workbook = this._createWorkbook();
      workbook.calcProperties.fullCalcOnLoad = true;

      const faculties = await this._getFacultiesToExport(connection, khoaId);
      if (!faculties.length) {
        throw new Error("Không tìm thấy đơn vị nào để xuất");
      }

      for (const faculty of faculties) {
        const records = await statsService.getFacultyRecords(
          yearFilter.namHoc,
          faculty.id || faculty.khoaId,
          scope,
          yearFilter.yearRange
        );
        if (faculties.length > 1 && (!records || records.length === 0)) continue;

        const sheetName = this._safeSheetName(faculty.TenPhongBan || faculty.tenPhongBan || "Khoa");
        const worksheet = workbook.addWorksheet(sheetName);

        this._renderHeader(
          worksheet,
          `THỐNG KÊ NCKH - KHOA/PHÒNG: ${faculty.TenPhongBan || faculty.tenPhongBan}`,
          yearFilter.label,
          yearFilter.hasRange ? 10 : 9
        );
        this._renderResearchTable(worksheet, records, 5, {
          groupByType: true,
          useFormulas: true,
          includeNamHoc: yearFilter.hasRange,
          includeFacultyTotal: true,
        });
      }

      if (workbook.worksheets.length === 0) {
        throw new Error("Không có dữ liệu công trình để xuất");
      }

      return workbook;
    } finally {
      if (connection) connection.release();
    }
  }

  /**
   * Export institute statistics to Excel.
   * Only institute-wide sheets are included for both official and preview scopes.
   */
  async exportInstituteStats(namHoc, scope, options = {}) {
    let connection;
    try {
      connection = await createPoolConnection();
      const yearFilter = resolveExportYearFilter(namHoc, options);
      const workbook = this._createWorkbook();
      workbook.calcProperties.fullCalcOnLoad = true;

      const instituteSummary = await statsService.getInstituteSummary(yearFilter.namHoc, scope, yearFilter.yearRange);
      const totalSheet = workbook.addWorksheet("Tổng Học viện");
      this._renderInstituteSummary(totalSheet, instituteSummary, yearFilter.label, true);

      // 1. Sheet 1: Toàn Học viện
      const instituteRecords = await statsService.getInstituteRecords(
        yearFilter.namHoc,
        "ALL",
        "ALL",
        scope,
        yearFilter.yearRange
      );
      const overviewSheet = workbook.addWorksheet("Toàn Học viện");
      this._renderHeader(overviewSheet, "THỐNG KÊ TOÀN HỌC VIỆN", yearFilter.label, yearFilter.hasRange ? 9 : 8);
      this._renderResearchTable(overviewSheet, instituteRecords, 5, {
        groupByType: true,
        useFormulas: true,
        includeNamHoc: yearFilter.hasRange,
      });

      return workbook;
    } finally {
      if (connection) connection.release();
    }
  }

  // --- Helpers ---

  _createWorkbook() {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "NCKH V3 System";
    workbook.created = new Date();
    return workbook;
  }

  _safeSheetName(name) {
    return String(name || "Sheet")
      .replace(/[*?:\\/\[\]]/g, "")
      .substring(0, 31);
  }

  _renderHeader(worksheet, title, namHoc, columnCount = 7) {
    const endColumn = this._excelColumnName(columnCount);
    worksheet.mergeCells(`A1:${endColumn}1`);
    const tCell = worksheet.getCell("A1");
    tCell.value = title;
    tCell.font = { size: 14, bold: true };
    tCell.alignment = { horizontal: "center" };

    worksheet.mergeCells(`A2:${endColumn}2`);
    const sCell = worksheet.getCell("A2");
    sCell.value = `Năm học: ${namHoc}`;
    sCell.font = { size: 12, italic: true };
    sCell.alignment = { horizontal: "center" };
  }

  _renderInstituteSummary(worksheet, summary, namHoc, useFormulas = false) {
    worksheet.mergeCells("A1:C1");
    const titleCell = worksheet.getCell("A1");
    titleCell.value = "TỔNG HỢP NCKH TOÀN HỌC VIỆN";
    titleCell.font = { size: 14, bold: true };
    titleCell.alignment = { horizontal: "center" };

    worksheet.mergeCells("A2:C2");
    const yearCell = worksheet.getCell("A2");
    yearCell.value = `Năm học: ${namHoc}`;
    yearCell.font = { size: 12, italic: true };
    yearCell.alignment = { horizontal: "center" };

    worksheet.addRow([]);
    const headerRow = worksheet.addRow(["Loại NCKH", "Số công trình", "Tổng số tiết"]);
    headerRow.font = { bold: true };
    headerRow.eachCell((cell) => {
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E0E0" } };
      cell.alignment = { horizontal: "center", vertical: "middle" };
    });

    const byType = summary?.byType || [];
    byType.forEach((row) => {
      const dataRow = worksheet.addRow([
        row.loaiNckhLabel || row.loaiNckh || "N/A",
        Number(row.soCongTrinh || 0),
        Number(row.tongSoTiet || 0),
      ]);
      dataRow.eachCell((cell, columnNumber) => {
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
        cell.alignment = { horizontal: columnNumber === 1 ? "left" : "center", vertical: "middle" };
        if (columnNumber === 2) cell.numFmt = "#,##0";
        if (columnNumber === 3) cell.numFmt = "#,##0.00";
      });
    });

    const overview = summary?.overview || {};
    const firstTypeRow = headerRow.number + 1;
    const lastTypeRow = worksheet.rowCount;
    const totalWorksCell = useFormulas
      ? {
          formula: byType.length ? `SUM(B${firstTypeRow}:B${lastTypeRow})` : "0",
          result: Number(overview.tongCongTrinh || 0),
        }
      : Number(overview.tongCongTrinh || 0);
    const totalHoursCell = useFormulas
      ? {
          formula: byType.length ? `SUM(C${firstTypeRow}:C${lastTypeRow})` : "0",
          result: Number(overview.tongSoTiet || 0),
        }
      : Number(overview.tongSoTiet || 0);
    const totalRow = worksheet.addRow([
      "TỔNG HỌC VIỆN - TẤT CẢ LOẠI NCKH",
      totalWorksCell,
      totalHoursCell,
    ]);
    totalRow.font = { bold: true };
    totalRow.eachCell((cell, columnNumber) => {
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
      cell.alignment = { horizontal: columnNumber === 1 ? "left" : "center", vertical: "middle" };
      if (columnNumber === 2) cell.numFmt = "#,##0";
      if (columnNumber === 3) cell.numFmt = "#,##0.00";
    });

    worksheet.columns = [{ width: 42 }, { width: 20 }, { width: 20 }];
    worksheet.views = [{ state: "frozen", ySplit: headerRow.number }];
  }

  _excelColumnName(columnNumber) {
    let number = Number(columnNumber);
    let result = "";
    while (number > 0) {
      const remainder = (number - 1) % 26;
      result = String.fromCharCode(65 + remainder) + result;
      number = Math.floor((number - 1) / 26);
    }
    return result || "A";
  }

  _renderResearchTable(worksheet, records, startRow, options = {}) {
    let currentRow = startRow;
    const includeNamHoc = options.includeNamHoc === true;
    const includeFacultyTotal = options.includeFacultyTotal === true;
    const columnCount = includeNamHoc
      ? (includeFacultyTotal ? 10 : 9)
      : (includeFacultyTotal ? 9 : 8);
    const endColumn = this._excelColumnName(columnCount);
    const facultyHoursColumn = includeNamHoc ? 7 : 6;
    const allHoursColumn = includeNamHoc ? 8 : 7;
    const totalHoursColumn = includeNamHoc ? 7 : 6;

    const renderBlock = (rows, title = null) => {
      if (title) {
        worksheet.mergeCells(`A${currentRow}:${endColumn}${currentRow}`);
        const groupCell = worksheet.getCell(`A${currentRow}`);
        groupCell.value = title;
        groupCell.font = { bold: true };
        groupCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0F0F0" } };
        currentRow++;
      }

      const headerRow = worksheet.addRow(includeNamHoc
          ? (includeFacultyTotal
          ? ["STT", "Năm học", "Loại NCKH", "Phân loại", "Tên công trình", "Tên tạp chí / hội thảo", "Tổng tiết (khoa)", "Tổng tiết (all)", "Tác giả chính", "Thành viên"]
          : ["STT", "Năm học", "Loại NCKH", "Phân loại", "Tên công trình", "Tên tạp chí / hội thảo", "Tổng tiết", "Tác giả chính", "Thành viên"])
        : (includeFacultyTotal
          ? ["STT", "Loại NCKH", "Phân loại", "Tên công trình", "Tên tạp chí / hội thảo", "Tổng tiết (khoa)", "Tổng tiết (all)", "Tác giả chính", "Thành viên"]
          : ["STT", "Loại NCKH", "Phân loại", "Tên công trình", "Tên tạp chí / hội thảo", "Tổng tiết", "Tác giả chính", "Thành viên"]));
      headerRow.font = { bold: true };
      headerRow.eachCell(cell => {
        cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E0E0" } };
        cell.alignment = { horizontal: "center" };
      });
      currentRow++;

      rows.forEach((rec, idx) => {
        const facultyTotal = Number(rec.tongSoTietCongTrinh || 0);
        const allTotal = Number(rec.tongSoTietCongTrinhAll ?? rec.tongSoTietCongTrinh ?? 0);
        const dataRow = worksheet.addRow(includeNamHoc
          ? (includeFacultyTotal
            ? [idx + 1, rec.namHoc, rec.loaiNckhLabel, rec.phanLoai, rec.tenCongTrinh, rec.tenTapChi, facultyTotal, allTotal, rec.tacGiaChinh, rec.thanhVien]
            : [idx + 1, rec.namHoc, rec.loaiNckhLabel, rec.phanLoai, rec.tenCongTrinh, rec.tenTapChi, rec.tongSoTietCongTrinh, rec.tacGiaChinh, rec.thanhVien])
          : (includeFacultyTotal
            ? [idx + 1, rec.loaiNckhLabel, rec.phanLoai, rec.tenCongTrinh, rec.tenTapChi, facultyTotal, allTotal, rec.tacGiaChinh, rec.thanhVien]
            : [idx + 1, rec.loaiNckhLabel, rec.phanLoai, rec.tenCongTrinh, rec.tenTapChi, rec.tongSoTietCongTrinh, rec.tacGiaChinh, rec.thanhVien]));
        dataRow.eachCell((cell, colNumber) => {
          cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
          const isHoursColumn = includeFacultyTotal
            ? [facultyHoursColumn, allHoursColumn].includes(colNumber)
            : colNumber === totalHoursColumn;
          if (colNumber === 1 || isHoursColumn) {
            cell.alignment = { horizontal: "center" };
          } else {
            cell.alignment = { horizontal: "left", vertical: "middle", wrapText: true };
          }

          if (isHoursColumn) {
            cell.numFmt = "#,##0.00";
          }
        });
        currentRow++;
      });

      const facultyTotal = rows.reduce((total, rec) => total + Number(rec.tongSoTietCongTrinh || 0), 0);
      const allTotal = rows.reduce((total, rec) => total + Number(rec.tongSoTietCongTrinhAll ?? rec.tongSoTietCongTrinh ?? 0), 0);
      const makeTotalCell = (column, result) => options.useFormulas
        ? {
            formula: rows.length ? `SUM(${column}${headerRow.number + 1}:${column}${worksheet.rowCount})` : "0",
            result,
          }
        : result;
      const totalRow = worksheet.addRow(includeNamHoc
          ? (includeFacultyTotal
          ? ["", "", "", "", `Tổng nhóm (${rows.length} công trình)`, "", makeTotalCell("G", facultyTotal), makeTotalCell("H", allTotal), "", ""]
          : ["", "", "", "", `Tổng nhóm (${rows.length} công trình)`, "", makeTotalCell("G", facultyTotal), "", ""])
        : (includeFacultyTotal
          ? ["", "", "", `Tổng nhóm (${rows.length} công trình)`, "", makeTotalCell("F", facultyTotal), makeTotalCell("G", allTotal), "", ""]
          : ["", "", "", `Tổng nhóm (${rows.length} công trình)`, "", makeTotalCell("F", facultyTotal), "", ""]));
      totalRow.font = { bold: true };
      totalRow.eachCell((cell, colNumber) => {
        cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
        const isHoursColumn = includeFacultyTotal
          ? [facultyHoursColumn, allHoursColumn].includes(colNumber)
          : colNumber === totalHoursColumn;
        cell.alignment = { horizontal: isHoursColumn ? "center" : "left", vertical: "middle" };
        if (isHoursColumn) cell.numFmt = "#,##0.00";
      });
      currentRow++;
      worksheet.addRow([]); currentRow++;
    };

    if (options.groupByType) {
      const groups = this._groupRecordsByType(records);
      for (const [label, gRows] of Object.entries(groups)) {
        renderBlock(gRows, label);
      }
    } else {
      renderBlock(records);
    }

    worksheet.columns = includeNamHoc
        ? (includeFacultyTotal
        ? [
            { width: 5 }, { width: 16 }, { width: 20 }, { width: 30 },
            { width: 50 }, { width: 40 }, { width: 17 }, { width: 17 }, { width: 25 }, { width: 25 },
          ]
        : [
            { width: 5 }, { width: 16 }, { width: 20 }, { width: 30 },
            { width: 50 }, { width: 40 }, { width: 15 }, { width: 25 }, { width: 25 },
          ])
      : (includeFacultyTotal
        ? [
            { width: 5 }, { width: 20 }, { width: 30 }, { width: 50 }, { width: 40 },
            { width: 17 }, { width: 17 }, { width: 25 }, { width: 25 },
          ]
        : [
            { width: 5 }, { width: 20 }, { width: 30 }, { width: 50 }, { width: 40 }, { width: 15 }, { width: 25 }, { width: 25 },
          ]);
  }

  async _getFacultiesToExport(connection, khoaId) {
    const filters = await statsService.getFilters();
    const all = filters.khoaList || [];
    if (String(khoaId || "ALL") === "ALL") return all;
    return all.filter(f => String(f.id) === String(khoaId));
  }

  _groupRecordsByType(records) {
    const groups = {};
    (records || []).forEach((rec) => {
      const label = rec.loaiNckhLabel || "Khác";
      if (!groups[label]) groups[label] = [];
      groups[label].push(rec);
    });

    const sortedGroups = {};
    const labels = Object.keys(groups).sort((a, b) => {
      const idxA = NCKH_TYPE_OPTIONS.findIndex(
        (opt) => opt.label === a || opt.loaiNckh === a || opt.value === a
      );
      const idxB = NCKH_TYPE_OPTIONS.findIndex(
        (opt) => opt.label === b || opt.loaiNckh === b || opt.value === b
      );
      return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
    });
    labels.forEach((lbl) => {
      sortedGroups[lbl] = groups[lbl];
    });
    return sortedGroups;
  }

  /**
   * Export detailed NCKH records (all fields per NCKH type) to Excel.
   */
  async exportDetailStats(namHoc, scope, options = {}) {
    const yearFilter = resolveExportYearFilter(namHoc, options);
    const {
      type = "de-tai-du-an",
      khoaId = "ALL",
      lecturerId = "",
      keyword = "",
    } = options;

    const result = await detailStatsService.getDetailRecords({
      namHoc: yearFilter.namHoc,
      namHocFrom: options.namHocFrom,
      namHocTo: options.namHocTo,
      type,
      khoaId,
      lecturerId,
      keyword,
      scope,
    });

    const workbook = this._createWorkbook();
    workbook.calcProperties.fullCalcOnLoad = true;

    const scopeLabel = scope === STATS_SCOPE.PREVIEW ? "DỰ KIẾN" : "CHÍNH THỨC";
    const filterParts = [
      `Năm học: ${yearFilter.label}`,
      `Khoa/Đơn vị: ${result.filterInfo?.khoaName || "Tất cả"}`,
      `Giảng viên: ${result.filterInfo?.lecturerName || "Tất cả"}`,
    ];
    if (String(keyword || "").trim()) {
      filterParts.push(`Từ khóa: "${String(keyword).trim()}"`);
    }
    const filterSubtitle = filterParts.join("  |  ");

    if (result.isAll) {
      const summarySheet = workbook.addWorksheet("Tổng hợp các mục");
      this._renderDetailSummarySheet(summarySheet, result.sections, scopeLabel, filterSubtitle);

      for (const section of result.sections) {
        if (!section.records || section.records.length === 0) continue;
        const sheetName = this._safeSheetName(section.typeMeta.label);
        const ws = workbook.addWorksheet(sheetName);
        this._renderDetailSheet(
          ws,
          `THỐNG KÊ CHI TIẾT ${scopeLabel} - ${section.typeMeta.label.toUpperCase()}`,
          filterSubtitle,
          section.columns,
          section.records
        );
      }

      return workbook;
    }

    const sheetName = this._safeSheetName(result.typeMeta.label);
    const worksheet = workbook.addWorksheet(sheetName);
    this._renderDetailSheet(
      worksheet,
      `THỐNG KÊ CHI TIẾT ${scopeLabel} - ${result.typeMeta.label.toUpperCase()}`,
      filterSubtitle,
      result.columns,
      result.records
    );

    return workbook;
  }

  _formatDetailDate(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  }

  _formatDetailExcelValue(col, record, rowIndex) {
    if (col.format === "index") return rowIndex + 1;
    const raw = record[col.key];
    if (col.format === "hours") {
      return Number(raw || 0);
    }
    if (col.format === "number") {
      return raw !== null && raw !== undefined && raw !== "" ? Number(raw) : "";
    }
    if (col.format === "date") {
      return this._formatDetailDate(raw);
    }
    return raw !== null && raw !== undefined ? String(raw) : "";
  }

  _renderDetailSummarySheet(worksheet, sections, scopeLabel, filterSubtitle) {
    worksheet.mergeCells("A1:C1");
    const titleCell = worksheet.getCell("A1");
    titleCell.value = `TỔNG HỢP CHI TIẾT CÁC MỤC NCKH (${scopeLabel})`;
    titleCell.font = { size: 14, bold: true };
    titleCell.alignment = { horizontal: "center" };

    worksheet.mergeCells("A2:C2");
    const subCell = worksheet.getCell("A2");
    subCell.value = filterSubtitle;
    subCell.font = { size: 11, italic: true };
    subCell.alignment = { horizontal: "center" };

    worksheet.addRow([]);
    const headerRow = worksheet.addRow(["Mục NCKH", "Số công trình", "Tổng số tiết"]);
    headerRow.font = { bold: true };
    headerRow.eachCell((cell) => {
      cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E0E0" } };
      cell.alignment = { horizontal: "center", vertical: "middle" };
    });

    const firstDataRow = headerRow.number + 1;
    let totalWorks = 0;
    let totalHours = 0;

    (sections || []).forEach((sec) => {
      const count = (sec.records || []).length;
      const hours = Number(sec.totalHours || 0);
      totalWorks += count;
      totalHours += hours;

      const row = worksheet.addRow([sec.typeMeta.label, count, hours]);
      row.eachCell((cell, colNum) => {
        cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
        cell.alignment = { horizontal: colNum === 1 ? "left" : "center", vertical: "middle" };
        if (colNum === 2) cell.numFmt = "#,##0";
        if (colNum === 3) cell.numFmt = "#,##0.00";
      });
    });

    const lastDataRow = worksheet.rowCount;
    const totalRow = worksheet.addRow([
      "TỔNG CỘNG",
      { formula: sections.length ? `SUM(B${firstDataRow}:B${lastDataRow})` : "0", result: totalWorks },
      { formula: sections.length ? `SUM(C${firstDataRow}:C${lastDataRow})` : "0", result: totalHours },
    ]);
    totalRow.font = { bold: true };
    totalRow.eachCell((cell, colNum) => {
      cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
      cell.alignment = { horizontal: colNum === 1 ? "left" : "center", vertical: "middle" };
      if (colNum === 2) cell.numFmt = "#,##0";
      if (colNum === 3) cell.numFmt = "#,##0.00";
    });

    worksheet.columns = [{ width: 38 }, { width: 18 }, { width: 20 }];
    worksheet.views = [{ state: "frozen", ySplit: headerRow.number }];
  }

  _renderDetailSheet(worksheet, title, filterSubtitle, columns, records) {
    const colCount = Math.max(1, columns.length);
    const endColumn = this._excelColumnName(colCount);

    worksheet.mergeCells(`A1:${endColumn}1`);
    const titleCell = worksheet.getCell("A1");
    titleCell.value = title;
    titleCell.font = { size: 14, bold: true };
    titleCell.alignment = { horizontal: "center" };

    worksheet.mergeCells(`A2:${endColumn}2`);
    const subCell = worksheet.getCell("A2");
    subCell.value = filterSubtitle;
    subCell.font = { size: 11, italic: true };
    subCell.alignment = { horizontal: "center" };

    worksheet.addRow([]);

    const headerRow = worksheet.addRow(columns.map((col) => col.label));
    headerRow.font = { bold: true };
    headerRow.height = 28;
    headerRow.eachCell((cell) => {
      cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E0E0" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });

    const firstDataRow = worksheet.rowCount + 1;

    if (!records || records.length === 0) {
      const emptyRow = worksheet.addRow(["Không có dữ liệu phù hợp với điều kiện lọc", ...Array(colCount - 1).fill("")]);
      worksheet.mergeCells(`A${emptyRow.number}:${endColumn}${emptyRow.number}`);
      emptyRow.getCell(1).alignment = { horizontal: "center", vertical: "middle" };
      emptyRow.getCell(1).font = { italic: true, color: { argb: "FF64748B" } };
    } else {
      records.forEach((rec, idx) => {
        const values = columns.map((col) => this._formatDetailExcelValue(col, rec, idx));
        const dataRow = worksheet.addRow(values);
        dataRow.eachCell((cell, colNumber) => {
          const colMeta = columns[colNumber - 1] || {};
          cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
          cell.alignment = {
            horizontal: colMeta.align || "left",
            vertical: "middle",
            wrapText: true,
          };
          if (colMeta.format === "hours") {
            cell.numFmt = "#,##0.00";
          } else if (colMeta.format === "number") {
            cell.numFmt = "#,##0";
          }
        });
      });

      const lastDataRow = worksheet.rowCount;
      const totalValues = columns.map((col, idx) => {
        if (idx === 0) return "";
        if (col.key === "tenCongTrinh") return `Tổng cộng: ${records.length} công trình`;
        if (col.format === "hours") {
          const colLetter = this._excelColumnName(idx + 1);
          const sum = records.reduce((acc, r) => acc + Number(r[col.key] || 0), 0);
          return { formula: `SUM(${colLetter}${firstDataRow}:${colLetter}${lastDataRow})`, result: sum };
        }
        return "";
      });

      const totalRow = worksheet.addRow(totalValues);
      totalRow.font = { bold: true };
      totalRow.eachCell((cell, colNumber) => {
        const colMeta = columns[colNumber - 1] || {};
        cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
        cell.alignment = {
          horizontal: colMeta.format === "hours" ? "center" : "left",
          vertical: "middle",
        };
        if (colMeta.format === "hours") {
          cell.numFmt = "#,##0.00";
        }
      });
    }

    worksheet.columns = columns.map((col) => ({ width: col.width || 20 }));
    worksheet.views = [{ state: "frozen", ySplit: headerRow.number }];
  }
}

module.exports = new ExportService();
