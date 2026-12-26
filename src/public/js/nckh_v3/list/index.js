(function () {
  const state = {
    rawRows: [],
    rows: [],
    permission: {
      canApprove: false,
      canApproveKhoa: false,
    },
    pendingApprovals: new Map(), // Map of id -> { khoaDuyet?, vienNcDuyet? }
    currentSort: { key: null, direction: "asc" },
  };

  const el = {
    namHocFilter: null,
    khoaFilter: null,
    workNameSearchInput: null,
    authorMemberSearchInput: null,
    loadDataBtn: null,
    submitApprovalsBtn: null,
    selectAllKhoaDuyet: null,
    selectAllVienDuyet: null,
    tableBody: null,
    recordCountInfo: null,
  };

  const api = {
    async getNamHoc() {
      const response = await fetch("/getNamHoc");
      return response.json();
    },

    async getFilters() {
      const response = await fetch("/v3/nckh/records/filters");
      return response.json();
    },

    async list(namHoc, khoaId) {
      const query = new URLSearchParams({ namHoc, khoaId }).toString();
      const response = await fetch(`/v3/nckh/records?${query}`);
      return response.json();
    },

    async detail(id) {
      const response = await fetch(`/v3/nckh/records/${id}`);
      return response.json();
    },

    async metadata(slug) {
      const response = await fetch(`/v3/nckh/${slug}/metadata?khoaId=ALL`);
      return response.json();
    },

    async update(slug, id, payload) {
      const response = await fetch(`/v3/nckh/${slug}/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return response.json();
    },

    async bulkApprovals(updates) {
      const response = await fetch(`/v3/nckh/records/bulk-approvals`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates }),
      });
      return response.json();
    },
  };

  const EDIT_TYPE_CONFIG = {
    DETAI_DUAN: { slug: "de-tai-du-an", showDate: true, requiredDate: true, showMaSo: true, requiredMaSo: true, requiredXepLoai: true, hasSecondary: true, mode: "standard", maSoLabel: "Mã đề tài" },
    BAIBAO: { slug: "bai-bao-khoa-hoc", showDate: false, requiredDate: false, showMaSo: true, requiredXepLoai: false, requiredMaSo: false, requiredTenTapChi: true, hasSecondary: true, mode: "standard", maSoLabel: "Chỉ số tạp chí/hội nghị", article: true },
    SANGKIEN: { slug: "sang-kien", showDate: true, requiredDate: true, showMaSo: false, requiredXepLoai: true, hasSecondary: true, mode: "standard" },
    GIAITHUONG: { slug: "giai-thuong", showDate: true, requiredDate: true, showMaSo: true, requiredMaSo: true, requiredXepLoai: true, hasSecondary: true, mode: "standard", award: true },
    DEXUAT: { slug: "de-xuat-nghien-cuu", showDate: true, requiredDate: true, showMaSo: false, requiredXepLoai: true, hasSecondary: true, mode: "equal" },
    SACHGIAOTRINH: { slug: "sach-giao-trinh", showDate: true, requiredDate: true, showMaSo: true, requiredMaSo: true, requiredXepLoai: true, hasSecondary: true, mode: "standard", maSoLabel: "Số quyết định" },
    HUONGDAN: { slug: "huong-dan-sv-nckh", showDate: true, requiredDate: true, showMaSo: true, requiredMaSo: true, requiredXepLoai: true, hasSecondary: false, mode: "equal", maSoLabel: "Mã đề tài" },
    HOIDONG: { slug: "thanh-vien-hoi-dong", showDate: false, requiredDate: false, showMaSo: true, requiredMaSo: true, requiredXepLoai: true, hasSecondary: false, mode: "fixed", council: true },
  };

  const getEditConfig = (loaiNckh) => EDIT_TYPE_CONFIG[String(loaiNckh || "")] || null;

  function cacheElements() {
    el.namHocFilter = document.getElementById("namHocFilter");
    el.khoaFilter = document.getElementById("khoaFilter");
    el.workNameSearchInput = document.getElementById("workNameSearchInput");
    el.authorMemberSearchInput = document.getElementById("authorMemberSearchInput");
    el.loadDataBtn = document.getElementById("loadDataBtn");
    el.submitApprovalsBtn = document.getElementById("submitApprovalsBtn");
    el.selectAllKhoaDuyet = document.getElementById("selectAllKhoaDuyet");
    el.selectAllVienDuyet = document.getElementById("selectAllVienDuyet");
    el.tableBody = document.getElementById("recordsTableBody");
    el.recordCountInfo = document.getElementById("recordCountInfo");
  }

  function normalizeText(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  function getParticipantSummary(row) {
    if (Array.isArray(row.participantSummary)) {
      return row.participantSummary;
    }

    // Fallback for an already-running server that has not returned the new field yet.
    const displays = [row.tacGiaChinhDisplay, row.thanhVienDisplay]
      .filter(Boolean)
      .flatMap((value) => String(value).split(/\r?\n/));

    const summary = new Map();
    displays.forEach((display) => {
      const match = display.trim().match(/^(.*?)\s+\(([-\d.,]+)\s+tiết\)$/u);
      if (!match) return;

      const personAndUnit = match[1].trim();
      const separatorIndex = personAndUnit.lastIndexOf(" - ");
      const name = separatorIndex >= 0 ? personAndUnit.slice(0, separatorIndex).trim() : personAndUnit;
      const unit = separatorIndex >= 0 ? personAndUnit.slice(separatorIndex + 3).trim() : "";
      const key = `fallback:${normalizeText(name)}|${normalizeText(unit)}`;
      const current = summary.get(key) || { key, name, unit, hours: 0 };
      current.hours += Number(match[2].replace(",", ".")) || 0;
      summary.set(key, current);
    });

    return Array.from(summary.values());
  }

  function applyClientFilter() {
    const workNameKeyword = normalizeText(
      el.workNameSearchInput && el.workNameSearchInput.value ? el.workNameSearchInput.value : ""
    );
    const authorMemberKeyword = normalizeText(
      el.authorMemberSearchInput && el.authorMemberSearchInput.value ? el.authorMemberSearchInput.value : ""
    );

    if (!workNameKeyword && !authorMemberKeyword) {
      state.rows = [...state.rawRows];
      renderRows();
      return;
    }

    state.rows = (state.rawRows || []).filter((row) => {
      const workNameHaystack = normalizeText(row.tenCongTrinh || "");
      const authorMemberHaystack = normalizeText([
        row.tacGiaChinh,
        row.thanhVien,
        row.tacGiaChinhDisplay,
        row.thanhVienDisplay,
        ...getParticipantSummary(row).map((person) => `${person.name} ${person.unit}`),
      ].join(" "));

      const isWorkNameMatched = !workNameKeyword || workNameHaystack.includes(workNameKeyword);
      const isAuthorMemberMatched = !authorMemberKeyword || authorMemberHaystack.includes(authorMemberKeyword);

      return isWorkNameMatched && isAuthorMemberMatched;
    });

    renderRows();
  }

  function getPermissionState() {
    const fallback = {
      canApprove: false,
      canApproveKhoa: false,
      canEdit: false,
      canDelete: false,
      canInput: false,
      canImport: false,
    };

    if (!window.NCKH_V3 || !window.NCKH_V3.permissions) {
      return fallback;
    }

    return window.NCKH_V3.permissions.getPermissionState() || fallback;
  }

  function fillNamHocOptions(namHocList, preferredActive = null) {
    if (!el.namHocFilter) return;

    el.namHocFilter.innerHTML = "";
    const seen = new Set();
    const cleanList = [];

    (namHocList || []).forEach((item) => {
      let val = "";
      if (typeof item === "string") {
        val = item.trim();
      } else if (item && typeof item === "object") {
        val = String(item.NamHoc || item.namHoc || item.nam_hoc || item.val || "").trim();
      }
      if (val && !seen.has(val)) {
        seen.add(val);
        cleanList.push(val);
      }
    });

    // Fallback: nếu rỗng, tự tạo danh sách các năm gần đây
    if (cleanList.length === 0) {
      const y = new Date().getFullYear();
      for (let i = 1; i >= -3; i--) {
        cleanList.push(`${y + i} - ${y + i + 1}`);
      }
    }

    cleanList.forEach((val) => {
      const option = document.createElement("option");
      option.value = val;
      option.textContent = val;
      el.namHocFilter.appendChild(option);
    });

    const yearNow = new Date().getFullYear();
    const candidateCurrentYears = [
      preferredActive,
      `${yearNow} - ${yearNow + 1}`,
      `${yearNow}-${yearNow + 1}`,
      `${yearNow - 1} - ${yearNow}`,
      `${yearNow - 1}-${yearNow}`,
    ].filter(Boolean);

    let selectedValue = "";
    for (const cand of candidateCurrentYears) {
      const cleanCand = String(cand).replace(/\s+/g, "");
      const found = Array.from(el.namHocFilter.options).find(
        (x) => x.value.replace(/\s+/g, "") === cleanCand
      );
      if (found) {
        selectedValue = found.value;
        break;
      }
    }

    if (!selectedValue && el.namHocFilter.options.length > 0) {
      selectedValue = el.namHocFilter.options[0].value;
    }

    if (selectedValue) {
      el.namHocFilter.value = selectedValue;
    }
  }

  function fillKhoaOptions(khoaList) {
    if (!el.khoaFilter) return;

    el.khoaFilter.innerHTML = '<option value="ALL">Tất cả khoa</option>';

    (khoaList || []).forEach((khoa) => {
      const option = document.createElement("option");
      option.value = String(khoa.id);
      // Gắn thêm data-code để dễ map với MaPhongBan của user
      option.setAttribute("data-code", khoa.MaPhongBan);
      option.textContent = `${khoa.MaPhongBan} - ${khoa.TenPhongBan}`;
      el.khoaFilter.appendChild(option);
    });

    const isKhoa = localStorage.getItem("isKhoa");
    const userMaPhongBan = state.permission.maPhongBan;
    // Chỉ khóa bộ lọc nếu user thực sự là Khoa (isKhoa = 1) và không có quyền duyệt toàn trường.
    // Cấp bậc quản lý (GĐ, ĐT, TC, Viện NC... có isKhoa = 0) luôn được xem tất cả khoa.
    if ((isKhoa === "1" || isKhoa === 1) && !state.permission.canApprove && userMaPhongBan) {
      const targetOption = Array.from(el.khoaFilter.options).find(
        (opt) => opt.getAttribute("data-code") === userMaPhongBan
      );
      if (targetOption) {
        el.khoaFilter.value = targetOption.value;
        el.khoaFilter.disabled = true;
      }
    }
  }



  function sortData() {
    const { key, direction } = state.currentSort;
    if (!key) return;

    state.rawRows.sort((a, b) => {
      let valA = "";
      let valB = "";

      if (key === "phan_loai") {
        valA = String(a.phanLoai || "").trim().toLowerCase();
        valB = String(b.phanLoai || "").trim().toLowerCase();
      } else if (key === "ten_cong_trinh") {
        valA = String(a.ten_cong_trinh || a.tenCongTrinh || "").trim().toLowerCase();
        valB = String(b.ten_cong_trinh || b.tenCongTrinh || "").trim().toLowerCase();
      }

      if (valA < valB) return direction === "asc" ? -1 : 1;
      if (valA > valB) return direction === "asc" ? 1 : -1;
      return 0;
    });
  }

  function updateSortIndicators() {
    document.querySelectorAll("th.sortable").forEach((th) => {
      const indicator = th.querySelector(".sort-indicator");
      if (!indicator) return;
      const key = th.getAttribute("data-sort");
      if (key === state.currentSort.key) {
        indicator.innerHTML =
          state.currentSort.direction === "asc"
            ? '<i class="bi bi-caret-up-fill"></i>'
            : '<i class="bi bi-caret-down-fill"></i>';
      } else {
        indicator.innerHTML = "";
      }
    });
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function formatHours(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      return "0,00";
    }
    return numeric.toFixed(2).replace(".", ",");
  }

  function formatDate(value) {
    if (!value) return "";
    if (typeof value === "string") {
      const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (match) return `${match[3]}/${match[2]}/${match[1]}`;
    }
    const date = new Date(value);
    if (isNaN(date.getTime())) return value;
    const d = String(date.getDate()).padStart(2, "0");
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const y = date.getFullYear();
    return `${d}/${m}/${y}`;
  }

  function formatMultilineCell(value, items = null) {
    if (Array.isArray(items) && items.length > 0) {
      return items
        .map((item) => {
          const isExt = Boolean(item.isExternal);
          const colorClass = isExt ? "nckh-person-external" : "nckh-person-internal";
          return `<span class="nckh-v3-person-row ${colorClass}">${escapeHtml(item.display || "")}</span>`;
        })
        .join("");
    }

    const lines = String(value || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (!lines.length) {
      return "";
    }

    return lines
      .map((line) => `<span class="nckh-v3-person-row">${escapeHtml(line)}</span>`)
      .join("");
  }

  function renderRows() {
    if (!el.tableBody) return;

    // Update record count
    if (el.recordCountInfo) {
      el.recordCountInfo.textContent = state.rows.length
        ? `Hiển thị ${state.rows.length} / ${state.rawRows.length} công trình`
        : "";
    }

    if (!state.rows.length) {
      el.tableBody.innerHTML = `
        <tr>
          <td colspan="13" class="text-center text-muted py-4">Không có dữ liệu</td>
        </tr>
      `;
      return;
    }

    const authorKeyword = normalizeText(el.authorMemberSearchInput?.value || "");
    const groups = new Map();

    if (authorKeyword) {
      for (const row of state.rows) {
        for (const person of getParticipantSummary(row)) {
          const personHaystack = normalizeText(`${person.name} ${person.unit}`);
          if (!personHaystack.includes(authorKeyword)) continue;

          if (!groups.has(person.key)) {
            groups.set(person.key, {
              label: `${person.name}${person.unit ? ` - ${person.unit}` : ""}`,
              rows: [],
              totalHours: 0,
              byPerson: true,
              isExternal: Boolean(person.isExternal),
            });
          }

          const group = groups.get(person.key);
          group.rows.push({ ...row, personHours: Number(person.hours || 0) });
          group.totalHours += Number(person.hours || 0);
        }
      }
    } else {
      for (const row of state.rows) {
        const key = row.loaiNckhLabel || "Khác";
        if (!groups.has(key)) {
          groups.set(key, {
            label: key,
            rows: [],
            totalHours: 0,
            byPerson: false,
          });
        }
        const group = groups.get(key);
        group.rows.push(row);
        group.totalHours += Number(row.tongSoTiet || 0);
      }
    }

    let html = "";
    let globalIndex = 0;

    for (const group of groups.values()) {
      const groupRows = group.rows;
      html += `
        <tr class="nckh-v3-group-header">
          <td colspan="13">
            <strong class="${group.byPerson ? (group.isExternal ? 'nckh-person-external' : 'nckh-person-internal') : ''}">${escapeHtml(group.label)}</strong>
            <span class="nckh-v3-group-count">${groupRows.length} công trình</span>
            <span class="nckh-v3-group-count">${formatHours(group.totalHours)} tiết</span>
          </td>
        </tr>
      `;

      for (const row of groupRows) {
        globalIndex++;
        const pending = state.pendingApprovals.get(row.id) || {};
        const currentKhoaDuyet = pending.khoaDuyet !== undefined ? pending.khoaDuyet : row.khoaDuyet;
        const currentVienDuyet = pending.vienNcDuyet !== undefined ? pending.vienNcDuyet : row.vienNcDuyet;

        const canToggleKhoa = state.permission.canApproveKhoa && currentVienDuyet !== 1;
        const canToggleVien = state.permission.canApprove && (currentKhoaDuyet === 1 || currentVienDuyet === 1);

        const tacGia = formatMultilineCell(row.tacGiaChinhDisplay || row.tacGiaChinh || "", row.tacGiaChinhItems);
        const thanhVien = formatMultilineCell(row.thanhVienDisplay || row.thanhVien || "", row.thanhVienItems);

        const canDeleteRow = state.permission.canDelete && currentKhoaDuyet !== 1 && currentVienDuyet !== 1;
        const deleteBtn = state.permission.canDelete
          ? `<button class="btn-action btn btn-outline-danger ${canDeleteRow ? '' : 'disabled'}" data-action="delete" data-id="${row.id}" ${canDeleteRow ? '' : 'disabled'} title="Xóa">
               <i class="bi bi-trash"></i>
             </button>`
          : "";

        html += `
          <tr data-id="${row.id}">
            <td>${globalIndex}</td>
            <td>${escapeHtml(row.phanLoai)}</td>
            <td class="text-start col-main">
              ${escapeHtml(row.ten_cong_trinh || row.tenCongTrinh)}
              ${row.fileMinhChung ? `<button type="button" class="btn btn-link p-0 text-primary ms-1 btn-preview-table-file" data-file="${escapeHtml(row.fileMinhChung)}" title="Xem trước file minh chứng" style="font-size:1.05rem;vertical-align:middle;text-decoration:none;"><i class="bi bi-paperclip"></i></button>` : ""}
            </td>
            <td class="text-start">${row.loaiNckh === "BAIBAO" ? escapeHtml(row.tenTapChi || "—") : ""}</td>
            <td>${escapeHtml(row.maSo || "")}</td>
            <td>${escapeHtml(row.xepLoai || "")}</td>
            <td>${formatDate(row.ngayNghiemThu)}</td>
            <td class="text-start col-people">${tacGia || ""}</td>
            <td class="text-start col-people">${thanhVien || ""}</td>
            <td>${formatHours(group.byPerson ? row.personHours : row.tongSoTiet)}</td>
            <td>
              <input
                type="checkbox"
                class="nckh-v3-checkbox nckh-v3-approval-khoa"
                data-id="${row.id}"
                ${currentKhoaDuyet === 1 ? "checked" : ""}
                ${canToggleKhoa ? "" : "disabled"}
              />
            </td>
            <td>
              <input
                type="checkbox"
                class="nckh-v3-checkbox nckh-v3-approval-vien"
                data-id="${row.id}"
                ${currentVienDuyet === 1 ? "checked" : ""}
                ${canToggleVien ? "" : "disabled"}
              />
            </td>
            <td class="col-actions">
              <button class="btn-action btn btn-outline-info" data-action="detail" data-id="${row.id}" title="Chi tiết">
                <i class="bi bi-eye"></i>
              </button>
              ${deleteBtn}
            </td>
          </tr>
        `;
      }
    }

    el.tableBody.innerHTML = html;
  }

  function formatParticipants(participants, role) {
    const list = (participants || []).filter((x) => 
      role === "tac_gia"
        ? (x.vaiTro === "tac_gia" || x.vaiTro === "tac_gia_lien_he")
        : x.vaiTro === role
    );
    if (!list.length) return "<em>Không có</em>";
    return list.map((item) => {
      const name = item.tenNhanVien || item.tenNgoai || "";
      const label = item.vaiTro === "tac_gia_lien_he" ? " (Liên hệ)" : "";
      return escapeHtml(name) + label;
    }).join("<br/>");
  }

  const HOI_DONG_ROLE_LABELS = {
    chu_tich: "Chủ tịch",
    phan_bien: "Phản biện",
    uy_vien: "Ủy viên",
  };

  function formatHoiDongParticipants(participants) {
    const list = participants || [];
    if (!list.length) return "<em>Không có</em>";

    const roleOrder = ["chu_tich", "phan_bien", "uy_vien"];
    const lines = [];

    roleOrder.forEach((role) => {
      const label = HOI_DONG_ROLE_LABELS[role] || role;
      list.filter((item) => item.vaiTro === role).forEach((item) => {
        const name = item.tenNhanVien || item.tenNgoai || "";
        lines.push(`${escapeHtml(name)} (${escapeHtml(label)})`);
      });
    });

    if (!lines.length) return "<em>Không có</em>";
    return lines.join("<br/>");
  }

  function toInputDate(value) {
    if (!value) return "";
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function editField(label, id, value, type = "text", extra = "") {
    const required = /\brequired\b/.test(extra);
    return `
      <div class="col-md-6 mb-2">
        <label class="form-label fw-semibold" for="${id}">${label}${required ? ' <span class="required">*</span>' : ""}</label>
        <input id="${id}" class="form-control" type="${type}" value="${escapeHtml(value ?? "")}" ${extra} />
      </div>
    `;
  }

  function uniqueParticipants(participants) {
    const seen = new Set();
    return (participants || []).filter((item) => {
      const key = [
        item.nhanvienId ? `in:${item.nhanvienId}` : `out:${item.tenNgoai || ""}|${item.donViNgoai || ""}`,
        item.vaiTro || "",
      ].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function buildParticipantRows(data, config, metadata = {}, allowLecturerEdit = false) {
    const participants = uniqueParticipants(data.participants);
    if (!participants.length) {
      return '<div class="text-muted small" id="editParticipantsEmpty">Chưa có thành viên tham gia.</div>';
    }

    const roleLabels = {
      tac_gia: "Tác giả / Chủ nhiệm",
      tac_gia_lien_he: "Tác giả liên hệ",
      thanh_vien: "Thành viên",
      chu_tich: "Chủ tịch",
      phan_bien: "Phản biện",
      uy_vien: "Ủy viên",
    };

    return participants.map((item, index) => {
      const external = item.nhanvienId === null || item.nhanvienId === undefined;
      const name = item.tenNhanVien || item.tenNgoai || "Không rõ tên";
      const role = roleLabels[item.vaiTro] || item.vaiTro || "Thành viên";

      if (allowLecturerEdit) {
        return `
          <div
            class="nckh-edit-participant nckh-edit-participant-row"
            data-participant-index="${index}"
            data-role="${escapeHtml(item.vaiTro || "thanh_vien")}"
            data-selected-id="${external ? "" : Number(item.nhanvienId)}"
          >
            <div class="nckh-edit-participant-editor">
              <div class="nckh-edit-participant-name-wrap">
                <input
                  type="text"
                  class="form-control nckh-edit-participant-name-input ${external ? 'nckh-person-external' : 'nckh-person-internal'}"
                  value="${escapeHtml(name)}"
                  placeholder="Nhập tên để tìm giảng viên"
                  autocomplete="off"
                />
                <div class="suggestions-list nckh-edit-participant-suggestions"></div>
              </div>
              <label class="checkbox-label nckh-edit-participant-external-toggle">
                <input type="checkbox" class="nckh-edit-participant-external" ${external ? "checked" : ""} />
                Ngoài học viện
              </label>
              <input
                type="text"
                class="form-control nckh-edit-participant-external-unit"
                value="${escapeHtml(external ? item.donViNgoai || "" : "")}"
                placeholder="Đơn vị công tác"
                ${external ? "" : "disabled"}
              />
              <span class="nckh-edit-person-role">${escapeHtml(role)}</span>
            </div>
          </div>
        `;
      }

      const unit = external && item.donViNgoai ? ` <span class="nckh-edit-person-unit">— ${escapeHtml(item.donViNgoai)}</span>` : "";
      const colorClass = external ? "nckh-person-external" : "nckh-person-internal";
      const nameHtml = `<span class="nckh-edit-person-name ${colorClass}"><i class="bi bi-person"></i> ${escapeHtml(name)}${unit}</span>`;

      return `
        <div class="nckh-edit-participant nckh-edit-participant-readonly">
          ${nameHtml}
          <span class="nckh-edit-person-role">${escapeHtml(role)}</span>
        </div>
      `;
    }).join("");
  }

  function clearParticipantSuggestions(container) {
    if (!container) return;
    container.innerHTML = "";
    container.classList.remove("show");
  }

  function bindEditParticipantEditors(metadata = {}) {
    const lecturerList = Array.isArray(metadata.giangVienList) ? metadata.giangVienList : [];
    const editContainer = Swal.getHtmlContainer();
    if (!editContainer) return;

    const rows = Array.from(editContainer.querySelectorAll(".nckh-edit-participant-row"));
    const clearAllSuggestions = () => {
      rows.forEach((row) => clearParticipantSuggestions(row.querySelector(".nckh-edit-participant-suggestions")));
    };

    rows.forEach((row) => {
      const input = row.querySelector(".nckh-edit-participant-name-input");
      const suggestions = row.querySelector(".nckh-edit-participant-suggestions");
      const externalToggle = row.querySelector(".nckh-edit-participant-external");
      const externalUnit = row.querySelector(".nckh-edit-participant-external-unit");
      if (!input || !suggestions || !externalToggle || !externalUnit) return;

      const renderSuggestions = () => {
        clearParticipantSuggestions(suggestions);
        if (externalToggle.checked) return;

        const query = normalizeText(input.value);
        if (query.length < 2) return;

        const matches = lecturerList
          .filter((item) => normalizeText(item.TenNhanVien).includes(query))
          .slice(0, 10);
        if (!matches.length) return;

        matches.forEach((lecturer) => {
          const suggestion = document.createElement("div");
          suggestion.className = "suggestion-item";
          suggestion.textContent = lecturer.TenNhanVien || "";
          suggestion.addEventListener("click", () => {
            const lecturerId = Number(lecturer.id);
            if (!Number.isFinite(lecturerId) || lecturerId <= 0) return;
            row.dataset.selectedId = String(lecturerId);
            input.value = lecturer.TenNhanVien || "";
            input.classList.remove("nckh-person-external");
            input.classList.add("nckh-person-internal");
            clearParticipantSuggestions(suggestions);
          });
          suggestions.appendChild(suggestion);
        });
        suggestions.classList.add("show");
      };

      const syncExternalMode = () => {
        if (externalToggle.checked) {
          row.dataset.selectedId = "";
          externalUnit.disabled = false;
          input.classList.remove("nckh-person-internal");
          input.classList.add("nckh-person-external");
        } else {
          externalUnit.disabled = true;
          externalUnit.value = "";
          input.classList.remove("nckh-person-external");
          input.classList.add("nckh-person-internal");
        }
        clearParticipantSuggestions(suggestions);
      };

      input.addEventListener("input", () => {
        if (!externalToggle.checked) {
          row.dataset.selectedId = "";
          renderSuggestions();
        }
      });
      input.addEventListener("focus", renderSuggestions);
      externalToggle.addEventListener("change", syncExternalMode);

      syncExternalMode();
    });

    editContainer.addEventListener("click", (event) => {
      if (!event.target.closest(".nckh-edit-participant-name-wrap")) {
        clearAllSuggestions();
      }
    });
  }

  function buildEditFormHtml(data, config, metadata) {
    const phanLoaiOptions = Array.isArray(metadata?.phanLoaiOptions) ? metadata.phanLoaiOptions : [];
    const currentPhanLoai = String(data.phanLoai || "");
    const hasCurrentOption = phanLoaiOptions.some((item) => String(item.PhanLoai || "") === currentPhanLoai);
    const phanLoaiHtml = [
      '<option value="">-- Chọn phân loại --</option>',
      ...(!hasCurrentOption && currentPhanLoai
        ? [`<option value="${escapeHtml(currentPhanLoai)}" data-hours="${Number(data.tongSoTiet || 0)}" selected>${escapeHtml(currentPhanLoai)}</option>`]
        : []),
      ...phanLoaiOptions.map((item) => {
        const value = String(item.PhanLoai || "");
        const hours = Number(item.SoGio || 0);
        return `<option value="${escapeHtml(value)}" data-hours="${hours}" ${value === currentPhanLoai ? "selected" : ""}>${escapeHtml(value)} (${String(hours).replace(".", ",")} tiết)</option>`;
      }),
    ].join("");

    const articleFields = config.article
      ? `${editField("Tên tạp chí / hội thảo", "editTenTapChi", data.tenTapChi, "text", config.requiredTenTapChi ? "required" : "")}
         ${editField("Số báo", "editSoBao", data.soBao)}
         ${editField("Số trích dẫn", "editSoTrichDan", data.soTrichDan, "number", "min=\"0\" step=\"1\"")}
         ${editField("Số quyết định", "editSoQuyetDinh", data.soQuyetDinh)}
         ${editField("Ngày quyết định", "editNgayQuyetDinh", toInputDate(data.ngayQuyetDinh), "date")}
         <div class="col-12 mb-2">
           <label class="form-label fw-semibold" for="editFileMinhChung">File minh chứng đính kèm (PDF, DOC, DOCX)</label>
           ${data.fileMinhChung ? `<div class="mb-1 small text-muted"><i class="bi bi-paperclip"></i> File hiện tại: <a href="${escapeHtml(data.fileMinhChung)}" target="_blank" rel="noopener noreferrer">${escapeHtml(data.fileMinhChung.split("/").pop())}</a></div>` : ""}
           <input type="file" id="editFileMinhChung" class="form-control" accept=".pdf,.doc,.docx" />
         </div>
         ${editField("ISSN/ISBN", "editIssnIsbn", data.issnIsbn)}
         ${editField("DOI", "editDoi", data.doi)}
         ${editField("Link minh chứng", "editLinkMinhChung", data.linkMinhChung)}
         ${editField("Volumn", "editVolumn", data.volumn)}
         ${editField("Number", "editNumber", data.number)}
         ${editField("Page", "editPage", data.page)}
         ${editField("Bài báo thuộc đề tài có mã đề tài", "editThuocDeTai", data.thuocDeTai, "text", 'maxlength="255" placeholder="Nhập mã đề tài (nếu có)"')}`
      : "";
    const awardFields = config.award
      ? `${editField("Số quyết định", "editSoQuyetDinh", data.soQuyetDinh)}
         ${editField("Ngày quyết định", "editNgayQuyetDinh", toInputDate(data.ngayQuyetDinh), "date")}`
      : "";

    const currentNamHoc = String(data.namHoc || "");
    const yearOptionList = Array.from(el.namHocFilter?.options || []);
    if (currentNamHoc && !yearOptionList.some((option) => option.value === currentNamHoc)) {
      yearOptionList.unshift({ value: currentNamHoc, textContent: currentNamHoc });
    }
    const yearOptions = yearOptionList
      .map((option) => `<option value="${escapeHtml(option.value)}" ${option.value === currentNamHoc ? "selected" : ""}>${escapeHtml(option.textContent)}</option>`)
      .join("");
    const participantYears = Math.max(1, ...(data.participants || []).map((item) => Number(item.namThucHien || 1)));
    const currentXepLoai = String(data.xepLoai || "");
    const xepLoaiOptions = ["Đạt", "Giỏi", "Xuất sắc"];
    if (currentXepLoai && !xepLoaiOptions.includes(currentXepLoai)) {
      xepLoaiOptions.unshift(currentXepLoai);
    }

    return `
      <form id="nckhInlineEditForm" class="nckh-edit-form">
        <div class="nckh-edit-section">
          <div class="nckh-edit-section-title"><i class="bi bi-file-earmark-text"></i> Thông tin công trình</div>
          <div class="row g-3">
          <div class="col-12">
            <label class="form-label fw-semibold" for="editTenCongTrinh">Tên công trình <span class="required">*</span></label>
            <input id="editTenCongTrinh" class="form-control" required value="${escapeHtml(data.tenCongTrinh || "")}" />
          </div>
          <div class="col-md-6 mb-2">
            <label class="form-label fw-semibold" for="editPhanLoai">Phân loại <span class="required">*</span></label>
            <select id="editPhanLoai" class="form-select" required>${phanLoaiHtml}</select>
          </div>
          <div class="col-md-6 mb-2">
            <label class="form-label fw-semibold" for="editNamHoc">Năm học <span class="required">*</span></label>
            <select id="editNamHoc" class="form-select" required>${yearOptions}</select>
          </div>
          <div class="col-md-4 mb-2">
            <label class="form-label fw-semibold" for="editXepLoai">Xếp loại${config.requiredXepLoai !== false ? ' <span class="required">*</span>' : ""}</label>
            <select id="editXepLoai" class="form-select" ${config.requiredXepLoai !== false ? "required" : ""}>
              ${config.requiredXepLoai === false ? `<option value="" ${!data.xepLoai ? "selected" : ""}>-- Không bắt buộc --</option>` : ""}
              ${xepLoaiOptions.map((value) => `<option value="${escapeHtml(value)}" ${value === currentXepLoai ? "selected" : ""}>${escapeHtml(value)}</option>`).join("")}
            </select>
          </div>
          <div class="col-md-4 mb-2">
            <label class="form-label fw-semibold" for="editTongSoTiet">Tổng số tiết</label>
            <input id="editTongSoTiet" class="form-control" readonly value="${formatHours(data.tongSoTiet)}" />
          </div>
          <div class="col-md-4 mb-2">
            <label class="form-label fw-semibold" for="editSoNamThucHien">Số năm thực hiện</label>
            <input id="editSoNamThucHien" class="form-control" type="number" min="1" step="1" value="${participantYears}" />
          </div>
          ${config.requiredDate ? editField("Ngày nghiệm thu", "editNgayNghiemThu", toInputDate(data.ngayNghiemThu), "date", "required") : config.article ? editField("Ngày công bố", "editNgayNghiemThu", toInputDate(data.ngayNghiemThu), "date") : ""}
          ${config.showMaSo ? editField(config.maSoLabel || (config.council ? "Số quyết định" : "Mã số"), "editMaSo", data.maSo, "text", config.requiredMaSo !== false ? "required" : "") : ""}
          ${articleFields}${awardFields}
          </div>
        </div>

        <div class="nckh-edit-section">
          <div class="nckh-edit-section-title"><i class="bi bi-people"></i> Danh sách tham gia</div>
          <div class="nckh-edit-readonly-note"><i class="bi bi-info-circle"></i> Giữ nguyên số lượng dòng tham gia; có thể đổi giảng viên hoặc chuyển sang ngoài học viện. Không sửa số tiết trực tiếp.</div>
          <div id="editParticipants" class="nckh-edit-participants">${buildParticipantRows(data, config, metadata, true)}</div>
        </div>

        <div class="d-flex justify-content-end gap-2 mt-3">
          <button type="button" class="btn btn-outline-secondary" id="editCancelBtn">Hủy</button>
          <button type="submit" class="btn btn-primary" id="editSaveBtn"><i class="bi bi-save"></i> Lưu thay đổi</button>
        </div>
      </form>
    `;
  }

  function collectEditPayload(data, config) {
    const selectedOption = document.getElementById("editPhanLoai")?.selectedOptions[0];
    const participants = uniqueParticipants(data.participants);
    const payload = {
      tenCongTrinh: String(document.getElementById("editTenCongTrinh")?.value || "").trim(),
      loaiNckh: data.loaiNckh,
      phanLoai: String(document.getElementById("editPhanLoai")?.value || "").trim(),
      namHoc: String(document.getElementById("editNamHoc")?.value || "").trim(),
      tongSoTiet: Number(selectedOption?.dataset.hours || data.tongSoTiet || 0),
      soNamThucHien: Number(document.getElementById("editSoNamThucHien")?.value || 1),
      xepLoai: document.getElementById("editXepLoai")?.value || null,
      tacGiaIds: [],
      thanhVienIds: [],
      tacGiaLienHeIds: [],
      tacGiaNgoai: [],
      thanhVienNgoai: [],
      tacGiaLienHeNgoai: [],
      vaiTro: null,
    };

    let participantError = "";
    const seenInternalIds = new Set();
    const seenExternalPeople = new Set();
    const participantRows = Array.from(document.querySelectorAll(".nckh-edit-participant-row"));
    if (participantRows.length !== participants.length) {
      participantError = "Danh sách thành viên chỉnh sửa không hợp lệ.";
    }

    if (config.requiredDate || config.article) {
      payload.ngayNghiemThu = document.getElementById("editNgayNghiemThu")?.value || null;
    }

    if (config.showMaSo) {
      payload.maSo = document.getElementById("editMaSo")?.value?.trim() || null;
    }

    if (config.article) {
      payload.tenTapChi = document.getElementById("editTenTapChi")?.value?.trim() || null;
      payload.soBao = document.getElementById("editSoBao")?.value?.trim() || null;
      payload.soTrichDan = document.getElementById("editSoTrichDan")?.value === "" ? null : Number(document.getElementById("editSoTrichDan")?.value);
      payload.ngayQuyetDinh = document.getElementById("editNgayQuyetDinh")?.value || null;
      payload.issnIsbn = document.getElementById("editIssnIsbn")?.value?.trim() || null;
      payload.doi = document.getElementById("editDoi")?.value?.trim() || null;
      payload.linkMinhChung = document.getElementById("editLinkMinhChung")?.value?.trim() || null;
      payload.volumn = document.getElementById("editVolumn")?.value?.trim() || null;
      payload.number = document.getElementById("editNumber")?.value?.trim() || null;
      payload.page = document.getElementById("editPage")?.value?.trim() || null;
      payload.thuocDeTai = document.getElementById("editThuocDeTai")?.value?.trim() || null;
    }
    if (config.award) {
      payload.soQuyetDinh = document.getElementById("editSoQuyetDinh")?.value?.trim() || null;
      payload.ngayQuyetDinh = document.getElementById("editNgayQuyetDinh")?.value || null;
    }

    participantRows.forEach((row, index) => {
      const participant = participants[index];
      if (!participant) {
        participantError = participantError || "Danh sách thành viên chỉnh sửa không hợp lệ.";
        return;
      }

      const role = row.dataset.role || participant.vaiTro || "thanh_vien";
      const isExternal = row.querySelector(".nckh-edit-participant-external")?.checked === true;
      if (isExternal) {
        const item = {
          ten: String(row.querySelector(".nckh-edit-participant-name-input")?.value || "").trim(),
          donVi: String(row.querySelector(".nckh-edit-participant-external-unit")?.value || "").trim(),
        };
        if (!item.ten || !item.donVi) {
          participantError = participantError || `Vui lòng nhập tên và đơn vị công tác cho thành viên thứ ${index + 1}.`;
          return;
        }
        const externalKey = `${normalizeText(item.ten)}|${normalizeText(item.donVi)}`;
        if (seenExternalPeople.has(externalKey)) {
          participantError = participantError || `Thành viên ngoài học viện thứ ${index + 1} bị trùng.`;
          return;
        }
        seenExternalPeople.add(externalKey);
        if (config.council) {
          payload.tacGiaNgoai.push(item);
          payload.vaiTro = role;
        }
        else if (role === "tac_gia_lien_he") payload.tacGiaLienHeNgoai.push(item);
        else if (role === "tac_gia") payload.tacGiaNgoai.push(item);
        else payload.thanhVienNgoai.push(item);
        return;
      }

      const id = Number(row.dataset.selectedId || 0);
      if (!id) {
        participantError = participantError || `Vui lòng chọn giảng viên cho thành viên thứ ${index + 1} từ danh sách gợi ý.`;
        return;
      }
      if (seenInternalIds.has(id)) {
        participantError = participantError || `Giảng viên ở dòng thứ ${index + 1} bị trùng.`;
        return;
      }
      seenInternalIds.add(id);
      if (config.council) {
        payload.tacGiaIds.push(id);
        payload.vaiTro = role;
      } else if (role === "tac_gia_lien_he") payload.tacGiaLienHeIds.push(id);
      else if (role === "tac_gia") payload.tacGiaIds.push(id);
      else payload.thanhVienIds.push(id);
    });

    return { payload, participantError };
  }

  function openFilePreviewModal(fileUrl, fileName) {
    let modal = document.getElementById("nckhFilePreviewModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "nckhFilePreviewModal";
      modal.className = "nckh-file-preview-overlay";
      modal.innerHTML = `
        <div class="nckh-file-preview-dialog">
          <div class="nckh-file-preview-header">
            <div class="nckh-file-preview-title">
              <i class="bi bi-file-earmark-text text-primary"></i>
              <span id="previewModalFileName">Xem file minh chứng</span>
            </div>
            <div class="nckh-file-preview-actions">
              <a id="previewModalDownloadBtn" href="#" download class="btn btn-primary btn-sm d-inline-flex align-items-center gap-1">
                <i class="bi bi-download"></i> Tải về
              </a>
              <button type="button" class="btn btn-outline-secondary btn-sm" id="previewModalCloseBtn">
                <i class="bi bi-x-lg"></i> Đóng
              </button>
            </div>
          </div>
          <div class="nckh-file-preview-body" id="previewModalBody"></div>
        </div>
      `;
      document.body.appendChild(modal);

      modal.querySelector("#previewModalCloseBtn")?.addEventListener("click", () => {
        closeFilePreviewModal();
      });

      modal.addEventListener("click", (e) => {
        if (e.target === modal) {
          closeFilePreviewModal();
        }
      });
    }

    const titleEl = modal.querySelector("#previewModalFileName");
    const downloadBtn = modal.querySelector("#previewModalDownloadBtn");
    const bodyEl = modal.querySelector("#previewModalBody");

    const displayName = fileName || String(fileUrl).split("/").pop().split("\\").pop();
    if (titleEl) titleEl.textContent = displayName;
    if (downloadBtn) {
      downloadBtn.href = fileUrl;
      downloadBtn.download = displayName;
    }

    const ext = String(fileUrl).split(".").pop().toLowerCase();

    if (bodyEl) {
      if (ext === "pdf") {
        bodyEl.innerHTML = `<iframe src="${fileUrl}" style="width: 100%; height: 100%; border: none;" title="${escapeHtml(displayName)}"></iframe>`;
      } else if (ext === "doc" || ext === "docx") {
        bodyEl.innerHTML = `
          <div style="text-align: center; padding: 40px 24px; background: #ffffff; border-radius: 12px; max-width: 520px; box-shadow: 0 4px 16px rgba(0,0,0,0.1); margin: auto;">
            <i class="bi bi-file-earmark-word-fill text-primary" style="font-size: 4rem;"></i>
            <h5 class="mt-3 mb-2" style="color: #1e293b; font-weight: 700;">${escapeHtml(displayName)}</h5>
            <p class="text-muted small mb-4" style="line-height: 1.5;">
              Định dạng Word (.${ext}) không hỗ trợ xem trực tiếp trong trình duyệt offline. Vui lòng bấm nút bên dưới để tải file về máy tính và xem nội dung.
            </p>
            <a href="${fileUrl}" download="${escapeHtml(displayName)}" class="btn btn-primary px-4 py-2" style="font-weight: 600;">
              <i class="bi bi-download me-2"></i> Tải về file Word (.${ext.toUpperCase()})
            </a>
          </div>
        `;
      } else if (["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) {
        bodyEl.innerHTML = `<img src="${fileUrl}" style="max-width: 100%; max-height: 100%; object-fit: contain; margin: auto;" alt="${escapeHtml(displayName)}" />`;
      } else {
        bodyEl.innerHTML = `<iframe src="${fileUrl}" style="width: 100%; height: 100%; border: none;" title="${escapeHtml(displayName)}"></iframe>`;
      }
    }

    modal.style.display = "flex";

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        closeFilePreviewModal();
        document.removeEventListener("keydown", onKeyDown);
      }
    };
    document.addEventListener("keydown", onKeyDown);
  }

  function closeFilePreviewModal() {
    const modal = document.getElementById("nckhFilePreviewModal");
    if (modal) {
      modal.style.display = "none";
      const bodyEl = modal.querySelector("#previewModalBody");
      if (bodyEl) bodyEl.innerHTML = "";
    }
  }

  function buildDetailHtml(data) {
    const participantHtml = `
      <div class="nckh-edit-section nckh-detail-participant-section">
        <div class="nckh-edit-section-title"><i class="bi bi-people"></i> Danh sách tham gia</div>
        <div class="nckh-edit-readonly-note"><i class="bi bi-lock"></i> Thành viên chỉ xem, không chỉnh sửa tại đây.</div>
        <div class="nckh-edit-participants">${buildParticipantRows(data, {})}</div>
      </div>
    `;
    const maSoLabel = {
      DETAI_DUAN: "Mã đề tài",
      BAIBAO: "Chỉ số tạp chí/hội nghị",
      SACHGIAOTRINH: "Số quyết định",
      HUONGDAN: "Mã đề tài",
      HOIDONG: "Số quyết định",
    }[data.loaiNckh] || "Mã số";
    const dateLabel = data.loaiNckh === "BAIBAO" ? "Ngày công bố" : "Ngày nghiệm thu";
    const khoaValue = data.tenPhongBan || data.maPhongBan || "";
    const statusValue = Number(data.vienNcDuyet) === 1
      ? "Đã duyệt cấp viện"
      : Number(data.khoaDuyet) === 1
        ? "Đã duyệt cấp khoa"
        : "Chưa duyệt";
    const articleMetadata = data.loaiNckh === "BAIBAO"
      ? `
          <div class="nckh-detail-item"><span class="nckh-detail-label">ISSN/ISBN</span><div class="nckh-detail-value">${escapeHtml(data.issnIsbn || "—")}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">DOI</span><div class="nckh-detail-value">${escapeHtml(data.doi || "—")}</div></div>
          <div class="nckh-detail-item is-wide"><span class="nckh-detail-label">Link minh chứng</span><div class="nckh-detail-value">${escapeHtml(data.linkMinhChung || "—")}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">Volumn</span><div class="nckh-detail-value">${escapeHtml(data.volumn || "—")}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">Number</span><div class="nckh-detail-value">${escapeHtml(data.number || "—")}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">Page</span><div class="nckh-detail-value">${escapeHtml(data.page || "—")}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">Bài báo thuộc đề tài có mã đề tài</span><div class="nckh-detail-value">${escapeHtml(data.thuocDeTai || "—")}</div></div>
        `
      : "";
    const editButton = state.permission.canEdit && Number(data.vienNcDuyet) !== 1
      ? '<button type="button" class="btn btn-primary" id="detailEditBtn"><i class="bi bi-pencil"></i> Sửa</button>'
      : "";

    const isBaiBao = data.loaiNckh === "BAIBAO";
    const hasFile = Boolean(data.fileMinhChung);
    const fileName = hasFile ? String(data.fileMinhChung).split("/").pop().split("\\").pop() : "";
    const fileExt = hasFile ? fileName.split(".").pop().toLowerCase() : "";
    const fileIcon = fileExt === "pdf"
      ? "bi-file-earmark-pdf-fill text-danger"
      : fileExt === "doc" || fileExt === "docx"
        ? "bi-file-earmark-word-fill text-primary"
        : "bi-file-earmark-text-fill text-secondary";

    const fileMinhChungHtml = isBaiBao || hasFile
      ? hasFile
        ? `
          <div class="nckh-detail-item is-wide nckh-file-clickable" id="detailFileMinhChungItem" role="button" title="Nhấn để xem trước và tải về file minh chứng">
            <span class="nckh-detail-label">File minh chứng</span>
            <div class="nckh-detail-value mt-1 d-flex align-items-center justify-content-between flex-wrap gap-2">
              <div class="d-flex align-items-center gap-2" style="min-width: 0;">
                <i class="bi ${fileIcon} fs-5 flex-shrink-0"></i>
                <span class="fw-semibold text-primary text-decoration-underline file-name-text text-truncate">${escapeHtml(fileName)}</span>
              </div>
              <span class="badge bg-primary-subtle text-primary border border-primary-subtle py-1 px-2 flex-shrink-0">
                <i class="bi bi-eye me-1"></i> Xem file & tải về
              </span>
            </div>
          </div>
        `
        : `
          <div class="nckh-detail-item is-wide" id="detailFileMinhChungItem">
            <span class="nckh-detail-label">File minh chứng</span>
            <div class="nckh-detail-value text-muted fst-italic">
              Chưa có
            </div>
          </div>
        `
      : "";

    return `
      <div class="nckh-detail-content">
        <div class="nckh-detail-grid">
          <div class="nckh-detail-item"><span class="nckh-detail-label">Loại NCKH</span><div class="nckh-detail-value">${escapeHtml(data.loaiNckhLabel)}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">Phân loại</span><div class="nckh-detail-value">${escapeHtml(data.phanLoai)}</div></div>
          <div class="nckh-detail-item is-wide"><span class="nckh-detail-label">Tên công trình</span><div class="nckh-detail-value">${escapeHtml(data.tenCongTrinh)}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">Năm học</span><div class="nckh-detail-value">${escapeHtml(data.namHoc)}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">${maSoLabel}</span><div class="nckh-detail-value">${escapeHtml(data.maSo || "—")}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">Xếp loại</span><div class="nckh-detail-value">${escapeHtml(data.xepLoai || "—")}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">${dateLabel}</span><div class="nckh-detail-value">${formatDate(data.ngayNghiemThu) || "—"}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">Tổng số tiết</span><div class="nckh-detail-value">${formatHours(data.tongSoTiet)}</div></div>
          <div class="nckh-detail-item"><span class="nckh-detail-label">Trạng thái</span><div class="nckh-detail-value">${statusValue}</div></div>
          ${khoaValue ? `<div class="nckh-detail-item is-full"><span class="nckh-detail-label">Khoa</span><div class="nckh-detail-value">${escapeHtml(khoaValue)}</div></div>` : ""}
          ${fileMinhChungHtml}
          ${articleMetadata}
        </div>
        ${participantHtml}
      </div>
      <div class="nckh-modal-actions">
        ${editButton}
        <button type="button" class="btn btn-outline-secondary" id="detailCloseBtn">Đóng</button>
      </div>
    `;
  }

  function bindDetailActions(data) {
    Swal.getHtmlContainer()?.querySelector("#detailCloseBtn")?.addEventListener("click", () => Swal.close());
    Swal.getHtmlContainer()?.querySelector("#detailEditBtn")?.addEventListener("click", () => enterEditMode(data));

    if (data.fileMinhChung) {
      const fileItem = Swal.getHtmlContainer()?.querySelector("#detailFileMinhChungItem.nckh-file-clickable");
      if (fileItem) {
        fileItem.addEventListener("click", () => {
          const fileName = String(data.fileMinhChung).split("/").pop().split("\\").pop();
          openFilePreviewModal(data.fileMinhChung, fileName);
        });
      }
    }
  }

  function showDetailMode(data) {
    Swal.update({
      title: "Chi tiết công trình",
      html: buildDetailHtml(data),
      width: "1100px",
      customClass: { popup: "nckh-v3-swal-popup" },
      showConfirmButton: false,
      showCancelButton: false,
    });
    bindDetailActions(data);
  }

  async function enterEditMode(data) {
    if (!state.permission.canEdit) {
      await Swal.fire("Không có quyền", "Bạn không có quyền sửa công trình NCKH", "warning");
      return;
    }
    const config = getEditConfig(data.loaiNckh);
    if (!config) {
      await Swal.fire("Thông báo", "Loại NCKH này chưa hỗ trợ chỉnh sửa", "info");
      return;
    }

    Swal.update({ title: `Sửa ${data.loaiNckhLabel || "công trình NCKH"}`, html: '<div class="nckh-detail-content text-center py-5 text-muted"><i class="bi bi-arrow-repeat"></i><div class="mt-2">Đang tải biểu mẫu...</div></div>', width: "1100px", customClass: { popup: "nckh-v3-swal-popup" }, showConfirmButton: false, showCancelButton: false });
    const metadataResult = await api.metadata(config.slug);
    if (!metadataResult.success) {
      await Swal.fire("Thất bại", metadataResult.message || "Không thể tải biểu mẫu sửa", "error");
      return;
    }

    Swal.update({ html: buildEditFormHtml(data, config, metadataResult.data), width: "1100px", customClass: { popup: "nckh-v3-swal-popup" }, showConfirmButton: false, showCancelButton: false });
    bindEditParticipantEditors(metadataResult.data);
    Swal.getHtmlContainer()?.querySelector("#editPhanLoai")?.addEventListener("change", (event) => {
      const option = event.target.selectedOptions[0];
      const total = Number(option?.dataset.hours || 0);
      const totalEl = document.getElementById("editTongSoTiet");
      if (totalEl && total > 0) totalEl.value = formatHours(total);
    });
    Swal.getHtmlContainer()?.querySelector("#editCancelBtn")?.addEventListener("click", () => showDetailMode(data));
    Swal.getHtmlContainer()?.querySelector("#nckhInlineEditForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const { payload, participantError } = collectEditPayload(data, config);
      if (participantError) {
        await Swal.fire("Thiếu thông tin", participantError, "warning");
        return;
      }
      if (!payload.tenCongTrinh || !payload.phanLoai || !payload.namHoc || !payload.tongSoTiet) {
        await Swal.fire("Thiếu thông tin", "Vui lòng nhập đủ thông tin chính của công trình", "warning");
        return;
      }
      if (config.requiredDate && !payload.ngayNghiemThu) {
        await Swal.fire("Thiếu thông tin", "Vui lòng nhập ngày nghiệm thu", "warning");
        return;
      }
      if (config.requiredXepLoai !== false && !payload.xepLoai) {
        await Swal.fire("Thiếu thông tin", "Vui lòng chọn xếp loại", "warning");
        return;
      }
      if (config.requiredTenTapChi && !payload.tenTapChi) {
        await Swal.fire("Thiếu thông tin", "Vui lòng nhập tên tạp chí/hội thảo", "warning");
        return;
      }
      if (config.showMaSo && config.requiredMaSo !== false && !payload.maSo) {
        await Swal.fire("Thiếu thông tin", "Vui lòng nhập mã số / số quyết định", "warning");
        return;
      }

      const editFileInput = document.getElementById("editFileMinhChung");
      if (editFileInput && editFileInput.files && editFileInput.files.length > 0) {
        const file = editFileInput.files[0];
        if (file.size > 25 * 1024 * 1024) {
          await Swal.fire("File quá lớn", "Dung lượng file tối đa là 25MB", "warning");
          return;
        }
        const formData = new FormData();
        formData.append("fileMinhChung", file);
        try {
          const uploadRes = await fetch("/v3/nckh/upload-file", {
            method: "POST",
            body: formData,
          }).then((res) => res.json());

          if (!uploadRes.success) {
            await Swal.fire("Lỗi tải file", uploadRes.message || "Không thể tải file minh chứng lên hệ thống", "error");
            return;
          }
          payload.fileMinhChung = uploadRes.filePath;
        } catch (uploadErr) {
          console.error("Upload error:", uploadErr);
          await Swal.fire("Lỗi tải file", "Đã xảy ra lỗi khi tải file minh chứng", "error");
          return;
        }
      }

      const saveButton = document.getElementById("editSaveBtn");
      if (saveButton) saveButton.disabled = true;
      const result = await api.update(config.slug, data.id, payload);
      if (!result.success) {
        if (saveButton) saveButton.disabled = false;
        await Swal.fire("Thất bại", result.message || "Không thể cập nhật công trình", "error");
        return;
      }

      await Swal.fire("Thành công", result.message || "Cập nhật công trình thành công", "success");
      await loadData();
    });
  }

  async function showDetail(id) {
    if (id === null || id === undefined || String(id).trim() === "") {
      await Swal.fire("Thất bại", "ID bản ghi không hợp lệ", "error");
      return;
    }

    const result = await api.detail(id);
    if (!result.success) {
      await Swal.fire("Thất bại", result.message || "Không thể lấy chi tiết", "error");
      return;
    }

    const data = result.data;

    await Swal.fire({
      title: "Chi tiết công trình",
      html: buildDetailHtml(data),
      width: "1100px",
      customClass: { popup: "nckh-v3-swal-popup" },
      showConfirmButton: false,
      showCancelButton: false,
      didOpen: () => bindDetailActions(data),
    });
  }

  function updateSubmitButtonVisibility() {
    if (!el.submitApprovalsBtn) return;
    const hasPendingChanges = state.pendingApprovals.size > 0;
    el.submitApprovalsBtn.style.display = hasPendingChanges ? "inline-block" : "none";
  }

  function onKhoaDuyetChange(event) {
    if (!state.permission.canApproveKhoa) return;
    const checkbox = event.target.closest("input.nckh-v3-approval-khoa");
    if (!checkbox) return;

    const rowId = Number(checkbox.getAttribute("data-id"));
    const khoaDuyet = checkbox.checked ? 1 : 0;

    if (!state.pendingApprovals.has(rowId)) {
      state.pendingApprovals.set(rowId, {});
    }
    state.pendingApprovals.get(rowId).khoaDuyet = khoaDuyet;

    updateSubmitButtonVisibility();
  }

  function onVienDuyetChange(event) {
    if (!state.permission.canApprove) return;
    const checkbox = event.target.closest("input.nckh-v3-approval-vien");
    if (!checkbox) return;

    const rowId = Number(checkbox.getAttribute("data-id"));
    const vienNcDuyet = checkbox.checked ? 1 : 0;

    if (!state.pendingApprovals.has(rowId)) {
      state.pendingApprovals.set(rowId, {});
    }
    state.pendingApprovals.get(rowId).vienNcDuyet = vienNcDuyet;

    // Viện bỏ duyệt thì khoa cũng tự động bỏ duyệt.
    if (vienNcDuyet === 0) {
      state.pendingApprovals.get(rowId).khoaDuyet = 0;
    }

    updateSubmitButtonVisibility();
  }

  function onSelectAllKhoaDuyet(event) {
    if (!state.permission.canApproveKhoa) return;
    const checkbox = event.target;
    if (!checkbox) return;

    const newValue = checkbox.checked ? 1 : 0;

    for (const row of state.rows) {
      const pending = state.pendingApprovals.get(row.id) || {};
      const currentVienDuyet = pending.vienNcDuyet !== undefined ? pending.vienNcDuyet : row.vienNcDuyet;

      // Giống canToggleKhoa: không toggle khoa nếu viện đã duyệt
      if (currentVienDuyet === 1) continue;

      if (!state.pendingApprovals.has(row.id)) {
        state.pendingApprovals.set(row.id, {});
      }
      state.pendingApprovals.get(row.id).khoaDuyet = newValue;
    }

    updateSubmitButtonVisibility();
    renderRows();
  }

  function onSelectAllVienDuyet(event) {
    if (!state.permission.canApprove) return;
    const checkbox = event.target;
    if (!checkbox) return;

    const newValue = checkbox.checked ? 1 : 0;

    for (const row of state.rows) {
      const pending = state.pendingApprovals.get(row.id) || {};
      const currentKhoaDuyet = pending.khoaDuyet !== undefined ? pending.khoaDuyet : row.khoaDuyet;

      // Giống canToggleVien: chỉ toggle viện khi khoa đã duyệt hoặc viện đã duyệt
      const currentVienDuyet = pending.vienNcDuyet !== undefined ? pending.vienNcDuyet : row.vienNcDuyet;
      const canToggleVien = currentKhoaDuyet === 1 || currentVienDuyet === 1;
      if (!canToggleVien) continue;

      if (!state.pendingApprovals.has(row.id)) {
        state.pendingApprovals.set(row.id, {});
      }
      state.pendingApprovals.get(row.id).vienNcDuyet = newValue;
      if (newValue === 0) {
        state.pendingApprovals.get(row.id).khoaDuyet = 0;
      }
    }

    updateSubmitButtonVisibility();
    renderRows();
  }

  async function onSubmitApprovals() {
    if (!state.permission.canApprove && !state.permission.canApproveKhoa) {
      await Swal.fire("Không có quyền", "Bạn không có quyền duyệt công trình NCKH", "warning");
      return;
    }
    if (state.pendingApprovals.size === 0) {
      await Swal.fire("Thông báo", "Không có thay đổi nào để duyệt", "info");
      return;
    }

    const confirmed = await Swal.fire({
      title: "Xác nhận duyệt",
      text: `Bạn chắc chắn muốn duyệt ${state.pendingApprovals.size} công trình?`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Duyệt",
      cancelButtonText: "Hủy",
    });

    if (!confirmed.isConfirmed) return;

    const updates = Array.from(state.pendingApprovals.entries()).map(([id, changes]) => ({
      id: Number(id),
      ...changes,
    }));

    const result = await api.bulkApprovals(updates);
    if (!result.success) {
      await Swal.fire("Thất bại", result.message || "Không thể cập nhật duyệt", "error");
      return;
    }

    await Swal.fire("Thành công", result.message || "Cập nhật duyệt thành công", "success");

    // Clear pending approvals and reload data
    state.pendingApprovals.clear();
    updateSubmitButtonVisibility();
    await loadData();
  }

  async function loadData() {
    const namHoc = String(el.namHocFilter && el.namHocFilter.value ? el.namHocFilter.value : "").trim();
    const khoaId = String(el.khoaFilter && el.khoaFilter.value ? el.khoaFilter.value : "ALL").trim() || "ALL";

    if (!namHoc) {
      await Swal.fire("Thiếu thông tin", "Vui lòng chọn năm học", "warning");
      return;
    }

    const result = await api.list(namHoc, khoaId);
    if (!result.success) {
      await Swal.fire("Thất bại", result.message || "Không thể lấy dữ liệu", "error");
      return;
    }

    state.rawRows = Array.isArray(result.data) ? result.data : [];
    sortData();
    applyClientFilter();
  }

  async function init() {
    cacheElements();
    state.permission = getPermissionState();

    document.querySelectorAll('a[href="/v3/nckh/import"]').forEach((link) => {
      link.style.display = state.permission.canImport ? "" : "none";
    });

    if (el.selectAllKhoaDuyet) {
      el.selectAllKhoaDuyet.disabled = !state.permission.canApproveKhoa;
      if (state.permission.canApproveKhoa) {
        el.selectAllKhoaDuyet.addEventListener("change", onSelectAllKhoaDuyet);
      }
    }

    if (el.selectAllVienDuyet) {
      el.selectAllVienDuyet.disabled = !state.permission.canApprove;
      if (state.permission.canApprove) {
        el.selectAllVienDuyet.addEventListener("change", onSelectAllVienDuyet);
      }
    }

    const [yearResult, filterResult] = await Promise.all([
      api.getNamHoc().catch((err) => {
        console.warn("[NCKH V3] getNamHoc failed:", err);
        return null;
      }),
      api.getFilters().catch((err) => {
        console.warn("[NCKH V3] getFilters failed:", err);
        return null;
      }),
    ]);

    let namHocList = [];
    let activeNamHoc = null;

    if (filterResult && filterResult.success && filterResult.data) {
      if (Array.isArray(filterResult.data.namHocList) && filterResult.data.namHocList.length > 0) {
        namHocList = filterResult.data.namHocList;
      }
      activeNamHoc = filterResult.data.activeNamHoc || null;
      fillKhoaOptions(filterResult.data.khoaList || []);
    }

    // Nếu chưa có namHocList từ filterResult, lấy từ yearResult (/getNamHoc)
    if (namHocList.length === 0 && yearResult && yearResult.success) {
      namHocList = yearResult.NamHoc || [];
      const activeObj = (yearResult.NamHoc || []).find((x) => x.trangthai === 1);
      if (activeObj && activeObj.NamHoc) {
        activeNamHoc = activeObj.NamHoc;
      }
    }

    fillNamHocOptions(namHocList, activeNamHoc);

    if (el.loadDataBtn) {
      el.loadDataBtn.addEventListener("click", loadData);
    }

    if (el.namHocFilter) {
      el.namHocFilter.addEventListener("change", loadData);
    }

    if (el.khoaFilter) {
      el.khoaFilter.addEventListener("change", loadData);
    }

    if (el.submitApprovalsBtn) {
      el.submitApprovalsBtn.addEventListener("click", onSubmitApprovals);
    }

    if (el.workNameSearchInput) {
      el.workNameSearchInput.addEventListener("input", applyClientFilter);
    }

    if (el.authorMemberSearchInput) {
      el.authorMemberSearchInput.addEventListener("input", applyClientFilter);
    }

    if (el.tableBody) {
      el.tableBody.addEventListener("click", onTableClick);
      el.tableBody.addEventListener("change", (event) => {
        onKhoaDuyetChange(event);
        onVienDuyetChange(event);
      });
    }

    // Attach sortable column headers click listeners
    document.querySelectorAll("th.sortable").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.getAttribute("data-sort");
        if (state.currentSort.key === key) {
          state.currentSort.direction = state.currentSort.direction === "asc" ? "desc" : "asc";
        } else {
          state.currentSort.key = key;
          state.currentSort.direction = "asc";
        }
        sortData();
        applyClientFilter();
        updateSortIndicators();
      });
    });

    updateSortIndicators();

    await loadData();
  }

  function onTableClick(event) {
    const previewBtn = event.target.closest(".btn-preview-table-file");
    if (previewBtn) {
      event.preventDefault();
      event.stopPropagation();
      const fileUrl = previewBtn.getAttribute("data-file");
      const fileName = String(fileUrl).split("/").pop().split("\\").pop();
      openFilePreviewModal(fileUrl, fileName);
      return;
    }

    const button = event.target.closest("button[data-action]");
    if (!button) return;

    if (button.hasAttribute('disabled') || button.classList.contains('disabled')) return;

    const action = button.getAttribute("data-action");
    const id = button.getAttribute("data-id");

    if (action === "detail") {
      showDetail(id);
    } else if (action === "delete") {
      deleteRecord(id);
    }
  }

  async function deleteRecord(id) {
    if (!id) return;
    if (!state.permission.canDelete) {
      await Swal.fire("Không có quyền", "Bạn không có quyền xóa công trình NCKH", "warning");
      return;
    }

    if (state.pendingApprovals.has(Number(id))) {
      const pending = state.pendingApprovals.get(Number(id));
      if (pending.vienNcDuyet === 1) {
        await Swal.fire("Lỗi", "Bạn đang chuẩn bị duyệt viện công trình này. Vui lòng bỏ đánh dấu duyệt rồi thử lại.", "error");
        return;
      }
    }

    const confirmed = await Swal.fire({
      title: "Xác nhận xóa?",
      text: "Bạn có chắc chắn muốn xóa công trình này không? Hành động này không thể hoàn tác.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#d33",
      cancelButtonColor: "#3085d6",
      confirmButtonText: "Xóa",
      cancelButtonText: "Hủy"
    });

    if (!confirmed.isConfirmed) return;

    try {
      const response = await fetch(`/v3/nckh/records/${id}`, {
        method: "DELETE"
      });
      const result = await response.json();

      if (!result.success) {
        await Swal.fire("Thất bại", result.message || "Không thể xóa công trình", "error");
        return;
      }

      await Swal.fire("Thành công", result.message || "Đã xóa công trình", "success");
      await loadData();
    } catch (error) {
      console.error("[NCKH V3] delete error:", error);
      await Swal.fire("Lỗi", "Đã xảy ra lỗi khi xóa công trình", "error");
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    init().catch(async (error) => {
      console.error("[NCKH V3] list init error:", error);
      await Swal.fire("Lỗi", "Không thể khởi tạo trang xem chung", "error");
    });
  });
})();
