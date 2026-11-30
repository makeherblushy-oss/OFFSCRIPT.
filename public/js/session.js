window.SessionModule = (() => {
  const { state, escapeHtml, showToast, openSheet, closeSheet, updateBalanceUI, switchTab, openReportSheet } = window.AgencyApp;

  let allBookings = [];
  let sessionFilter = 'active';
  let countdownTimer = null;

  function openContractSheet(talent, pkg) {
    const b = talent.boundaries || {};
    const pkgName = pkg.name || pkg.title || 'Session Package';
    const boundaryItems = [
      b.nsfw ? 'NSFW diizinkan sesuai batas' : 'No NSFW / konten seksual',
      b.call ? 'Call / VN diizinkan' : 'No Call / Voice Note',
      b.ooc_disclosure ? 'OOC terbuka' : 'No OOC personal disclosure',
      `Mode respons: ${String(talent.response_mode || 'async').toUpperCase()} (${talent.active_hours || 'Fleksibel'})`
    ];

    openSheet(`
      <span class="eyebrow">PRIVATE SESSION AGREEMENT</span>
      <h2 class="editorial-headline" style="font-size:22px;">The Agreement.</h2>
      <p class="hero-caption">Tinjau dan setujui seluruh poin kontrak sebelum mengunci slot escrow.</p>

      <div class="session-ticket" style="margin:12px 0;">
        <div class="ticket-header">
          <span class="ticket-code">DRAFT TICKET</span>
          <span class="ticket-code">${Number(pkg.price_muse).toLocaleString('id-ID')} ◈</span>
        </div>
        <div style="font-size:12px; display:grid; gap:4px;">
          <div><strong>Companion:</strong> ${escapeHtml(talent.stage_name)} (${escapeHtml(talent.collection)})</div>
          <div><strong>Paket:</strong> ${escapeHtml(pkgName)} (${pkg.duration_minutes} menit)</div>
          <div><strong>Jam Aktif:</strong> ${escapeHtml(talent.active_hours || 'Fleksibel')}</div>
          <div><strong>Batasan:</strong> ${escapeHtml(boundaryItems.join(' · '))}</div>
        </div>
      </div>

      <div class="form-stack" style="margin-bottom:12px;">
        <input class="glass-input" type="text" id="contractNotesInput" maxlength="250"
          placeholder="Catatan / preferensi topik singkat (hindari info pribadi)..." />
      </div>

      <label class="consent-box">
        <input type="checkbox" class="contract-chk" />
        <span>Saya memahami bahwa sesi ini bersifat fiktif dan terbatas pada konteks roleplay.</span>
      </label>
      <label class="consent-box">
        <input type="checkbox" class="contract-chk" />
        <span>Saya menyetujui durasi, layanan, jam aktif, dan batasan (boundaries) talent.</span>
      </label>
      <label class="consent-box">
        <input type="checkbox" class="contract-chk" />
        <span>Saya memahami ketentuan escrow, refund otomatis 15 menit jika belum dikonfirmasi, dan pelaporan.</span>
      </label>
      <label class="consent-box">
        <input type="checkbox" class="contract-chk" />
        <span>Saya tidak akan menuntut interaksi di luar kesepakatan kontrak ini.</span>
      </label>

      <div class="section-meta" id="consentCounter" style="margin:8px 0 12px;">0/4 Persetujuan Dicentang</div>
      <button class="btn-glass-primary btn-full" id="confirmBookingBtn" type="button" disabled>
        Konfirmasi & Escrow ${Number(pkg.price_muse).toLocaleString('id-ID')} ◈
      </button>
    `);

    const checkboxes = Array.from(document.querySelectorAll('.contract-chk'));
    const counterEl = document.getElementById('consentCounter');
    const submitBtn = document.getElementById('confirmBookingBtn');

    checkboxes.forEach((chk) => {
      chk.addEventListener('change', () => {
        const checkedCount = checkboxes.filter((c) => c.checked).length;
        counterEl.textContent = `${checkedCount}/4 Persetujuan Dicentang`;
        submitBtn.disabled = checkedCount < 4;
      });
    });

    submitBtn.addEventListener('click', async () => {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Memproses Escrow...';

      try {
        const clientNotes = document.getElementById('contractNotesInput').value.trim();
        const idempotencyKey = window.AgencyAPI.createIdempotencyKey('booking');
        const res = await window.AgencyAPI.post(
          '/api/bookings',
          {
            talentId: talent.id,
            packageId: pkg.id,
            clientNotes,
            consentAccepted: true
          },
          { idempotencyKey }
        );

        const nextAvail = typeof res.balance === 'number'
          ? res.balance
          : Math.max(0, (state.user?.museBalance ?? 0) - Number(pkg.price_muse));
        const nextReserved = typeof res.reservedBalance === 'number'
          ? res.reservedBalance
          : (state.user?.reservedBalance ?? 0) + Number(pkg.price_muse);

        updateBalanceUI(nextAvail, nextReserved);
        closeSheet();
        showToast(res.message || 'Permintaan sesi berhasil dikirim!');
        switchTab('sessions');
      } catch (err) {
        showToast(err.message);
        submitBtn.disabled = false;
        submitBtn.textContent = `Konfirmasi & Escrow ${Number(pkg.price_muse).toLocaleString('id-ID')} ◈`;
      }
    });
  }

  function startLiveCountdowns() {
    clearInterval(countdownTimer);
    const updateAll = () => {
      document.querySelectorAll('[data-ends-at]').forEach((el) => {
        const endsAt = new Date(el.dataset.endsAt).getTime();
        const diff = Math.max(0, Math.floor((endsAt - Date.now()) / 1000));
        const mins = String(Math.floor(diff / 60)).padStart(2, '0');
        const secs = String(diff % 60).padStart(2, '0');
        el.textContent = diff > 0 ? `Sisa Waktu ${mins}:${secs}` : 'Waktu Sesi Habis';
      });
    };
    updateAll();
    countdownTimer = setInterval(updateAll, 1000);
  }

  function renderFilteredBookings() {
    const container = document.getElementById('bookingsList');
    if (!container) return;

    const activeStatuses = ['requested', 'reschedule_proposed', 'confirmed', 'active', 'paused', 'disputed'];
    const filtered = allBookings.filter((b) => {
      if (sessionFilter === 'active') return activeStatuses.includes(b.status);
      if (sessionFilter === 'history') return !activeStatuses.includes(b.status);
      return true;
    });

    if (!filtered.length) {
      container.innerHTML = `<div class="empty-state">${
        sessionFilter === 'active'
          ? 'Tidak ada sesi aktif atau mendatang. Pilih companion di tab Discover.'
          : 'Belum ada riwayat tiket sesi.'
      }</div>`;
      return;
    }

    container.innerHTML = filtered.map((b) => renderTicketCard(b)).join('');
    bindTicketActions();
    startLiveCountdowns();
  }

  async function loadBookings() {
    const container = document.getElementById('bookingsList');
    if (!container) return;
    container.innerHTML = '<div class="skeleton-row"></div><div class="skeleton-row"></div>';

    try {
      const data = await window.AgencyAPI.get('/api/bookings');
      allBookings = data.bookings || [];
      renderFilteredBookings();
    } catch (err) {
      container.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderTicketCard(b) {
    const isClient = String(b.client_id) === String(state.user?.telegramId);
    const pkgName = b.package_name || b.package_snapshot?.name || 'Session Package';
    const contactHtml = b.unlocked_talent_username
      ? `<a class="btn-glass-ghost" href="https://t.me/${escapeHtml(b.unlocked_talent_username)}" target="_blank" rel="noopener">💬 PM @${escapeHtml(b.unlocked_talent_username)}</a>`
      : '';

    const actions = [];
    if (['requested', 'reschedule_proposed', 'confirmed'].includes(b.status)) {
      actions.push(`<button class="btn-danger-ghost session-act-btn" data-id="${b.id}" data-act="cancel" type="button">Batalkan</button>`);
    }
    if (b.status === 'confirmed') {
      actions.push(`<button class="btn-glass-primary session-act-btn" data-id="${b.id}" data-act="start" type="button">▶ Mulai Sesi</button>`);
    }
    if (b.status === 'active') {
      actions.push(`<button class="btn-glass-ghost session-act-btn" data-id="${b.id}" data-act="pause" type="button">⏸ Pause</button>`);
      actions.push(`<button class="btn-glass-primary session-act-btn" data-id="${b.id}" data-act="complete" type="button">✓ Selesai</button>`);
      actions.push(`<button class="btn-danger-ghost session-act-btn" data-id="${b.id}" data-act="stop_safety" type="button">STOP</button>`);
    }
    if (b.status === 'paused') {
      actions.push(`<button class="btn-glass-primary session-act-btn" data-id="${b.id}" data-act="resume" type="button">▶ Lanjutkan</button>`);
      actions.push(`<button class="btn-danger-ghost session-act-btn" data-id="${b.id}" data-act="stop_safety" type="button">STOP</button>`);
    }
    if (isClient && ['completed', 'settled'].includes(b.status) && !b.review_rating) {
      actions.push(`<button class="btn-glass-ghost review-open-btn" data-id="${b.id}" data-name="${escapeHtml(b.stage_name)}" type="button">★ Tulis Ulasan</button>`);
    }
    actions.push(`<button class="btn-glass-ghost report-ticket-btn" data-id="${b.id}" type="button">Report</button>`);

    const countdownHtml = b.ends_at && b.status === 'active'
      ? `<div class="ticket-countdown" data-ends-at="${escapeHtml(b.ends_at)}">Memuat timer...</div>`
      : '';

    return `
      <article class="session-ticket">
        <div class="ticket-header">
          <span class="ticket-code">${escapeHtml(b.contract_code)}</span>
          <span class="status-badge">${escapeHtml(b.status.toUpperCase())}</span>
        </div>
        <div style="margin-bottom:10px;">
          <h3 style="font-family:var(--os-font-display); font-size:18px;">${escapeHtml(b.stage_name)}</h3>
          <div class="section-meta">${escapeHtml(pkgName)} · <span class="mono-serial">${b.price} ◈</span> · ${b.duration_minutes} menit</div>
          ${countdownHtml}
          ${b.review_rating ? `<div class="talent-price-tag" style="margin-top:4px;">Ulasan Anda: ★ ${b.review_rating}/5</div>` : ''}
        </div>
        <div class="hero-actions">
          ${contactHtml}
          ${actions.join('')}
        </div>
      </article>
    `;
  }

  function bindTicketActions() {
    document.querySelectorAll('.session-act-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const action = btn.dataset.act;
        if (action === 'stop_safety' && !confirm('Aktifkan sinyal darurat STOP untuk menghentikan sesi dan melaporkan ke moderasi?')) {
          return;
        }
        btn.disabled = true;
        try {
          const idempotencyKey = window.AgencyAPI.createIdempotencyKey(`session_${action}`);
          await window.AgencyAPI.post(`/api/bookings/${id}/action`, { action }, { idempotencyKey });
          showToast(`Status tiket diperbarui (${action}).`);

          const me = await window.AgencyAPI.get('/api/public/me');
          updateBalanceUI(me.user.museBalance, me.user.reservedBalance || 0);
          loadBookings();
        } catch (err) {
          btn.disabled = false;
          showToast(err.message);
        }
      });
    });

    document.querySelectorAll('.review-open-btn').forEach((btn) => {
      btn.addEventListener('click', () => openReviewSheet(btn.dataset.id, btn.dataset.name));
    });

    document.querySelectorAll('.report-ticket-btn').forEach((btn) => {
      btn.addEventListener('click', () => openReportSheet('contract', btn.dataset.id));
    });
  }

  function openReviewSheet(contractId, stageName) {
    openSheet(`
      <span class="eyebrow">VERIFIED SESSION REVIEW</span>
      <h2 class="section-heading" style="margin-bottom:8px;">Ulasan untuk ${escapeHtml(stageName)}</h2>
      <p class="hero-caption">Ulasan bersifat opsional. Berikan penilaian yang jujur dan menghormati batas OOC.</p>
      <div class="form-stack">
        <select class="glass-input" id="reviewRatingSelect">
          <option value="5">★★★★★ (5 — Sangat Memuaskan)</option>
          <option value="4">★★★★☆ (4 — Baik)</option>
          <option value="3">★★★☆☆ (3 — Cukup)</option>
          <option value="2">★★☆☆☆ (2 — Kurang)</option>
          <option value="1">★☆☆☆☆ (1 — Tidak Sesuai)</option>
        </select>
        <textarea class="glass-input" id="reviewCommentInput" rows="3" maxlength="300" placeholder="Ceritakan pengalaman sesi Anda (opsional)..."></textarea>
        <button class="btn-glass-primary btn-full" id="submitReviewBtn" type="button">Kirim Ulasan</button>
      </div>
    `);

    document.getElementById('submitReviewBtn').addEventListener('click', async () => {
      try {
        const rating = document.getElementById('reviewRatingSelect').value;
        const comment = document.getElementById('reviewCommentInput').value;
        const res = await window.AgencyAPI.post(`/api/bookings/${contractId}/review`, { rating, comment });
        closeSheet();
        showToast(res.message);
        loadBookings();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  function bindSessionTabFilters() {
    document.querySelectorAll('#sessionFilterTabs .pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('#sessionFilterTabs .pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        sessionFilter = pill.dataset.sessionFilter || 'active';
        renderFilteredBookings();
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindSessionTabFilters);
  } else {
    bindSessionTabFilters();
  }

  return {
    openContractSheet,
    loadBookings
  };
})();
