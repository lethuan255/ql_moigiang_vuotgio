(function () {
  const state = { tab: "lecturer", lecturerGroups: [], availableLecturers: [] };
  const isPreview = window.NCKH_STATS_SCOPE === "PREVIEW";
  const statsBase = isPreview ? "/v3/nckh/stats/preview" : "/v3/nckh/stats";
  const exportBase = isPreview ? "/v3/nckh/export/stats/preview" : "/v3/nckh/export/stats";
  const el = {};

  const api = {
    async lecturers(namHocFrom, namHocTo, khoaId, keyword) {
      const query = new URLSearchParams({ namHocFrom, namHocTo, khoaId, keyword });
      return (await fetch(`${statsBase}/giang-vien?${query}`)).json();
    },
    async lecturerRecords(id, namHocFrom, namHocTo) {
      return (await fetch(`${statsBase}/giang-vien/${id}/cong-trinh?${new URLSearchParams({ namHocFrom, namHocTo })}`)).json();
    },
    async faculties(namHocFrom, namHocTo, khoaId) {
      return (await fetch(`${statsBase}/khoa?${new URLSearchParams({ namHocFrom, namHocTo, khoaId })}`)).json();
    },
    async facultyRecords(id, namHocFrom, namHocTo) {
      return (await fetch(`${statsBase}/khoa/${encodeURIComponent(id)}/cong-trinh?${new URLSearchParams({ namHocFrom, namHocTo })}`)).json();
    },
    async institute(namHocFrom, namHocTo) {
      return (await fetch(`${statsBase}/hoc-vien?${new URLSearchParams({ namHocFrom, namHocTo })}`)).json();
    },
    async instituteRecords(namHocFrom, namHocTo, type) {
      const query = new URLSearchParams({ namHocFrom, namHocTo, khoaId: "ALL", type });
      return (await fetch(`${statsBase}/hoc-vien/cong-trinh?${query}`)).json();
    },
  };

  const helpers = () => window.NCKH_V3_STATS.helpers;
  const escape = (value) => helpers().escapeHtml(value);
  const hours = (value) => helpers().formatHours(value);
  const date = (value) => helpers().formatDate(value) || "-";
  const normalizeText = (value) => String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

  const NCKH_TYPE_ORDER = [
    "DETAI_DUAN",
    "BAIBAO",
    "SANGKIEN",
    "GIAITHUONG",
    "DEXUAT",
    "SACHGIAOTRINH",
    "HUONGDAN",
    "HOIDONG",
  ];

  const NCKH_SLUG_ORDER = [
    "de-tai-du-an",
    "bai-bao-khoa-hoc",
    "sang-kien",
    "giai-thuong",
    "de-xuat-nghien-cuu",
    "sach-giao-trinh",
    "huong-dan-sv-nckh",
    "thanh-vien-hoi-dong",
  ];

  const NCKH_LABEL_ORDER = [
    "Đề tài, dự án",
    "Bài báo khoa học",
    "Sáng kiến",
    "Giải thưởng và sáng chế",
    "Đề xuất nghiên cứu",
    "Sách, giáo trình",
    "Hướng dẫn SV NCKH",
    "Thành viên hội đồng khoa học",
  ];

  function getTypeOrderIndex(typeKey) {
    if (!typeKey) return 999;
    const str = String(typeKey).trim();
    const upper = str.toUpperCase();
    const idxUpper = NCKH_TYPE_ORDER.indexOf(upper);
    if (idxUpper !== -1) return idxUpper;

    const lower = str.toLowerCase();
    const idxSlug = NCKH_SLUG_ORDER.indexOf(lower);
    if (idxSlug !== -1) return idxSlug;

    const idxLabel = NCKH_LABEL_ORDER.findIndex(
      (lbl) => lbl.toLowerCase() === lower
    );
    if (idxLabel !== -1) return idxLabel;

    return 999;
  }

  function cacheElements() {
    el.exportNamHocFrom = document.getElementById("officialExportNamHocFrom");
    el.exportNamHocTo = document.getElementById("officialExportNamHocTo");
    el.exportFromGroup = document.getElementById("officialExportFromGroup");
    el.exportToGroup = document.getElementById("officialExportToGroup");
    el.khoa = document.getElementById("officialKhoaFilter");
    el.khoaGroup = document.getElementById("officialKhoaGroup");
    el.keyword = document.getElementById("officialKeywordInput");
    el.lecturerSuggestions = document.getElementById("officialLecturerSuggestions");
    el.keywordGroup = document.getElementById("officialKeywordGroup");
    el.exportLecturer = document.getElementById("officialLecturerExportFilter");
    el.exportLecturerGroup = document.getElementById("officialLecturerExportGroup");
    el.load = document.getElementById("officialLoadBtn");
    el.export = document.getElementById("officialExportBtn");
    el.content = document.getElementById("officialContent");
    el.kpiLabel1 = document.getElementById("officialKpiLabel1");
    el.kpiValue1 = document.getElementById("officialKpiValue1");
    el.kpiValue2 = document.getElementById("officialKpiValue2");
    el.kpiLabel3 = document.getElementById("officialKpiLabel3");
    el.kpiValue3 = document.getElementById("officialKpiValue3");
  }

  function recordCells(row, lecturer = false) {
    const extra = lecturer ? `<td>${hours(row.soTietGiangVien)}</td><td>${escape(helpers().formatRole(row.vaiTroGiangVien))}</td>` : "";
    return `<td>${escape(row.loaiNckhLabel || row.loaiNckh || "N/A")}</td><td>${escape(row.phanLoai || "-")}</td><td class="text-start">${escape(row.tenCongTrinh)}</td><td class="text-start">${escape(row.tacGiaChinh)}</td><td class="text-start">${escape(row.thanhVien || "-")}</td><td>${escape(row.maSo || "-")}</td><td>${escape(date(row.ngayNghiemThu))}</td><td>${hours(row.tongSoTietCongTrinh)}</td>${extra}`;
  }

  function renderGroups(groups, options = {}) {
    const lecturer = options.lecturer === true;
    const colspan = lecturer ? 11 : 9;
    let index = 0;
    const body = groups.length ? groups.map((group) => {
      const records = group.records || [];
      const recordRows = records.length
        ? records.map((row) => `<tr><td>${++index}</td>${recordCells(row, lecturer)}</tr>`).join("")
        : `<tr><td colspan="${colspan}" class="text-muted">Không có công trình</td></tr>`;
      return `<tr class="nckh-stats-group-header"><td colspan="${colspan}"><strong>${escape(group.label)}</strong><span class="nckh-v3-group-count">${records.length} công trình</span><span class="nckh-v3-group-count">${hours(group.totalHours)} tiết</span></td></tr>${recordRows}`;
    }).join("") : `<tr><td colspan="${colspan}" class="text-muted py-4">Không có dữ liệu</td></tr>`;

    const headers = lecturer
      ? "STT|Loại NCKH|Phân loại|Tên công trình|Tác giả chính|Thành viên|Mã số|Ngày NT|Tổng tiết CT|Tiết giảng viên|Vai trò"
      : "STT|Loại NCKH|Phân loại|Tên công trình|Tác giả chính|Thành viên|Mã số|Ngày NT|Tổng số tiết";
    return `<div class="stats-table-card table-responsive"><table class="table table-hover text-center align-middle"><thead><tr>${headers.split("|").map((header, i) => `<th class="${[3, 4, 5].includes(i) ? "text-start" : ""}">${header}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function renderFacultyGroups(groups) {
    const colspan = 9;
    const typeMap = new Map();
    let index = 0;
    groups.forEach((faculty) => (faculty.records || []).forEach((row) => {
        const key = row.loaiNckh || row.typeSlug || row.loaiNckhLabel || "OTHER";
        if (!typeMap.has(key)) {
          typeMap.set(key, { key, label: row.loaiNckhLabel || row.loaiNckh || "Khác", faculties: new Map() });
        }
        const typeGroup = typeMap.get(key);
        if (!typeGroup.faculties.has(faculty.label)) {
          typeGroup.faculties.set(faculty.label, { label: faculty.label, records: [] });
        }
        typeGroup.faculties.get(faculty.label).records.push(row);
      }));

    const sortedTypeGroups = Array.from(typeMap.values()).sort((a, b) => {
      return getTypeOrderIndex(a.key) - getTypeOrderIndex(b.key);
    });

    const isSingleFaculty = (el.khoa?.value || "ALL") !== "ALL" || groups.length === 1;

    const body = sortedTypeGroups.length ? sortedTypeGroups.map((typeGroup) => {
      const facultyGroups = Array.from(typeGroup.faculties.values());
      const typeRecords = facultyGroups.flatMap((faculty) => faculty.records);
      const typeHours = typeRecords.reduce((total, row) => total + Number(row.tongSoTietCongTrinh || 0), 0);
      const facultyRows = facultyGroups.map((faculty) => {
        const facultyHours = faculty.records.reduce((total, row) => total + Number(row.tongSoTietCongTrinh || 0), 0);
        const records = faculty.records.map((row) => `<tr><td>${++index}</td>${recordCells(row)}</tr>`).join("");
        if (isSingleFaculty) {
          return records;
        }
        return `<tr class="table-light nckh-stats-subgroup-header"><td colspan="${colspan}"><strong>${escape(faculty.label)}</strong><span class="nckh-v3-group-count">${faculty.records.length} công trình</span><span class="nckh-v3-group-count">${hours(facultyHours)} tiết</span></td></tr>${records}`;
      }).join("");

      return `<tr class="nckh-stats-group-header"><td colspan="${colspan}"><strong>${escape(typeGroup.label)}</strong><span class="nckh-v3-group-count">${typeRecords.length} công trình</span><span class="nckh-v3-group-count">${hours(typeHours)} tiết</span></td></tr>${facultyRows}`;
    }).join("") : `<tr><td colspan="${colspan}" class="text-muted py-4">Không có dữ liệu</td></tr>`;

    const headers = "STT|Loại NCKH|Phân loại|Tên công trình|Tác giả chính|Thành viên|Mã số|Ngày NT|Tổng số tiết";
    return `<div class="stats-table-card table-responsive"><table class="table table-hover text-center align-middle"><thead><tr>${headers.split("|").map((header, i) => `<th class="${[3, 4, 5].includes(i) ? "text-start" : ""}">${header}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function setKpis(firstLabel, firstValue, totalHours, thirdLabel, thirdValue) {
    el.kpiLabel1.textContent = firstLabel;
    el.kpiValue1.textContent = String(firstValue || 0);
    el.kpiValue2.textContent = hours(totalHours);
    el.kpiLabel3.textContent = thirdLabel;
    el.kpiValue3.textContent = String(thirdValue || 0);
  }

  function renderLecturerGroups() {
    const keyword = normalizeText(el.keyword.value);
    const groups = state.lecturerGroups.filter((group) => normalizeText(group.label).includes(keyword));
    const totalHours = groups.reduce((total, group) => total + Number(group.totalHours || 0), 0);
    const totalRecords = groups.reduce((total, group) => total + (group.records || []).length, 0);
    setKpis("Giảng viên", groups.length, totalHours, "Tổng công trình", totalRecords);
    el.content.innerHTML = renderGroups(groups, { lecturer: true });
  }

  function renderExportLecturerOptions() {
    if (!el.exportLecturer) return;
    const currentValue = String(el.exportLecturer.value || "");
    const options = state.availableLecturers
      .slice()
      .sort((a, b) => String(a.tenNhanVien || "").localeCompare(String(b.tenNhanVien || ""), "vi"))
      .map((lecturer) => `<option value="${escape(lecturer.lecturerId)}">${escape(lecturer.tenNhanVien)}${lecturer.maPhongBan ? ` - ${escape(lecturer.maPhongBan)}` : ""}</option>`)
      .join("");
    el.exportLecturer.innerHTML = `<option value="">Tất cả giảng viên</option>${options}`;
    if (currentValue && state.availableLecturers.some((item) => String(item.lecturerId) === currentValue)) {
      el.exportLecturer.value = currentValue;
    }
    if (el.lecturerSuggestions) {
      const names = new Map();
      state.availableLecturers.forEach((lecturer) => {
        const name = String(lecturer.tenNhanVien || "").trim();
        if (name && !names.has(name)) names.set(name, lecturer.maPhongBan || "");
      });
      el.lecturerSuggestions.innerHTML = Array.from(names.entries())
        .sort((a, b) => a[0].localeCompare(b[0], "vi"))
        .map(([name, department]) => `<option value="${escape(name)}" label="${escape(department)}"></option>`)
        .join("");
    }
  }

  async function loadLecturers(namHocFrom, namHocTo) {
    const khoaId = el.khoa.value || "ALL";
    const result = await api.lecturers(namHocFrom, namHocTo, khoaId, "");
    if (!result.success) throw new Error(result.message || "Không thể lấy thống kê giảng viên");
    const summary = Array.isArray(result.data) ? result.data : [];
    state.lecturerGroups = await Promise.all(summary.map(async (row) => {
      const recordsResult = await api.lecturerRecords(row.lecturerId, namHocFrom, namHocTo);
      if (!recordsResult.success) throw new Error(recordsResult.message || "Không thể lấy công trình giảng viên");
      const records = (recordsResult.data || []).slice().sort((a, b) => {
        return getTypeOrderIndex(a.loaiNckh || a.typeSlug || a.loaiNckhLabel) - getTypeOrderIndex(b.loaiNckh || b.typeSlug || b.loaiNckhLabel);
      });
      return { lecturerId: row.lecturerId, label: `${row.tenNhanVien} - ${row.maPhongBan || "Chưa có khoa"}`, records, totalHours: row.tongSoTietGiangVien };
    }));
    state.availableLecturers = summary;
    renderExportLecturerOptions();
    renderLecturerGroups();
  }

  async function loadFaculties(namHocFrom, namHocTo) {
    const result = await api.faculties(namHocFrom, namHocTo, el.khoa.value || "ALL");
    if (!result.success) throw new Error(result.message || "Không thể lấy thống kê theo khoa");
    const summary = Array.isArray(result.data) ? result.data : [];
    const groups = await Promise.all(summary.map(async (row) => {
      if (row.khoaId === null || row.khoaId === undefined) return { label: row.tenPhongBan, records: [], totalHours: row.tongSoTiet };
      const recordsResult = await api.facultyRecords(row.khoaId, namHocFrom, namHocTo);
      if (!recordsResult.success) throw new Error(recordsResult.message || "Không thể lấy công trình theo khoa");
      const records = (recordsResult.data || []).slice().sort((a, b) => {
        return getTypeOrderIndex(a.loaiNckh || a.typeSlug || a.loaiNckhLabel) - getTypeOrderIndex(b.loaiNckh || b.typeSlug || b.loaiNckhLabel);
      });
      return { label: `${row.maPhongBan || "-"} - ${row.tenPhongBan || "Chưa gán khoa"}`, records, totalHours: row.tongSoTiet };
    }));
    setKpis(isPreview ? "Khoa / phòng" : "Khoa", summary.length, summary.reduce((total, row) => total + Number(row.tongSoTiet || 0), 0), "Tổng công trình", summary.reduce((total, row) => total + Number(row.soCongTrinh || 0), 0));
    el.content.innerHTML = renderFacultyGroups(groups);
  }

  async function loadInstitute(namHocFrom, namHocTo) {
    const result = await api.institute(namHocFrom, namHocTo);
    if (!result.success) throw new Error(result.message || "Không thể lấy thống kê học viện");

    const summary = result.data || {};
    const byType = (summary.byType || []).slice().sort((a, b) => {
      return getTypeOrderIndex(a.loaiNckh || a.typeSlug || a.loaiNckhLabel) - getTypeOrderIndex(b.loaiNckh || b.typeSlug || b.loaiNckhLabel);
    });

    const groups = await Promise.all(byType.map(async (row) => {
      const recordsResult = await api.instituteRecords(namHocFrom, namHocTo, row.typeSlug || "ALL");
      if (!recordsResult.success) throw new Error(recordsResult.message || "Không thể lấy công trình theo loại NCKH");
      return {
        key: row.loaiNckh || row.typeSlug,
        label: row.loaiNckhLabel || row.loaiNckh || "N/A",
        records: recordsResult.data || [],
        totalHours: row.tongSoTiet,
      };
    }));

    const overview = summary.overview || {};
    setKpis("Loại NCKH", groups.length, overview.tongSoTiet, "Tổng công trình", overview.tongCongTrinh);
    el.content.innerHTML = renderGroups(groups);
  }

  function getYearRange() {
    const namHocFrom = String(el.exportNamHocFrom?.value || "").trim();
    const namHocTo = String(el.exportNamHocTo?.value || "").trim();
    if (!namHocFrom || !namHocTo) throw new Error("Vui lòng chọn đủ khoảng năm học");
    const yearStart = Number((namHocFrom.match(/\b(19|20)\d{2}\b/) || [])[0]);
    const yearEnd = Number((namHocTo.match(/\b(19|20)\d{2}\b/) || [])[0]);
    if (!Number.isFinite(yearStart) || !Number.isFinite(yearEnd)) throw new Error("Khoảng năm học không hợp lệ");
    if (yearStart > yearEnd) throw new Error("Năm học bắt đầu không được lớn hơn năm học kết thúc");
    return { namHocFrom, namHocTo };
  }

  async function loadCurrent() {
    const { namHocFrom, namHocTo } = getYearRange();
    el.content.innerHTML = '<div class="stats-empty"><div class="empty-text">Đang tải dữ liệu...</div></div>';
    if (state.tab === "lecturer") return loadLecturers(namHocFrom, namHocTo);
    if (state.tab === "faculty") return loadFaculties(namHocFrom, namHocTo);
    return loadInstitute(namHocFrom, namHocTo);
  }

  function updateControls() {
    const lecturer = state.tab === "lecturer";
    el.khoaGroup.style.display = state.tab === "institute" ? "none" : "";
    el.keywordGroup.style.display = lecturer ? "" : "none";
    el.exportLecturerGroup.hidden = !lecturer;
  }

  function exportCurrent() {
    let yearRange;
    try {
      yearRange = getYearRange();
    } catch (error) {
      return Swal.fire("Khoảng năm học không hợp lệ", error.message, "warning");
    }
    const exportParams = { ...yearRange };
    if (state.tab === "lecturer") {
      exportParams.khoaId = el.khoa.value || "ALL";
      exportParams.keyword = el.keyword.value.trim();
      exportParams.lecturerId = el.exportLecturer?.value || "";
      const query = new URLSearchParams(exportParams);
      window.location.href = `${exportBase}/giang-vien?${query}`;
    } else if (state.tab === "faculty") {
      exportParams.khoaId = el.khoa.value || "ALL";
      window.location.href = `${exportBase}/khoa?${new URLSearchParams(exportParams)}`;
    } else if (state.tab === "institute") {
      window.location.href = `${exportBase}/hoc-vien?${new URLSearchParams(exportParams)}`;
    }
  }

  async function init() {
    cacheElements();
    const [years, filters] = await Promise.all([window.NCKH_V3_STATS.api.getNamHoc(), window.NCKH_V3_STATS.api.getFilters()]);
    if (years?.success) {
      helpers().fillNamHocOptions(el.exportNamHocFrom, years.NamHoc || []);
      helpers().fillNamHocOptions(el.exportNamHocTo, years.NamHoc || []);
    }
    if (filters?.success) helpers().fillKhoaOptions(el.khoa, filters.data?.khoaList || [], true);
    updateControls();
    const reloadCurrent = () => loadCurrent().catch((error) => helpers().showError(error, "Không thể tải thống kê NCKH"));
    el.load.addEventListener("click", reloadCurrent);
    [el.exportNamHocFrom, el.exportNamHocTo].forEach((select) => {
      select?.addEventListener("change", reloadCurrent);
    });
    el.khoa?.addEventListener("change", reloadCurrent);
    el.export.addEventListener("click", exportCurrent);
    el.keyword.addEventListener("input", () => {
      if (state.tab === "lecturer" && state.lecturerGroups.length) renderLecturerGroups();
    });
    document.querySelectorAll("[data-stat-tab]").forEach((button) => button.addEventListener("click", () => {
      state.tab = button.dataset.statTab;
      document.querySelectorAll("[data-stat-tab]").forEach((item) => item.classList.toggle("active", item === button));
      updateControls();
      reloadCurrent();
    }));
    await loadCurrent();
  }

  window.addEventListener("DOMContentLoaded", () => init().catch((error) => helpers().showError(error, "Không thể khởi tạo thống kê NCKH")));
})();
