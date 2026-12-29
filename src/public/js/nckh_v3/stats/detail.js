(function () {
  const isPreview = window.NCKH_STATS_SCOPE === "PREVIEW";
  const statsBase = isPreview ? "/v3/nckh/stats/preview/chi-tiet" : "/v3/nckh/stats/chi-tiet";
  const filtersUrl = isPreview ? "/v3/nckh/stats/preview/chi-tiet/filters" : "/v3/nckh/stats/chi-tiet/filters";
  const exportUrlBase = isPreview ? "/v3/nckh/export/stats/preview/chi-tiet" : "/v3/nckh/export/stats/chi-tiet";

  const state = {
    type: window.NCKH_DETAIL_INITIAL_TYPE || "de-tai-du-an",
    lecturers: [],
    columns: [],
    records: [],
    typeMeta: null,
  };

  const el = {};

  const helpers = () => window.NCKH_V3_STATS.helpers;
  const escapeHtml = (value) => helpers().escapeHtml(value);
  const formatHours = (value) => helpers().formatHours(value);

  const normalizeText = (value) =>
    String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[đĐ]/g, (m) => (m === "đ" ? "d" : "D"))
      .toLowerCase()
      .trim();

  function formatDate(value) {
    return helpers().formatDate(value);
  }

  function cacheElements() {
    el.namHocFrom = document.getElementById("detailNamHocFrom");
    el.namHocTo = document.getElementById("detailNamHocTo");
    el.khoa = document.getElementById("detailKhoaFilter");
    el.lecturer = document.getElementById("detailLecturerFilter");
    el.keyword = document.getElementById("detailKeywordInput");
    el.loadBtn = document.getElementById("detailLoadBtn");
    el.exportBtn = document.getElementById("detailExportBtn");
    el.exportAllBtn = document.getElementById("detailExportAllBtn");
    el.content = document.getElementById("detailContent");
    el.metaText = document.getElementById("detailMetaText");
    el.resetColsBtn = document.getElementById("detailResetColsBtn");
    el.kpiType = document.getElementById("detailKpiType");
    el.kpiCount = document.getElementById("detailKpiCount");
    el.kpiHoursLabel = document.getElementById("detailKpiHoursLabel");
    el.kpiHours = document.getElementById("detailKpiHours");
    el.kpiFields = document.getElementById("detailKpiFields");
  }

  function getYearRange() {
    const namHocFrom = String(el.namHocFrom?.value || "").trim();
    const namHocTo = String(el.namHocTo?.value || "").trim();
    if (!namHocFrom || !namHocTo) throw new Error("Vui lòng chọn đủ khoảng năm học");
    const yearStart = Number((namHocFrom.match(/\b(19|20)\d{2}\b/) || [])[0]);
    const yearEnd = Number((namHocTo.match(/\b(19|20)\d{2}\b/) || [])[0]);
    if (!Number.isFinite(yearStart) || !Number.isFinite(yearEnd)) throw new Error("Khoảng năm học không hợp lệ");
    if (yearStart > yearEnd) throw new Error("Năm học bắt đầu không được lớn hơn năm học kết thúc");
    return { namHocFrom, namHocTo };
  }

  function fillLecturerOptions() {
    if (!el.lecturer) return;
    const selectedKhoaId = String(el.khoa?.value || "ALL");
    const prevValue = String(el.lecturer.value || "");

    const filtered = state.lecturers
      .filter((gv) => selectedKhoaId === "ALL" || String(gv.khoaId || "") === selectedKhoaId)
      .slice()
      .sort((a, b) => String(a.tenNhanVien || "").localeCompare(String(b.tenNhanVien || ""), "vi"));

    el.lecturer.innerHTML = '<option value="">Tất cả giảng viên</option>';
    filtered.forEach((gv) => {
      const option = document.createElement("option");
      option.value = String(gv.id);
      option.textContent = gv.maPhongBan ? `${gv.tenNhanVien} - ${gv.maPhongBan}` : gv.tenNhanVien;
      el.lecturer.appendChild(option);
    });

    if (prevValue && filtered.some((gv) => String(gv.id) === prevValue)) {
      el.lecturer.value = prevValue;
    } else {
      el.lecturer.value = "";
    }
  }

  function formatCellHtml(col, record, index) {
    if (col.format === "index") {
      return `<span>${index + 1}</span>`;
    }

    const raw = record[col.key];

    if (col.key === "khoaDuyetText" || col.key === "vienNcDuyetText") {
      const approved = raw === "Đã duyệt";
      return `<span class="${approved ? "detail-badge-approved" : "detail-badge-pending"}">${escapeHtml(raw || "Chưa duyệt")}</span>`;
    }

    if (col.format === "hours") {
      return `<strong>${formatHours(raw)}</strong>`;
    }

    if (col.format === "number") {
      if (raw === null || raw === undefined || raw === "") return '<span class="text-muted">-</span>';
      return escapeHtml(String(raw));
    }

    if (col.format === "date") {
      const formatted = formatDate(raw);
      return formatted ? escapeHtml(formatted) : '<span class="text-muted">-</span>';
    }

    if (col.format === "link") {
      const str = String(raw || "").trim();
      if (!str) return '<span class="text-muted">-</span>';
      const safeHref = /^https?:\/\//i.test(str) ? str : `https://${str}`;
      return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" class="text-primary text-decoration-underline">${escapeHtml(str)}</a>`;
    }

    if (col.format === "file") {
      const str = String(raw || "").trim();
      if (!str) return '<span class="text-muted">-</span>';
      const fileName = str.split("/").pop().split("\\").pop();
      return `<a href="${escapeHtml(str)}" target="_blank" rel="noopener noreferrer" class="text-primary text-decoration-underline"><i class="bi bi-paperclip"></i> ${escapeHtml(fileName || str)}</a>`;
    }

    const text = String(raw ?? "").trim();
    if (!text) return '<span class="text-muted">-</span>';
    return escapeHtml(text);
  }

  const COMPACT_COL_WIDTHS = {
    stt: 40,
    namHoc: 74,
    maSo: 100,
    tenCongTrinh: 210,
    phanLoai: 115,
    capNhiemVu: 96,
    tenTapChi: 160,
    ngayQuyetDinh: 82,
    ngayNghiemThu: 84,
    createdAt: 78,
    kinhPhi: 92,
    kinhPhiNamNhat: 86,
    kinhPhiNamHai: 86,
    kinhPhiNamBa: 86,
    tacGiaChinh: 120,
    tacGiaLienHe: 120,
    thanhVien: 140,
    chuTich: 110,
    thuKy: 110,
    phanBien: 115,
    uyVien: 120,
    khoaDonVi: 110,
    chiTietPhanBo: 185,
    vaiTroGiangVien: 90,
    soTietGiangVien: 74,
    tongSoTietKhoa: 76,
    tongSoTiet: 72,
    khoaDuyetText: 76,
    vienNcDuyetText: 78,
    linkMinhChung: 105,
    fileMinhChung: 105,
    issnIsbn: 90,
    doi: 130,
    volumn: 58,
    number: 58,
    page: 64,
    soBao: 58,
    soTrichDan: 66,
    xepLoai: 82,
    soQuyetDinh: 92,
    coQuanChuTri: 115,
    coQuanChuQuan: 115,
    thuocDeTai: 120,
    thuocNhiemVu: 115,
    linhVucNghienCuu: 110,
    nguonKinhPhi: 100,
    soNamThucHien: 68,
  };

  function getMinColumnWidth(col) {
    return col.key === "stt" ? 36 : 48;
  }

  function getDefaultColumnWidth(col) {
    if (COMPACT_COL_WIDTHS[col.key]) return COMPACT_COL_WIDTHS[col.key];
    if (col.format === "index") return 40;
    if (col.format === "date") return 80;
    if (col.format === "hours" || col.format === "number") return 72;
    if (col.minWidth) return Math.max(84, Math.min(180, Math.round(col.minWidth * 0.72)));
    if (col.width) return Math.max(64, Math.min(160, Math.round(col.width * 5.2)));
    return 100;
  }

  function getWidthStorageKey(type) {
    return `nckh_v3_detail_col_widths_${isPreview ? "preview" : "official"}_${type}`;
  }

  function loadSavedColumnWidths(type) {
    try {
      const raw = window.localStorage.getItem(getWidthStorageKey(type));
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveColumnWidths(type, widthsMap) {
    try {
      window.localStorage.setItem(getWidthStorageKey(type), JSON.stringify(widthsMap));
    } catch (_) {
      // Ignore storage errors
    }
  }

  function clearSavedColumnWidths(type) {
    try {
      window.localStorage.removeItem(getWidthStorageKey(type));
    } catch (_) {
      // Ignore storage errors
    }
  }

  function attachColumnResizeHandlers(table, columns, savedWidths) {
    const colElements = Array.from(table.querySelectorAll("colgroup col"));
    const handles = table.querySelectorAll(".col-resize-handle");

    const updateTableTotalWidth = () => {
      const total = colElements.reduce((sum, colEl) => sum + (parseFloat(colEl.style.width) || 80), 0);
      table.style.width = `${Math.round(total)}px`;
    };

    handles.forEach((handle) => {
      const colIndex = Number(handle.dataset.colIndex);
      const col = columns[colIndex];
      const colEl = colElements[colIndex];
      if (!col || !colEl) return;

      handle.addEventListener("dblclick", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const defaultWidth = getDefaultColumnWidth(col);
        colEl.style.width = `${defaultWidth}px`;
        delete savedWidths[col.key];
        saveColumnWidths(state.type, savedWidths);
        updateTableTotalWidth();
      });

      handle.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();

        const startX = event.clientX;
        const startWidth = parseFloat(colEl.style.width) || getDefaultColumnWidth(col);
        const minWidth = getMinColumnWidth(col);

        handle.classList.add("is-resizing");
        document.body.classList.add("detail-col-resizing");

        const onMouseMove = (moveEvent) => {
          const deltaX = moveEvent.clientX - startX;
          const nextWidth = Math.max(minWidth, Math.round(startWidth + deltaX));
          colEl.style.width = `${nextWidth}px`;
          savedWidths[col.key] = nextWidth;
          updateTableTotalWidth();
        };

        const onMouseUp = () => {
          handle.classList.remove("is-resizing");
          document.body.classList.remove("detail-col-resizing");
          document.removeEventListener("mousemove", onMouseMove);
          document.removeEventListener("mouseup", onMouseUp);
          saveColumnWidths(state.type, savedWidths);
        };

        document.addEventListener("mousemove", onMouseMove);
        document.addEventListener("mouseup", onMouseUp);
      });
    });
  }

  function renderTable() {
    const keyword = normalizeText(el.keyword?.value || "");
    const columns = state.columns || [];
    const filteredRecords = !keyword
      ? state.records
      : (state.records || []).filter((rec) => {
          const text = columns.map((c) => String(rec[c.key] ?? "")).join(" ");
          return normalizeText(text).includes(keyword);
        });

    const hasLecturer = Boolean(String(el.lecturer?.value || "").trim());
    const hasKhoa = String(el.khoa?.value || "ALL") !== "ALL";
    const totalAllHours = filteredRecords.reduce((sum, r) => sum + Number(r.tongSoTiet || 0), 0);
    const totalContextHours = hasLecturer
      ? filteredRecords.reduce((sum, r) => sum + Number(r.soTietGiangVien || 0), 0)
      : hasKhoa
        ? filteredRecords.reduce((sum, r) => sum + Number(r.tongSoTietKhoa || 0), 0)
        : totalAllHours;

    el.kpiType.textContent = state.typeMeta?.label || "-";
    el.kpiCount.textContent = String(filteredRecords.length);
    el.kpiHoursLabel.textContent = hasLecturer
      ? "Tổng tiết (GV đang lọc)"
      : hasKhoa
        ? "Tổng tiết (Đơn vị đang lọc)"
        : "Tổng số tiết";
    el.kpiHours.textContent = formatHours(totalContextHours);
    el.kpiFields.textContent = String(columns.length);

    el.metaText.textContent = `Hiển thị ${filteredRecords.length} công trình (${columns.length} trường dữ liệu)`;

    if (!columns.length) {
      el.content.innerHTML = '<div class="stats-empty"><div class="empty-text">Chưa có cấu hình cột</div></div>';
      return;
    }

    const savedWidths = loadSavedColumnWidths(state.type);
    const colWidths = columns.map((col) => {
      const saved = Number(savedWidths[col.key]);
      const minW = getMinColumnWidth(col);
      return Number.isFinite(saved) && saved >= minW ? Math.round(saved) : getDefaultColumnWidth(col);
    });
    const totalTableWidth = colWidths.reduce((sum, w) => sum + w, 0);

    const colgroupHtml = columns
      .map((col, idx) => `<col data-col-key="${escapeHtml(col.key)}" style="width: ${colWidths[idx]}px;" />`)
      .join("");

    const theadHtml = columns
      .map((col, idx) => {
        const alignClass = col.align === "left" ? "text-start" : col.align === "right" ? "text-end" : "text-center";
        return `<th class="${alignClass}" data-col-key="${escapeHtml(col.key)}" title="${escapeHtml(col.label)}">${escapeHtml(col.label)}<span class="col-resize-handle" data-col-index="${idx}" aria-hidden="true"></span></th>`;
      })
      .join("");

    const tbodyHtml = filteredRecords.length
      ? filteredRecords
          .map((rec, idx) => {
            const cells = columns
              .map((col) => {
                const alignClass = col.align === "left" ? "text-start" : col.align === "right" ? "text-end" : "text-center";
                return `<td class="${alignClass}">${formatCellHtml(col, rec, idx)}</td>`;
              })
              .join("");
            return `<tr>${cells}</tr>`;
          })
          .join("")
      : `<tr><td colspan="${columns.length}" class="text-center text-muted py-4">Không có dữ liệu phù hợp với bộ lọc</td></tr>`;

    el.content.innerHTML = `
      <div class="stats-table-card detail-table-scroll">
        <table class="table table-hover align-middle" style="width: ${totalTableWidth}px;">
          <colgroup>${colgroupHtml}</colgroup>
          <thead><tr>${theadHtml}</tr></thead>
          <tbody>${tbodyHtml}</tbody>
        </table>
      </div>
    `;

    const tableEl = el.content.querySelector("table");
    if (tableEl) {
      attachColumnResizeHandlers(tableEl, columns, savedWidths);
    }
  }

  async function loadData() {
    const { namHocFrom, namHocTo } = getYearRange();
    el.content.innerHTML = '<div class="stats-empty"><div class="empty-text">Đang tải dữ liệu...</div></div>';

    const query = new URLSearchParams({
      namHocFrom,
      namHocTo,
      type: state.type,
      khoaId: el.khoa?.value || "ALL",
      lecturerId: el.lecturer?.value || "",
      keyword: "",
    });

    const response = await fetch(`${statsBase}?${query.toString()}`);
    const result = await response.json();
    if (!result.success) {
      throw new Error(result.message || "Không thể tải dữ liệu chi tiết NCKH");
    }

    state.typeMeta = result.data?.typeMeta || null;
    state.columns = result.data?.columns || [];
    state.records = result.data?.records || [];

    renderTable();
  }

  function buildExportUrl(exportType) {
    const { namHocFrom, namHocTo } = getYearRange();
    const params = new URLSearchParams({
      namHocFrom,
      namHocTo,
      type: exportType,
      khoaId: el.khoa?.value || "ALL",
      lecturerId: el.lecturer?.value || "",
      keyword: String(el.keyword?.value || "").trim(),
    });
    return `${exportUrlBase}?${params.toString()}`;
  }

  function exportSelected() {
    try {
      const url = buildExportUrl(state.type);
      window.location.href = url;
    } catch (error) {
      Swal.fire("Khoảng năm học không hợp lệ", error.message, "warning");
    }
  }

  function exportAll() {
    try {
      const url = buildExportUrl("ALL");
      window.location.href = url;
    } catch (error) {
      Swal.fire("Khoảng năm học không hợp lệ", error.message, "warning");
    }
  }

  function updateTypeInUrl(type) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("type", type);
      window.history.replaceState({}, "", url.toString());
    } catch (_) {
      // Ignore history errors
    }
  }

  async function init() {
    cacheElements();
    const [yearsRes, filtersRes] = await Promise.all([
      window.NCKH_V3_STATS.api.getNamHoc(),
      fetch(filtersUrl).then((r) => r.json()),
    ]);

    if (yearsRes?.success) {
      helpers().fillNamHocOptions(el.namHocFrom, yearsRes.NamHoc || []);
      helpers().fillNamHocOptions(el.namHocTo, yearsRes.NamHoc || []);
    }

    if (filtersRes?.success) {
      helpers().fillKhoaOptions(el.khoa, filtersRes.data?.khoaList || [], true);
      state.lecturers = filtersRes.data?.lecturers || [];
      fillLecturerOptions();
    }

    const reload = () =>
      loadData().catch((error) => helpers().showError(error, "Không thể tải chi tiết NCKH"));

    document.querySelectorAll("[data-detail-type]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.type = btn.dataset.detailType;
        document.querySelectorAll("[data-detail-type]").forEach((item) => {
          item.classList.toggle("active", item === btn);
        });
        updateTypeInUrl(state.type);
        reload();
      });
    });

    el.khoa?.addEventListener("change", () => {
      fillLecturerOptions();
      reload();
    });
    el.lecturer?.addEventListener("change", reload);
    [el.namHocFrom, el.namHocTo].forEach((sel) => sel?.addEventListener("change", reload));
    el.loadBtn?.addEventListener("click", reload);
    el.exportBtn?.addEventListener("click", exportSelected);
    el.exportAllBtn?.addEventListener("click", exportAll);
    el.resetColsBtn?.addEventListener("click", () => {
      clearSavedColumnWidths(state.type);
      renderTable();
    });
    el.keyword?.addEventListener("input", () => {
      renderTable();
    });

    await loadData();
  }

  window.addEventListener("DOMContentLoaded", () => {
    init().catch((error) => helpers().showError(error, "Không thể khởi tạo trang thống kê chi tiết NCKH"));
  });
})();
