(function () {
  const state = { summary: null, typeGroups: [], facultyGroups: [] };
  const el = { namHocFromFilter: null, namHocToFilter: null, loadDataBtn: null, kpiCongTrinh: null, kpiSoTiet: null, kpiGiangVien: null, typeTableBody: null, facultyTableBody: null };
  let doughnutInstance = null, barInstance = null;

  const COLORS = ['#4f46e5','#06b6d4','#10b981','#f59e0b','#ef4444','#8b5cf6','#ec4899','#14b8a6','#f97316','#6366f1','#84cc16','#0ea5e9','#d946ef','#22c55e','#e11d48'];

  const api = {
    async getSummary(namHocFrom, namHocTo) { const r = await fetch(`/v3/nckh/stats/hoc-vien?${new URLSearchParams({ namHocFrom, namHocTo })}`); return r.json(); },
    async getRecords(namHocFrom, namHocTo, khoaId, type) { const r = await fetch(`/v3/nckh/stats/hoc-vien/cong-trinh?${new URLSearchParams({ namHocFrom, namHocTo, khoaId, type })}`); return r.json(); },
  };

  function getYearRange() {
    const namHocFrom = String(el.namHocFromFilter?.value || "").trim();
    const namHocTo = String(el.namHocToFilter?.value || "").trim();
    if (!namHocFrom || !namHocTo) throw new Error("Vui lòng chọn đủ khoảng năm học");
    const yearStart = Number((namHocFrom.match(/\b(19|20)\d{2}\b/) || [])[0]);
    const yearEnd = Number((namHocTo.match(/\b(19|20)\d{2}\b/) || [])[0]);
    if (!Number.isFinite(yearStart) || !Number.isFinite(yearEnd)) throw new Error("Khoảng năm học không hợp lệ");
    if (yearStart > yearEnd) throw new Error("Năm học bắt đầu không được lớn hơn năm học kết thúc");
    return { namHocFrom, namHocTo };
  }

  function cacheElements() {
    el.namHocFromFilter = document.getElementById("namHocFromFilter");
    el.namHocToFilter = document.getElementById("namHocToFilter");
    el.loadDataBtn = document.getElementById("loadDataBtn");
    el.kpiCongTrinh = document.getElementById("kpiCongTrinh");
    el.kpiSoTiet = document.getElementById("kpiSoTiet");
    el.kpiGiangVien = document.getElementById("kpiGiangVien");
    el.typeTableBody = document.getElementById("typeTableBody");
    el.facultyTableBody = document.getElementById("facultyTableBody");
  }

  function renderKpi() {
    const o = state.summary?.overview || {};
    const fmt = window.NCKH_V3_STATS.helpers.formatHours;
    if (el.kpiCongTrinh) el.kpiCongTrinh.textContent = String(o.tongCongTrinh || 0);
    if (el.kpiSoTiet) el.kpiSoTiet.textContent = fmt(o.tongSoTiet || 0);
    if (el.kpiGiangVien) el.kpiGiangVien.textContent = String(o.tongGiangVienNoiBo || 0);
  }

  function renderCharts() {
    const sec = document.getElementById("chartSection");
    const byType = state.summary?.byType || [];
    const byFaculty = state.summary?.byFaculty || [];
    if ((!byType.length && !byFaculty.length) || !sec) { if (sec) sec.style.display = "none"; return; }
    sec.style.display = "";
    const ttOpts = { backgroundColor: "#1e293b", titleFont: { family: "Inter", weight: "bold" }, bodyFont: { family: "Inter" }, cornerRadius: 8, padding: 12 };

    // Doughnut - by type
    const dCtx = document.getElementById("typeDoughnutChart");
    if (dCtx && byType.length) {
      if (doughnutInstance) doughnutInstance.destroy();
      doughnutInstance = new Chart(dCtx, {
        type: "doughnut",
        data: { labels: byType.map(r => r.loaiNckhLabel || r.loaiNckh || "N/A"), datasets: [{ data: byType.map(r => r.soCongTrinh || 0), backgroundColor: COLORS.slice(0, byType.length), borderWidth: 2, borderColor: "#fff", hoverOffset: 6 }] },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: "55%",
          plugins: {
            legend: { position: "bottom", labels: { usePointStyle: true, padding: 10, font: { family: "Inter", size: 11 }, boxWidth: 10 } },
            tooltip: { ...ttOpts, callbacks: { label: ctx => { const t = ctx.dataset.data.reduce((a, b) => a + b, 0); return ` ${ctx.label}: ${ctx.parsed} (${t > 0 ? ((ctx.parsed / t) * 100).toFixed(1) : 0}%)`; } } },
          },
        },
      });
    }

    // Bar - by faculty
    const bCtx = document.getElementById("facultyBarChart");
    if (bCtx && byFaculty.length) {
      if (barInstance) barInstance.destroy();
      barInstance = new Chart(bCtx, {
        type: "bar",
        data: {
          labels: byFaculty.map(r => r.maPhongBan || r.tenPhongBan || "N/A"),
          datasets: [
            { label: "Số công trình", data: byFaculty.map(r => r.soCongTrinh || 0), backgroundColor: "rgba(79,70,229,0.75)", borderColor: "#4f46e5", borderWidth: 1, borderRadius: 4, yAxisID: "y" },
            { label: "Tổng số tiết", data: byFaculty.map(r => Number(r.tongSoTiet) || 0), backgroundColor: "rgba(6,182,212,0.75)", borderColor: "#06b6d4", borderWidth: 1, borderRadius: 4, yAxisID: "y1" },
          ],
        },
        options: {
          responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
          plugins: { legend: { position: "top", labels: { usePointStyle: true, padding: 16, font: { family: "Inter", size: 12 } } }, tooltip: ttOpts },
          scales: {
            x: { grid: { display: false }, ticks: { font: { family: "Inter", size: 11 } } },
            y: { position: "left", beginAtZero: true, title: { display: true, text: "Số công trình", font: { family: "Inter", size: 12 } }, grid: { color: "rgba(0,0,0,0.04)" } },
            y1: { position: "right", beginAtZero: true, title: { display: true, text: "Số tiết", font: { family: "Inter", size: 12 } }, grid: { drawOnChartArea: false } },
          },
        },
      });
    }
  }

  function renderByType() {
    if (!el.typeTableBody) return;
    const rows = state.typeGroups || [];
    const esc = window.NCKH_V3_STATS.helpers.escapeHtml, fmt = window.NCKH_V3_STATS.helpers.formatHours;
    if (!rows.length) { el.typeTableBody.innerHTML = '<tr><td colspan="9" class="text-muted py-4">Không có dữ liệu</td></tr>'; return; }
    el.typeTableBody.innerHTML = renderGroupedRows(rows, (row) => row.loaiNckhLabel || row.loaiNckh || "N/A", esc, fmt);
  }

  function renderByFaculty() {
    if (!el.facultyTableBody) return;
    const rows = state.facultyGroups || [];
    const esc = window.NCKH_V3_STATS.helpers.escapeHtml, fmt = window.NCKH_V3_STATS.helpers.formatHours;
    if (!rows.length) { el.facultyTableBody.innerHTML = '<tr><td colspan="9" class="text-muted py-4">Không có dữ liệu</td></tr>'; return; }
    el.facultyTableBody.innerHTML = renderGroupedRows(rows, (row) => `${row.maPhongBan || "-"} - ${row.tenPhongBan || "Chưa gán khoa"}`, esc, fmt);
  }

  function renderGroupedRows(groups, getLabel, esc, fmt) {
    let index = 0;
    return groups.map((group) => {
      const records = group.records || [];
      const recordRows = records.length
        ? records.map((row) => {
          index += 1;
          const ngayNghiemThu = window.NCKH_V3_STATS.helpers.formatDate(row.ngayNghiemThu) || "-";
          return `<tr><td>${index}</td><td>${esc(row.loaiNckhLabel || row.loaiNckh || "N/A")}</td><td>${esc(row.phanLoai || "-")}</td><td class="text-start">${esc(row.tenCongTrinh)}</td><td class="text-start">${esc(row.tacGiaChinh)}</td><td class="text-start">${esc(row.thanhVien || "-")}</td><td>${esc(row.maSo || "-")}</td><td>${esc(ngayNghiemThu)}</td><td>${fmt(row.tongSoTietCongTrinh)}</td></tr>`;
        }).join("")
        : '<tr><td colspan="9" class="text-muted">Không có công trình</td></tr>';

      return `<tr class="nckh-stats-group-header"><td colspan="9"><strong>${esc(getLabel(group))}</strong><span class="nckh-v3-group-count">${records.length} công trình</span><span class="nckh-v3-group-count">${fmt(group.tongSoTiet)} tiết</span></td></tr>${recordRows}`;
    }).join("");
  }

  async function loadSummary() {
    let yearRange;
    try { yearRange = getYearRange(); } catch (error) { await Swal.fire("Khoảng năm học không hợp lệ", error.message, "warning"); return; }
    const result = await api.getSummary(yearRange.namHocFrom, yearRange.namHocTo);
    if (!result.success) throw new Error(result.message || "Không thể lấy thống kê học viện");
    state.summary = result.data || null;
    const byType = state.summary?.byType || [];
    const byFaculty = state.summary?.byFaculty || [];
    const [typeRecords, facultyRecords] = await Promise.all([
      Promise.all(byType.map(async (group) => {
        const recordsResult = await api.getRecords(yearRange.namHocFrom, yearRange.namHocTo, "ALL", group.typeSlug || group.loaiNckh);
        if (!recordsResult.success) throw new Error(recordsResult.message || "Không thể lấy công trình theo loại NCKH");
        return { ...group, records: Array.isArray(recordsResult.data) ? recordsResult.data : [] };
      })),
      Promise.all(byFaculty.map(async (group) => {
        if (group.khoaId === null || group.khoaId === undefined) return { ...group, records: [] };
        const recordsResult = await api.getRecords(yearRange.namHocFrom, yearRange.namHocTo, group.khoaId, "ALL");
        if (!recordsResult.success) throw new Error(recordsResult.message || "Không thể lấy công trình theo khoa");
        return { ...group, records: Array.isArray(recordsResult.data) ? recordsResult.data : [] };
      })),
    ]);
    state.typeGroups = typeRecords;
    state.facultyGroups = facultyRecords;
    renderKpi(); renderByType(); renderByFaculty(); renderCharts();
  }

  async function initFilters() {
    const yr = await window.NCKH_V3_STATS.api.getNamHoc();
    if (yr?.success) {
      window.NCKH_V3_STATS.helpers.fillNamHocOptions(el.namHocFromFilter, yr.NamHoc || []);
      window.NCKH_V3_STATS.helpers.fillNamHocOptions(el.namHocToFilter, yr.NamHoc || []);
    }
  }

  function bindEvents() {
    el.loadDataBtn?.addEventListener("click", async () => { try { await loadSummary(); } catch (e) { await window.NCKH_V3_STATS.helpers.showError(e, "Không thể tải dữ liệu học viện"); } });
    document.getElementById("exportExcelBtn")?.addEventListener("click", () => {
      let yearRange;
      try { yearRange = getYearRange(); } catch (error) { return Swal.fire("Khoảng năm học không hợp lệ", error.message, "warning"); }
      window.location.href = `/v3/nckh/export/stats/hoc-vien?${new URLSearchParams(yearRange)}`;
    });
  }

  async function init() { cacheElements(); await initFilters(); bindEvents(); await loadSummary(); }
  window.addEventListener("DOMContentLoaded", () => { init().catch(async (e) => { await window.NCKH_V3_STATS.helpers.showError(e, "Không thể khởi tạo thống kê học viện"); }); });
})();
