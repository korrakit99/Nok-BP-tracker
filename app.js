/* ==========================================================================
   Blood Pressure Tracker PWA — Application Logic
   Storage: localStorage (offline-first, single-user)
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEY = 'bp_nature_records_v1';
  const META_KEY = 'bp_nature_meta_v1';

  const THAI_MONTHS = [
    'มกราคม',
    'กุมภาพันธ์',
    'มีนาคม',
    'เมษายน',
    'พฤษภาคม',
    'มิถุนายน',
    'กรกฎาคม',
    'สิงหาคม',
    'กันยายน',
    'ตุลาคม',
    'พฤศจิกายน',
    'ธันวาคม'
  ];

  // State
  let records = [];
  let meta = { lastBackupAt: null };
  let sortDesc = true;
  let chartRange = '14';
  let chartShowPulse = true;
  let chartSelectedIdx = -1;
  let deferredInstallPrompt = null;
  let toastTimer = null;

  // DOM Elements
  const el = {
    liveClock: document.getElementById('liveClock'),
    installBtn: document.getElementById('installBtn'),

    avgAllLabel: document.getElementById('avgAllLabel'),
    avgAllBp: document.getElementById('avgAllBp'),
    avgAllPulse: document.getElementById('avgAllPulse'),
    avg7Label: document.getElementById('avg7Label'),
    avg7Bp: document.getElementById('avg7Bp'),
    avg7Pulse: document.getElementById('avg7Pulse'),
    latestLabel: document.getElementById('latestLabel'),
    latestBp: document.getElementById('latestBp'),
    latestStatus: document.getElementById('latestStatus'),

    formPanel: document.getElementById('formPanel'),
    formTitle: document.getElementById('formTitle'),
    formThaiPreview: document.getElementById('formThaiPreview'),
    bpForm: document.getElementById('bpForm'),
    editId: document.getElementById('editId'),
    inputDate: document.getElementById('inputDate'),
    inputTime: document.getElementById('inputTime'),
    inputSys: document.getElementById('inputSys'),
    inputDia: document.getElementById('inputDia'),
    inputPulse: document.getElementById('inputPulse'),
    inputNote: document.getElementById('inputNote'),
    useNowBtn: document.getElementById('useNowBtn'),
    submitBtn: document.getElementById('submitBtn'),
    cancelEditBtn: document.getElementById('cancelEditBtn'),

    monthFilter: document.getElementById('monthFilter'),
    printFrom: document.getElementById('printFrom'),
    printTo: document.getElementById('printTo'),
    chartBtn: document.getElementById('chartBtn'),
    printBtn: document.getElementById('printBtn'),

    backupStatusText: document.getElementById('backupStatusText'),
    exportJsonBtn: document.getElementById('exportJsonBtn'),
    importJsonBtn: document.getElementById('importJsonBtn'),
    importFileInput: document.getElementById('importFileInput'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    clearAllBtn: document.getElementById('clearAllBtn'),

    recordCountBadge: document.getElementById('recordCountBadge'),
    sortToggleBtn: document.getElementById('sortToggleBtn'),
    desktopTableWrap: document.getElementById('desktopTableWrap'),
    recordsTableBody: document.getElementById('recordsTableBody'),
    mobileRecordsList: document.getElementById('mobileRecordsList'),
    emptyState: document.getElementById('emptyState'),

    printReport: document.getElementById('printReport'),
    chartModalOverlay: document.getElementById('chartModalOverlay'),
    chartModalSubtitle: document.getElementById('chartModalSubtitle'),
    closeChartBtn: document.getElementById('closeChartBtn'),
    togglePulseLine: document.getElementById('togglePulseLine'),
    chartPointInfo: document.getElementById('chartPointInfo'),
    chartCanvasWrap: document.getElementById('chartCanvasWrap'),
    legendPulseItem: document.getElementById('legendPulseItem'),
    chartStatsStrip: document.getElementById('chartStatsStrip'),
    modalOverlay: document.getElementById('modalOverlay'),
    modalTitle: document.getElementById('modalTitle'),
    modalMessage: document.getElementById('modalMessage'),
    modalActions: document.getElementById('modalActions'),
    toast: document.getElementById('toast')
  };

  /* ------------------------------------------------------------------------
     Utilities: Formatting & Blood Pressure Classification
     ------------------------------------------------------------------------ */

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function getNowDateStr(d = new Date()) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function getNowTimeStr(d = new Date()) {
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  // e.g. "2026-12-16" -> "16-12-69" (Thai Buddhist Era 2-digit year)
  function formatThaiDateShort(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '-';
    const [y, m, d] = isoDate.split('-').map(Number);
    const beShort = String((y + 543) % 100).padStart(2, '0');
    return `${d}-${m}-${beShort}`;
  }

  // e.g. "2026-12-16" -> "16 ธันวาคม 2569"
  function formatThaiDateFull(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '-';
    const [y, m, d] = isoDate.split('-').map(Number);
    return `${d} ${THAI_MONTHS[m - 1]} ${y + 543}`;
  }

  // e.g. "07:53" -> "7.53น", "17:06" -> "17.06น"
  function formatThaiTime(hhmm) {
    if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '-';
    const [h, m] = hhmm.split(':');
    return `${parseInt(h, 10)}.${m}น`;
  }

  function formatMonthLabel(ym) {
    const [y, m] = ym.split('-').map(Number);
    return `${THAI_MONTHS[m - 1]} ${y + 543}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function generateId() {
    return `bp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  /**
   * ACC/AHA Blood Pressure Classification (matches reference screenshot:
   * e.g., 120/81 => สูง (ระยะ 1))
   */
  function classifyBP(sys, dia) {
    if (sys < 90 || dia < 60) {
      return { label: 'ความดันต่ำ', cls: 'status-low' };
    }
    if (sys > 180 || dia > 120) {
      return { label: 'สูงวิกฤต', cls: 'status-stage2' };
    }
    if (sys >= 140 || dia >= 90) {
      return { label: 'สูง (ระยะ 2)', cls: 'status-stage2' };
    }
    if (sys >= 130 || dia >= 80) {
      return { label: 'สูง (ระยะ 1)', cls: 'status-stage1' };
    }
    if (sys >= 120 && dia < 80) {
      return { label: 'ค่อนข้างสูง', cls: 'status-elevated' };
    }
    return { label: 'ปกติ', cls: 'status-normal' };
  }

  function sysValueClass(sys) {
    if (sys < 90) return 'val-low';
    if (sys >= 140) return 'val-high-2';
    if (sys >= 130) return 'val-high-1';
    return '';
  }

  function diaValueClass(dia) {
    if (dia < 60) return 'val-low';
    if (dia >= 90) return 'val-high-2';
    if (dia >= 80) return 'val-high-1';
    return '';
  }

  function sortKey(rec) {
    return `${rec.date}T${rec.time}`;
  }

  function sortRecords(list, desc = true) {
    return [...list].sort((a, b) => {
      const ka = sortKey(a);
      const kb = sortKey(b);
      if (ka === kb) {
        return desc ? (b.createdAt || 0) - (a.createdAt || 0) : (a.createdAt || 0) - (b.createdAt || 0);
      }
      return desc ? kb.localeCompare(ka) : ka.localeCompare(kb);
    });
  }

  function calcAverages(list) {
    if (!list.length) return null;
    const sum = list.reduce(
      (acc, r) => {
        acc.sys += r.sys;
        acc.dia += r.dia;
        acc.pulse += r.pulse;
        return acc;
      },
      { sys: 0, dia: 0, pulse: 0 }
    );
    return {
      sys: Math.round(sum.sys / list.length),
      dia: Math.round(sum.dia / list.length),
      pulse: Math.round(sum.pulse / list.length)
    };
  }

  /* ------------------------------------------------------------------------
     Storage
     ------------------------------------------------------------------------ */

  function loadData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          records = parsed.map(sanitizeRecord).filter(Boolean);
        }
      }
    } catch (err) {
      console.error('Failed to load records:', err);
      records = [];
    }

    try {
      const rawMeta = localStorage.getItem(META_KEY);
      if (rawMeta) {
        meta = { ...meta, ...JSON.parse(rawMeta) };
      }
    } catch (err) {
      console.error('Failed to load meta:', err);
    }
  }

  function saveRecords() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    } catch (err) {
      console.error('Failed to save records:', err);
      showToast('ไม่สามารถบันทึกข้อมูลลงเครื่องได้ (พื้นที่จัดเก็บอาจเต็ม)', true);
    }
  }

  function saveMeta() {
    try {
      localStorage.setItem(META_KEY, JSON.stringify(meta));
    } catch (err) {
      console.error('Failed to save meta:', err);
    }
  }

  function sanitizeRecord(item) {
    if (!item || typeof item !== 'object') return null;
    const date = typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : null;
    const time = typeof item.time === 'string' && /^\d{2}:\d{2}$/.test(item.time) ? item.time : null;
    const sys = parseInt(item.sys, 10);
    const dia = parseInt(item.dia, 10);
    const pulse = parseInt(item.pulse, 10);

    if (!date || !time || !Number.isFinite(sys) || !Number.isFinite(dia) || !Number.isFinite(pulse)) {
      return null;
    }
    if (sys < 40 || sys > 300 || dia < 20 || dia > 200 || pulse < 20 || pulse > 260) {
      return null;
    }

    return {
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : generateId(),
      date,
      time,
      sys,
      dia,
      pulse,
      note: typeof item.note === 'string' ? item.note.trim().slice(0, 120) : '',
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : Date.now()
    };
  }

  /* ------------------------------------------------------------------------
     UI Helpers: Clock, Toast, Modal
     ------------------------------------------------------------------------ */

  function updateClock() {
    const now = new Date();
    const dateStr = formatThaiDateShort(getNowDateStr(now));
    const timeStr = formatThaiTime(getNowTimeStr(now));
    el.liveClock.textContent = `ขณะนี้: ${dateStr} ${timeStr}`;
  }

  function updateFormPreview() {
    const d = el.inputDate.value;
    const t = el.inputTime.value;
    if (d && t) {
      el.formThaiPreview.textContent = `พ.ศ. ${formatThaiDateShort(d)} • ${formatThaiTime(t)}`;
    } else {
      el.formThaiPreview.textContent = '';
    }
  }

  function setFormToNow() {
    const now = new Date();
    el.inputDate.value = getNowDateStr(now);
    el.inputTime.value = getNowTimeStr(now);
    updateFormPreview();
  }

  function showToast(message, isError = false) {
    el.toast.textContent = message;
    el.toast.classList.toggle('toast-error', isError);
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.remove('show');
    }, 2800);
  }

  function openModal({ title, message, buttons }) {
    el.modalTitle.textContent = title;
    el.modalMessage.textContent = message;
    el.modalActions.innerHTML = '';

    buttons.forEach((btnCfg) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn btn-sm ${btnCfg.className || 'btn-outline'}`;
      btn.textContent = btnCfg.label;
      btn.addEventListener('click', () => {
        closeModal();
        if (btnCfg.onClick) btnCfg.onClick();
      });
      el.modalActions.appendChild(btn);
    });

    el.modalOverlay.classList.remove('hidden');
  }

  function closeModal() {
    el.modalOverlay.classList.add('hidden');
  }

  /* ------------------------------------------------------------------------
     Rendering
     ------------------------------------------------------------------------ */

  function populateMonthFilter() {
    const prevVal = el.monthFilter.value || 'all';
    const months = Array.from(new Set(records.map((r) => r.date.slice(0, 7)))).sort((a, b) =>
      b.localeCompare(a)
    );

    el.monthFilter.innerHTML = '<option value="all">ทุกเดือน</option>';
    months.forEach((ym) => {
      const opt = document.createElement('option');
      opt.value = ym;
      opt.textContent = formatMonthLabel(ym);
      el.monthFilter.appendChild(opt);
    });

    if (months.includes(prevVal)) {
      el.monthFilter.value = prevVal;
    } else {
      el.monthFilter.value = 'all';
    }
  }

  function getScreenFilteredRecords() {
    const monthVal = el.monthFilter.value;
    if (!monthVal || monthVal === 'all') {
      return records;
    }
    return records.filter((r) => r.date.startsWith(monthVal));
  }

  function renderSummary(filtered) {
    const newestFirst = sortRecords(filtered, true);
    const total = newestFirst.length;

    el.avgAllLabel.textContent = `ค่าเฉลี่ยของช่วงที่เลือก (${total} รายการ)`;

    if (!total) {
      el.avgAllBp.textContent = '--/--';
      el.avgAllPulse.textContent = '--';
      el.avg7Label.textContent = 'ค่าเฉลี่ย 7 ครั้งล่าสุด (ในช่วงที่เลือก)';
      el.avg7Bp.textContent = '--/--';
      el.avg7Pulse.textContent = '--';
      el.latestLabel.textContent = 'ค่าล่าสุด (ยังไม่มีข้อมูล)';
      el.latestBp.textContent = '--/--';
      el.latestStatus.innerHTML = '<span class="status-pill status-neutral">ยังไม่มีบันทึก</span>';
      return;
    }

    const avgAll = calcAverages(newestFirst);
    el.avgAllBp.textContent = `${avgAll.sys}/${avgAll.dia}`;
    el.avgAllPulse.textContent = String(avgAll.pulse);

    const last7 = newestFirst.slice(0, 7);
    const avg7 = calcAverages(last7);
    el.avg7Label.textContent =
      last7.length < 7
        ? `ค่าเฉลี่ย ${last7.length} ครั้งล่าสุด (ในช่วงที่เลือก)`
        : 'ค่าเฉลี่ย 7 ครั้งล่าสุด (ในช่วงที่เลือก)';
    el.avg7Bp.textContent = `${avg7.sys}/${avg7.dia}`;
    el.avg7Pulse.textContent = String(avg7.pulse);

    const latest = newestFirst[0];
    const latestCat = classifyBP(latest.sys, latest.dia);
    el.latestLabel.textContent = `ค่าล่าสุด (${formatThaiDateShort(latest.date)} ${formatThaiTime(latest.time)})`;
    el.latestBp.textContent = `${latest.sys}/${latest.dia}`;
    el.latestStatus.innerHTML = `<span class="status-pill ${latestCat.cls}">${latestCat.label}</span>`;
  }

  function renderBackupStatus() {
    if (meta.lastBackupAt) {
      const d = new Date(meta.lastBackupAt);
      if (!Number.isNaN(d.getTime())) {
        el.backupStatusText.textContent = `ข้อมูลในเครื่อง (${records.length} รายการ) • สำรองล่าสุด ${formatThaiDateShort(getNowDateStr(d))} ${formatThaiTime(getNowTimeStr(d))}`;
        return;
      }
    }
    el.backupStatusText.textContent = `ข้อมูลเก็บในเครื่องนี้ (${records.length} รายการ) • แนะนำสำรองไฟล์เป็นระยะ`;
  }

  function editIconSvg() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
  }

  function trashIconSvg() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;
  }

  function renderList(filtered) {
    const ordered = sortRecords(filtered, sortDesc);
    el.recordCountBadge.textContent = `${ordered.length} รายการ`;
    el.sortToggleBtn.textContent = sortDesc ? 'เรียง: ใหม่ → เก่า' : 'เรียง: เก่า → ใหม่';

    if (!ordered.length) {
      el.recordsTableBody.innerHTML = '';
      el.mobileRecordsList.innerHTML = '';
      el.desktopTableWrap.classList.add('hidden');
      el.mobileRecordsList.classList.add('hidden');
      el.emptyState.classList.remove('hidden');
      return;
    }

    el.emptyState.classList.add('hidden');
    el.desktopTableWrap.classList.remove('hidden');
    el.mobileRecordsList.classList.remove('hidden');

    // Desktop table rows
    el.recordsTableBody.innerHTML = ordered
      .map((r) => {
        const cat = classifyBP(r.sys, r.dia);
        const sCls = sysValueClass(r.sys);
        const dCls = diaValueClass(r.dia);
        return `
          <tr>
            <td>${formatThaiDateShort(r.date)}</td>
            <td>${formatThaiTime(r.time)}</td>
            <td class="val-num ${sCls}">${r.sys}</td>
            <td class="val-num ${dCls}">${r.dia}</td>
            <td class="val-num">${r.pulse}</td>
            <td><span class="status-pill ${cat.cls}">${cat.label}</span></td>
            <td class="note-cell">${escapeHtml(r.note)}</td>
            <td class="col-actions">
              <button type="button" class="icon-btn" data-action="edit" data-id="${escapeHtml(r.id)}" title="แก้ไข" aria-label="แก้ไขรายการ">
                ${editIconSvg()}
              </button>
              <button type="button" class="icon-btn icon-btn--delete" data-action="delete" data-id="${escapeHtml(r.id)}" title="ลบ" aria-label="ลบรายการ">
                ${trashIconSvg()}
              </button>
            </td>
          </tr>
        `;
      })
      .join('');

    // Mobile cards
    el.mobileRecordsList.innerHTML = ordered
      .map((r) => {
        const cat = classifyBP(r.sys, r.dia);
        const sCls = sysValueClass(r.sys);
        const dCls = diaValueClass(r.dia);
        const noteBlock = r.note
          ? `<div class="record-card-note">หมายเหตุ: ${escapeHtml(r.note)}</div>`
          : '';
        return `
          <article class="record-card">
            <div class="record-card-top">
              <span class="record-card-date">${formatThaiDateShort(r.date)} • ${formatThaiTime(r.time)}</span>
              <span class="status-pill ${cat.cls}">${cat.label}</span>
            </div>
            <div class="record-card-body">
              <div class="record-card-values">
                <span class="record-card-bp">
                  <span class="${sCls}">${r.sys}</span>/<span class="${dCls}">${r.dia}</span><small>mmHg</small>
                </span>
                <span class="record-card-pulse">♥ ${r.pulse} ครั้ง/นาที</span>
              </div>
              <div class="record-card-actions">
                <button type="button" class="icon-btn" data-action="edit" data-id="${escapeHtml(r.id)}" title="แก้ไข" aria-label="แก้ไขรายการ">
                  ${editIconSvg()}
                </button>
                <button type="button" class="icon-btn icon-btn--delete" data-action="delete" data-id="${escapeHtml(r.id)}" title="ลบ" aria-label="ลบรายการ">
                  ${trashIconSvg()}
                </button>
              </div>
            </div>
            ${noteBlock}
          </article>
        `;
      })
      .join('');
  }

  function renderAll() {
    populateMonthFilter();
    const filtered = getScreenFilteredRecords();
    renderSummary(filtered);
    renderList(filtered);
    renderBackupStatus();
  }

  /* ------------------------------------------------------------------------
     CRUD Operations
     ------------------------------------------------------------------------ */

  function clearValidationErrors() {
    [el.inputDate, el.inputTime, el.inputSys, el.inputDia, el.inputPulse].forEach((input) =>
      input.classList.remove('input-error')
    );
  }

  function enterEditMode(id) {
    const rec = records.find((r) => r.id === id);
    if (!rec) return;

    clearValidationErrors();
    el.editId.value = rec.id;
    el.inputDate.value = rec.date;
    el.inputTime.value = rec.time;
    el.inputSys.value = rec.sys;
    el.inputDia.value = rec.dia;
    el.inputPulse.value = rec.pulse;
    el.inputNote.value = rec.note;
    updateFormPreview();

    el.formTitle.textContent = 'แก้ไขข้อมูลบันทึก';
    el.submitBtn.textContent = 'บันทึกการแก้ไข';
    el.cancelEditBtn.classList.remove('hidden');
    el.formPanel.classList.add('is-editing');
    el.formPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function exitEditMode() {
    clearValidationErrors();
    el.editId.value = '';
    el.formTitle.textContent = 'เพิ่มข้อมูลใหม่';
    el.submitBtn.textContent = '+ เพิ่มข้อมูล';
    el.cancelEditBtn.classList.add('hidden');
    el.formPanel.classList.remove('is-editing');
    el.inputSys.value = '';
    el.inputDia.value = '';
    el.inputPulse.value = '';
    el.inputNote.value = '';
    setFormToNow();
  }

  function handleFormSubmit(e) {
    e.preventDefault();
    clearValidationErrors();

    const date = el.inputDate.value;
    const time = el.inputTime.value;
    const sys = parseInt(el.inputSys.value, 10);
    const dia = parseInt(el.inputDia.value, 10);
    const pulse = parseInt(el.inputPulse.value, 10);
    const note = el.inputNote.value.trim();

    let hasError = false;
    if (!date) {
      el.inputDate.classList.add('input-error');
      hasError = true;
    }
    if (!time) {
      el.inputTime.classList.add('input-error');
      hasError = true;
    }
    if (!Number.isFinite(sys) || sys < 50 || sys > 260) {
      el.inputSys.classList.add('input-error');
      hasError = true;
    }
    if (!Number.isFinite(dia) || dia < 30 || dia > 160) {
      el.inputDia.classList.add('input-error');
      hasError = true;
    }
    if (!Number.isFinite(pulse) || pulse < 30 || pulse > 220) {
      el.inputPulse.classList.add('input-error');
      hasError = true;
    }

    if (hasError) {
      showToast('กรุณากรอกข้อมูลตัวเลขความดันและชีพจรให้ถูกต้อง', true);
      return;
    }

    if (dia >= sys) {
      el.inputSys.classList.add('input-error');
      el.inputDia.classList.add('input-error');
      showToast('ค่าตัวบน (Systolic) ควรมากกว่าค่าตัวล่าง (Diastolic)', true);
      return;
    }

    const editingId = el.editId.value;
    if (editingId) {
      const idx = records.findIndex((r) => r.id === editingId);
      if (idx !== -1) {
        records[idx] = {
          ...records[idx],
          date,
          time,
          sys,
          dia,
          pulse,
          note
        };
        saveRecords();
        exitEditMode();
        renderAll();
        showToast('แก้ไขข้อมูลเรียบร้อยแล้ว');
      }
    } else {
      records.push({
        id: generateId(),
        date,
        time,
        sys,
        dia,
        pulse,
        note,
        createdAt: Date.now()
      });
      saveRecords();
      el.inputSys.value = '';
      el.inputDia.value = '';
      el.inputPulse.value = '';
      el.inputNote.value = '';
      setFormToNow();
      renderAll();
      showToast('เพิ่มข้อมูลความดันเรียบร้อยแล้ว');
    }
  }

  function confirmDeleteRecord(id) {
    const rec = records.find((r) => r.id === id);
    if (!rec) return;

    openModal({
      title: 'ลบรายการนี้?',
      message: `วันที่ ${formatThaiDateShort(rec.date)} เวลา ${formatThaiTime(rec.time)}\nความดัน ${rec.sys}/${rec.dia} mmHg • ชีพจร ${rec.pulse} ครั้ง/นาที`,
      buttons: [
        { label: 'ยกเลิก', className: 'btn-outline' },
        {
          label: 'ลบรายการ',
          className: 'btn-danger',
          onClick: () => {
            records = records.filter((r) => r.id !== id);
            if (el.editId.value === id) exitEditMode();
            saveRecords();
            renderAll();
            showToast('ลบรายการเรียบร้อยแล้ว');
          }
        }
      ]
    });
  }

  function confirmClearAll() {
    if (!records.length) {
      showToast('ไม่มีข้อมูลให้ล้าง');
      return;
    }

    openModal({
      title: 'ล้างข้อมูลทั้งหมด?',
      message: `คุณกำลังจะลบประวัติความดันทั้งหมด ${records.length} รายการออกจากเครื่องนี้\n\nแนะนำให้กด "สำรองไฟล์ (JSON)" เก็บไว้ก่อนหากยังต้องการใช้งานภายหลัง`,
      buttons: [
        { label: 'ยกเลิก', className: 'btn-outline' },
        {
          label: 'สำรองไฟล์ก่อน',
          className: 'btn-soft',
          onClick: () => exportJson()
        },
        {
          label: 'ยืนยันล้างทั้งหมด',
          className: 'btn-danger',
          onClick: () => {
            records = [];
            exitEditMode();
            saveRecords();
            renderAll();
            showToast('ล้างข้อมูลทั้งหมดเรียบร้อยแล้ว');
          }
        }
      ]
    });
  }

  /* ------------------------------------------------------------------------
     Trend Chart Modal (Pure Offline Interactive SVG)
     ------------------------------------------------------------------------ */

  function getChartSeriesData() {
    const filtered = getScreenFilteredRecords();
    const chronological = sortRecords(filtered, false);
    if (chartRange === 'all') return chronological;
    const limit = parseInt(chartRange, 10);
    return Number.isFinite(limit) && limit > 0 ? chronological.slice(-limit) : chronological;
  }

  function updateChartPointInfo(data, idx) {
    if (!data.length || idx < 0 || idx >= data.length) {
      el.chartPointInfo.textContent = 'แตะที่จุดบนกราฟเพื่อดูรายละเอียดแต่ละครั้ง';
      return;
    }
    const r = data[idx];
    const cat = classifyBP(r.sys, r.dia);
    const noteHtml = r.note ? `<span class="chart-point-note">หมายเหตุ: ${escapeHtml(r.note)}</span>` : '';
    el.chartPointInfo.innerHTML = `
      <div class="chart-point-main">
        <span>${formatThaiDateShort(r.date)} ${formatThaiTime(r.time)}</span>
        <span class="chart-point-bp">${r.sys}/${r.dia} mmHg</span>
        <span>♥ ${r.pulse}</span>
        <span class="status-pill ${cat.cls}">${cat.label}</span>
      </div>
      ${noteHtml}
    `;
  }

  function renderTrendChart() {
    const data = getChartSeriesData();
    const monthVal = el.monthFilter.value;
    const scopeLabel = monthVal && monthVal !== 'all' ? formatMonthLabel(monthVal) : 'ทุกเดือน';

    el.legendPulseItem.classList.toggle('hidden', !chartShowPulse);

    if (!data.length) {
      el.chartModalSubtitle.textContent = `ช่วงข้อมูล: ${scopeLabel}`;
      el.chartPointInfo.textContent = 'ยังไม่มีข้อมูลสำหรับแสดงกราฟ';
      el.chartCanvasWrap.innerHTML =
        '<div class="chart-empty-msg">ยังไม่มีข้อมูลการบันทึกความดันในช่วงนี้ กรุณาเพิ่มข้อมูลก่อนครับ</div>';
      el.chartStatsStrip.innerHTML = '';
      return;
    }

    el.chartModalSubtitle.textContent = `ช่วงข้อมูล: ${scopeLabel} • แสดง ${data.length} รายการ (เก่า → ใหม่)`;

    if (chartSelectedIdx < 0 || chartSelectedIdx >= data.length) {
      chartSelectedIdx = data.length - 1;
    }

    // Dynamic chart width so dense datasets stay readable on mobile (horizontal scroll if > 16 points)
    const width = Math.max(660, data.length * 42 + 80);
    const height = 270;
    const pad = { top: 20, right: 24, bottom: 44, left: 42 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    // Y scale bounds
    const allVals = [];
    data.forEach((r) => {
      allVals.push(r.sys, r.dia);
      if (chartShowPulse) allVals.push(r.pulse);
    });
    const rawMin = Math.min(...allVals, 70);
    const rawMax = Math.max(...allVals, 130);
    const minY = Math.max(40, Math.floor((rawMin - 10) / 20) * 20);
    const maxY = Math.max(minY + 60, Math.ceil((rawMax + 10) / 20) * 20);

    const xFor = (i) =>
      data.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (data.length - 1)) * plotW;
    const yFor = (val) => pad.top + ((maxY - val) / (maxY - minY)) * plotH;

    // Gridlines every 20 mmHg
    let gridSvg = '';
    for (let v = minY; v <= maxY; v += 20) {
      const y = yFor(v).toFixed(1);
      gridSvg += `<line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="#e7eee0" stroke-width="1" />`;
      gridSvg += `<text x="${pad.left - 8}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#626e5c">${v}</text>`;
    }

    // Reference threshold lines (140, 120, 80)
    const refs = [
      { v: 140, color: '#d87a7a', label: '140' },
      { v: 120, color: '#c9a24b', label: '120' },
      { v: 80, color: '#82b366', label: '80' }
    ];
    let refSvg = '';
    refs.forEach((ref) => {
      if (ref.v >= minY && ref.v <= maxY) {
        const y = yFor(ref.v).toFixed(1);
        refSvg += `<line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="${ref.color}" stroke-width="1.3" stroke-dasharray="5 4" opacity="0.85" />`;
      }
    });

    // Shaded area between Sys & Dia
    let bandSvg = '';
    if (data.length > 1) {
      const topPts = data.map((r, i) => `${xFor(i).toFixed(1)},${yFor(r.sys).toFixed(1)}`);
      const botPts = [...data]
        .reverse()
        .map((r, ri) => {
          const i = data.length - 1 - ri;
          return `${xFor(i).toFixed(1)},${yFor(r.dia).toFixed(1)}`;
        });
      bandSvg = `<polygon points="${topPts.concat(botPts).join(' ')}" fill="rgba(125, 194, 55, 0.13)" />`;
    }

    // Lines
    const sysPath = data
      .map((r, i) => `${i === 0 ? 'M' : 'L'}${xFor(i).toFixed(1)},${yFor(r.sys).toFixed(1)}`)
      .join(' ');
    const diaPath = data
      .map((r, i) => `${i === 0 ? 'M' : 'L'}${xFor(i).toFixed(1)},${yFor(r.dia).toFixed(1)}`)
      .join(' ');
    const pulsePath = chartShowPulse
      ? data
          .map((r, i) => `${i === 0 ? 'M' : 'L'}${xFor(i).toFixed(1)},${yFor(r.pulse).toFixed(1)}`)
          .join(' ')
      : '';

    const linesSvg =
      data.length > 1
        ? `
          <path d="${sysPath}" fill="none" stroke="#c45d12" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" />
          <path d="${diaPath}" fill="none" stroke="#4b7f2c" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" />
          ${
            chartShowPulse
              ? `<path d="${pulsePath}" fill="none" stroke="#2f7bb6" stroke-width="2" stroke-dasharray="5 4" stroke-linejoin="round" stroke-linecap="round" />`
              : ''
          }
        `
        : '';

    // Active vertical cursor line
    const selX = xFor(chartSelectedIdx).toFixed(1);
    const activeGuideSvg = `<line x1="${selX}" y1="${pad.top}" x2="${selX}" y2="${height - pad.bottom}" stroke="#6b421a" stroke-width="1.4" stroke-dasharray="3 3" opacity="0.55" />`;

    // X-axis labels (thin labels if many points to avoid overlap)
    const maxLabels = Math.max(4, Math.floor(plotW / 72));
    const labelStep = Math.max(1, Math.ceil(data.length / maxLabels));
    let xLabelsSvg = '';
    data.forEach((r, i) => {
      if (i % labelStep === 0 || i === data.length - 1) {
        const x = xFor(i).toFixed(1);
        xLabelsSvg += `<text x="${x}" y="${height - pad.bottom + 18}" text-anchor="middle" font-size="10.5" fill="#626e5c">${formatThaiDateShort(r.date)}</text>`;
        xLabelsSvg += `<text x="${x}" y="${height - pad.bottom + 32}" text-anchor="middle" font-size="9.5" fill="#8b9685">${formatThaiTime(r.time)}</text>`;
      }
    });

    // Data point dots + generous column hit targets for thumb taps
    const colW = data.length === 1 ? plotW : plotW / (data.length - 1);
    let pointsSvg = '';
    let hitsSvg = '';
    data.forEach((r, i) => {
      const cx = xFor(i).toFixed(1);
      const sy = yFor(r.sys).toFixed(1);
      const dy = yFor(r.dia).toFixed(1);
      const py = yFor(r.pulse).toFixed(1);
      const isSel = i === chartSelectedIdx;
      const rMain = isSel ? 6 : 4;
      const rPulse = isSel ? 5 : 3.2;

      pointsSvg += `<circle cx="${cx}" cy="${sy}" r="${rMain}" fill="${isSel ? '#c45d12' : '#ffffff'}" stroke="#c45d12" stroke-width="2.4" />`;
      pointsSvg += `<circle cx="${cx}" cy="${dy}" r="${rMain}" fill="${isSel ? '#4b7f2c' : '#ffffff'}" stroke="#4b7f2c" stroke-width="2.4" />`;
      if (chartShowPulse) {
        pointsSvg += `<circle cx="${cx}" cy="${py}" r="${rPulse}" fill="${isSel ? '#2f7bb6' : '#ffffff'}" stroke="#2f7bb6" stroke-width="2" />`;
      }

      const hx = Math.max(pad.left, xFor(i) - colW / 2).toFixed(1);
      const hw = Math.min(width - pad.right - Number(hx), colW).toFixed(1);
      hitsSvg += `<rect class="chart-hit-target" data-idx="${i}" x="${hx}" y="${pad.top}" width="${Math.max(18, Number(hw)).toFixed(1)}" height="${plotH}" fill="transparent" />`;
    });

    const singleNote =
      data.length === 1
        ? `<text x="${(width / 2).toFixed(1)}" y="${(pad.top + 16).toFixed(1)}" text-anchor="middle" font-size="11.5" fill="#626e5c">เพิ่มข้อมูลอย่างน้อย 2 ครั้งเพื่อดูเส้นแนวโน้ม</text>`
        : '';

    el.chartCanvasWrap.innerHTML = `
      <svg class="bp-svg-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="กราฟเส้นแสดงแนวโน้มความดันโลหิต">
        ${gridSvg}
        ${refSvg}
        ${bandSvg}
        ${activeGuideSvg}
        ${linesSvg}
        ${xLabelsSvg}
        ${pointsSvg}
        ${singleNote}
        ${hitsSvg}
      </svg>
    `;

    // Bind tap/click on columns to inspect each reading
    el.chartCanvasWrap.querySelectorAll('.chart-hit-target').forEach((target) => {
      target.addEventListener('click', () => {
        const idx = parseInt(target.dataset.idx, 10);
        if (Number.isFinite(idx) && idx !== chartSelectedIdx) {
          chartSelectedIdx = idx;
          renderTrendChart();
        }
      });
    });

    updateChartPointInfo(data, chartSelectedIdx);

    // Summary stats for visible chart range
    const avg = calcAverages(data);
    const minSys = Math.min(...data.map((r) => r.sys));
    const maxSys = Math.max(...data.map((r) => r.sys));
    const minDia = Math.min(...data.map((r) => r.dia));
    const maxDia = Math.max(...data.map((r) => r.dia));

    el.chartStatsStrip.innerHTML = `
      <div class="chart-stat-box">
        <div class="chart-stat-label">ค่าเฉลี่ยช่วงกราฟ</div>
        <div class="chart-stat-val">${avg.sys}/${avg.dia} mmHg</div>
      </div>
      <div class="chart-stat-box">
        <div class="chart-stat-label">ตัวบน (ต่ำสุด – สูงสุด)</div>
        <div class="chart-stat-val">${minSys} – ${maxSys} mmHg</div>
      </div>
      <div class="chart-stat-box">
        <div class="chart-stat-label">ตัวล่าง (ต่ำสุด – สูงสุด)</div>
        <div class="chart-stat-val">${minDia} – ${maxDia} mmHg</div>
      </div>
    `;
  }

  function openChartModal() {
    const filtered = getScreenFilteredRecords();
    if (!filtered.length) {
      showToast('ยังไม่มีข้อมูลความดันสำหรับแสดงกราฟ', true);
      return;
    }
    chartSelectedIdx = -1;
    el.chartModalOverlay.classList.remove('hidden');
    renderTrendChart();
    // Scroll horizontal container to the latest (rightmost) readings
    el.chartCanvasWrap.scrollLeft = el.chartCanvasWrap.scrollWidth;
  }

  function closeChartModal() {
    el.chartModalOverlay.classList.add('hidden');
  }

  /* ------------------------------------------------------------------------
     Print Report (PDF via Android / Browser Print Dialog)
     ------------------------------------------------------------------------ */

  function handlePrintReport() {
    const fromDate = el.printFrom.value;
    const toDate = el.printTo.value;

    if (fromDate && toDate && fromDate > toDate) {
      showToast('วันที่เริ่มต้นต้องไม่มากกว่าวันที่สิ้นสุด', true);
      return;
    }

    let reportRecords = [];
    let rangeText = '';

    if (fromDate || toDate) {
      reportRecords = records.filter((r) => {
        if (fromDate && r.date < fromDate) return false;
        if (toDate && r.date > toDate) return false;
        return true;
      });
      if (fromDate && toDate) {
        rangeText = `ช่วงวันที่ ${formatThaiDateFull(fromDate)} ถึง ${formatThaiDateFull(toDate)}`;
      } else if (fromDate) {
        rangeText = `ตั้งแต่วันที่ ${formatThaiDateFull(fromDate)} เป็นต้นไป`;
      } else {
        rangeText = `จนถึงวันที่ ${formatThaiDateFull(toDate)}`;
      }
    } else {
      reportRecords = getScreenFilteredRecords();
      const monthVal = el.monthFilter.value;
      rangeText =
        monthVal && monthVal !== 'all'
          ? `ประจำเดือน ${formatMonthLabel(monthVal)}`
          : 'ข้อมูลทั้งหมดที่มีในระบบ';
    }

    if (!reportRecords.length) {
      showToast('ไม่พบข้อมูลในช่วงวันที่ที่เลือกสำหรับพิมพ์รายงาน', true);
      return;
    }

    // Chronological order (oldest -> newest) for clinical review
    const ordered = sortRecords(reportRecords, false);
    const avg = calcAverages(ordered);
    const maxSys = Math.max(...ordered.map((r) => r.sys));
    const minSys = Math.min(...ordered.map((r) => r.sys));
    const maxDia = Math.max(...ordered.map((r) => r.dia));
    const minDia = Math.min(...ordered.map((r) => r.dia));
    const latest = ordered[ordered.length - 1];
    const latestCat = classifyBP(latest.sys, latest.dia);

    const now = new Date();
    const printedAt = `${formatThaiDateFull(getNowDateStr(now))} เวลา ${formatThaiTime(getNowTimeStr(now))}`;

    const rowsHtml = ordered
      .map((r, i) => {
        const cat = classifyBP(r.sys, r.dia);
        const sCls = sysValueClass(r.sys);
        const dCls = diaValueClass(r.dia);
        return `
          <tr>
            <td>${i + 1}</td>
            <td>${formatThaiDateShort(r.date)}</td>
            <td>${formatThaiTime(r.time)}</td>
            <td class="val-num ${sCls}">${r.sys}</td>
            <td class="val-num ${dCls}">${r.dia}</td>
            <td class="val-num">${r.pulse}</td>
            <td>${cat.label}</td>
            <td>${escapeHtml(r.note)}</td>
          </tr>
        `;
      })
      .join('');

    el.printReport.innerHTML = `
      <div class="pr-header">
        <div class="pr-title-group">
          <h1>รายงานบันทึกความดันโลหิต</h1>
          <p class="pr-meta">${escapeHtml(rangeText)} • ทั้งหมด ${ordered.length} รายการ</p>
          <p class="pr-meta">พิมพ์เมื่อ: ${printedAt}</p>
        </div>
        <img src="./assets/logo.png" alt="Nature Shirt" class="pr-logo" />
      </div>

      <div class="pr-summary">
        <div class="pr-card">
          <div class="pr-card-label">ค่าเฉลี่ยตลอดช่วง (${ordered.length} รายการ)</div>
          <div class="pr-card-value">${avg.sys}/${avg.dia} mmHg</div>
          <div class="pr-card-sub">ชีพจรเฉลี่ย ${avg.pulse} ครั้ง/นาที</div>
        </div>
        <div class="pr-card">
          <div class="pr-card-label">ช่วงค่าต่ำสุด – สูงสุด</div>
          <div class="pr-card-value">บน ${minSys}–${maxSys} / ล่าง ${minDia}–${maxDia}</div>
          <div class="pr-card-sub">หน่วย mmHg</div>
        </div>
        <div class="pr-card">
          <div class="pr-card-label">ค่าล่าสุด (${formatThaiDateShort(latest.date)} ${formatThaiTime(latest.time)})</div>
          <div class="pr-card-value">${latest.sys}/${latest.dia} mmHg</div>
          <div class="pr-card-sub">ชีพจร ${latest.pulse} • ${latestCat.label}</div>
        </div>
      </div>

      <table class="pr-table">
        <thead>
          <tr>
            <th style="width: 34px;">#</th>
            <th style="width: 82px;">วันที่</th>
            <th style="width: 66px;">เวลา</th>
            <th style="width: 62px;">ตัวบน</th>
            <th style="width: 62px;">ตัวล่าง</th>
            <th style="width: 62px;">ชีพจร</th>
            <th style="width: 110px;">เกณฑ์</th>
            <th>หมายเหตุ</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="pr-footer">
        <span>เกณฑ์อ้างอิง: ปกติ &lt;120/&lt;80 • ค่อนข้างสูง 120–129/&lt;80 • ระยะ 1: 130–139 หรือ 80–89 • ระยะ 2: ≥140 หรือ ≥90</span>
        <span>Nature Shirt BP Tracker</span>
      </div>
    `;

    // Slight delay lets mobile browsers paint print container images before opening print preview
    setTimeout(() => {
      window.print();
    }, 60);
  }

  /* ------------------------------------------------------------------------
     Backup (JSON / CSV) & Restore (JSON)
     ------------------------------------------------------------------------ */

  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportJson() {
    if (!records.length) {
      showToast('ยังไม่มีข้อมูลสำหรับสำรองไฟล์', true);
      return;
    }

    const payload = {
      app: 'nature-shirt-bp-tracker',
      version: 1,
      exportedAt: new Date().toISOString(),
      recordCount: records.length,
      records: sortRecords(records, false)
    };

    const filename = `bp-backup-${getNowDateStr()}.json`;
    downloadFile(JSON.stringify(payload, null, 2), filename, 'application/json;charset=utf-8');

    meta.lastBackupAt = new Date().toISOString();
    saveMeta();
    renderBackupStatus();
    showToast(`ดาวน์โหลดไฟล์สำรอง ${filename} แล้ว`);
  }

  function csvEscape(val) {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function exportCsv() {
    if (!records.length) {
      showToast('ยังไม่มีข้อมูลสำหรับส่งออก CSV', true);
      return;
    }

    const ordered = sortRecords(records, false);
    const header = [
      'วันที่ (พ.ศ.)',
      'วันที่ (ค.ศ.)',
      'เวลา',
      'ตัวบน (Systolic)',
      'ตัวล่าง (Diastolic)',
      'ชีพจร (Pulse)',
      'เกณฑ์',
      'หมายเหตุ'
    ];

    const lines = [header.map(csvEscape).join(',')];
    ordered.forEach((r) => {
      const cat = classifyBP(r.sys, r.dia);
      lines.push(
        [
          formatThaiDateShort(r.date),
          r.date,
          formatThaiTime(r.time),
          r.sys,
          r.dia,
          r.pulse,
          cat.label,
          r.note
        ]
          .map(csvEscape)
          .join(',')
      );
    });

    // UTF-8 BOM for proper Thai rendering in Excel
    const csvContent = '\uFEFF' + lines.join('\r\n');
    const filename = `bp-records-${getNowDateStr()}.csv`;
    downloadFile(csvContent, filename, 'text/csv;charset=utf-8');
    showToast(`ส่งออกไฟล์ ${filename} เรียบร้อยแล้ว`);
  }

  function handleImportFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const rawList = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed && parsed.records)
          ? parsed.records
          : null;

        if (!rawList) {
          showToast('รูปแบบไฟล์ไม่ถูกต้อง กรุณาเลือกไฟล์สำรอง .json ของระบบ', true);
          return;
        }

        const validItems = rawList.map(sanitizeRecord).filter(Boolean);
        if (!validItems.length) {
          showToast('ไม่พบข้อมูลความดันที่ใช้งานได้ในไฟล์นี้', true);
          return;
        }

        if (!records.length) {
          records = validItems;
          saveRecords();
          renderAll();
          showToast(`นำเข้าข้อมูล ${validItems.length} รายการเรียบร้อยแล้ว`);
          return;
        }

        openModal({
          title: `พบข้อมูล ${validItems.length} รายการในไฟล์`,
          message: `ในเครื่องมีข้อมูลอยู่แล้ว ${records.length} รายการ\nต้องการนำเข้าแบบใด?`,
          buttons: [
            { label: 'ยกเลิก', className: 'btn-outline' },
            {
              label: 'รวมกับของเดิม (ไม่ซ้ำ)',
              className: 'btn-primary',
              onClick: () => {
                const existingKeys = new Set(
                  records.map((r) => `${r.date}|${r.time}|${r.sys}|${r.dia}|${r.pulse}`)
                );
                let added = 0;
                validItems.forEach((item) => {
                  const key = `${item.date}|${item.time}|${item.sys}|${item.dia}|${item.pulse}`;
                  if (!existingKeys.has(key)) {
                    existingKeys.add(key);
                    records.push({ ...item, id: generateId() });
                    added += 1;
                  }
                });
                saveRecords();
                renderAll();
                showToast(`นำเข้าเพิ่ม ${added} รายการ (ข้ามซ้ำ ${validItems.length - added} รายการ)`);
              }
            },
            {
              label: 'แทนที่ทั้งหมด',
              className: 'btn-danger',
              onClick: () => {
                records = validItems;
                exitEditMode();
                saveRecords();
                renderAll();
                showToast(`แทนที่ด้วยข้อมูล ${validItems.length} รายการแล้ว`);
              }
            }
          ]
        });
      } catch (err) {
        console.error('Import error:', err);
        showToast('อ่านไฟล์ไม่สำเร็จ กรุณาตรวจสอบว่าเป็นไฟล์ .json ที่ถูกต้อง', true);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  /* ------------------------------------------------------------------------
     PWA Registration & Android Install Prompt
     ------------------------------------------------------------------------ */

  function initPWA() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('Service worker registration skipped:', err);
        });
      });
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      el.installBtn.classList.remove('hidden');
    });

    el.installBtn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (choice && choice.outcome === 'accepted') {
        el.installBtn.classList.add('hidden');
        showToast('กำลังติดตั้งแอปลงหน้าจอหลัก...');
      }
    });

    window.addEventListener('appinstalled', () => {
      el.installBtn.classList.add('hidden');
      showToast('ติดตั้งแอปเรียบร้อยแล้ว!');
    });
  }

  /* ------------------------------------------------------------------------
     Event Bindings & Initialization
     ------------------------------------------------------------------------ */

  function bindEvents() {
    el.bpForm.addEventListener('submit', handleFormSubmit);
    el.useNowBtn.addEventListener('click', () => {
      setFormToNow();
      showToast('ตั้งเป็นวันและเวลาปัจจุบันแล้ว');
    });
    el.cancelEditBtn.addEventListener('click', exitEditMode);

    el.inputDate.addEventListener('change', updateFormPreview);
    el.inputTime.addEventListener('change', updateFormPreview);

    // Quick-note chips
    document.querySelectorAll('.chip[data-note]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const text = chip.dataset.note || '';
        const cur = el.inputNote.value.trim();
        if (!cur) {
          el.inputNote.value = text;
        } else if (!cur.includes(text)) {
          el.inputNote.value = `${cur}, ${text}`.slice(0, 120);
        }
        el.inputNote.focus();
      });
    });

    // Filters & sorting
    el.monthFilter.addEventListener('change', renderAll);
    el.sortToggleBtn.addEventListener('click', () => {
      sortDesc = !sortDesc;
      renderAll();
    });

    // Table & Mobile Card edit/delete delegation
    const handleRecordAction = (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const { action, id } = btn.dataset;
      if (action === 'edit') enterEditMode(id);
      if (action === 'delete') confirmDeleteRecord(id);
    };
    el.recordsTableBody.addEventListener('click', handleRecordAction);
    el.mobileRecordsList.addEventListener('click', handleRecordAction);

    // Trend Chart, Print & Backup / Restore
    el.chartBtn.addEventListener('click', openChartModal);
    el.closeChartBtn.addEventListener('click', closeChartModal);
    el.chartModalOverlay.addEventListener('click', (e) => {
      if (e.target === el.chartModalOverlay) closeChartModal();
    });
    document.querySelectorAll('.range-tab[data-range]').forEach((tab) => {
      tab.addEventListener('click', () => {
        chartRange = tab.dataset.range || '14';
        chartSelectedIdx = -1;
        document.querySelectorAll('.range-tab[data-range]').forEach((t) =>
          t.classList.toggle('active', t === tab)
        );
        renderTrendChart();
        el.chartCanvasWrap.scrollLeft = el.chartCanvasWrap.scrollWidth;
      });
    });
    el.togglePulseLine.addEventListener('change', () => {
      chartShowPulse = el.togglePulseLine.checked;
      renderTrendChart();
    });

    el.printBtn.addEventListener('click', handlePrintReport);
    el.exportJsonBtn.addEventListener('click', exportJson);
    el.exportCsvBtn.addEventListener('click', exportCsv);
    el.importJsonBtn.addEventListener('click', () => el.importFileInput.click());
    el.importFileInput.addEventListener('change', handleImportFile);
    el.clearAllBtn.addEventListener('click', confirmClearAll);

    // Close modal when clicking backdrop or pressing Escape
    el.modalOverlay.addEventListener('click', (e) => {
      if (e.target === el.modalOverlay) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!el.modalOverlay.classList.contains('hidden')) closeModal();
        if (!el.chartModalOverlay.classList.contains('hidden')) closeChartModal();
      }
    });
  }

  function init() {
    loadData();
    setFormToNow();
    updateClock();
    setInterval(updateClock, 15000);
    bindEvents();
    renderAll();
    initPWA();
  }

  init();
})();
