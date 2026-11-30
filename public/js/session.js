window.SessionModule = (() => {
  const { state, escapeHtml, showToast, openSheet, closeSheet, updateBalanceUI, switchTab } = window.AgencyApp;

  function openContractSheet(talent, pkg) {
    const b = talent.boundaries || {};
    const boundaryItems = [
      b.nsfw ? 'NSFW diizinkan sesuai batas' : 'No NSFW / konten seksual',
      b.call ? 'Call / VN diizinkan' : 'No Call / Voice Note',
      b.ooc_disclosure ? 'OOC terbuka' : 'No OOC personal disclosure',
      `Mode respons: ${talent.response_mode.toUpperCase()} (${talent.active_hours})`
    ];

    openSheet(`
      <span class="eyebrow">PRIVATE SESSION AGREEMENT</span>
      <h2 class="editorial-headline" style="font-size:22px;">The Agreement.</h2>
      <p class="hero-caption">Tinjau dan setujui seluruh poin kontrak sebelum mengunci slot.</p>

      <div class="session-ticket" style="margin:12px 0;">
        <div class="ticket-header">
          <span class="ticket-code">DRAFT CONTRACT</span>
          <span class="ticket-code">${pkg.price_muse} ◈</span>
        </div>
        <div style="font-size:12px; display:grid; gap:4px;">
          <div><strong>Companion:</strong> ${escapeHtml(talent.stage_name)} (${escapeHtml(talent.collection)})</div>
          <div><strong>Paket:</strong> ${escapeHtml(pkg.name)} (${pkg.duration_minutes} menit)</div>
          <div><strong>Jam Aktif:</strong> ${escapeHtml(talent.active_hours)}</div>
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
        <span>Saya memahami ketentuan pembatalan, refund otomatis 15 menit, dan pelaporan.</span>
      </label>
      <label class="consent-box">
        <input type="checkbox" class="contract-chk" />
        <span>Saya tidak akan menuntut interaksi di luar kesepakatan kontrak ini.</span>
      </label>

      <div class="section-meta" id="consentCounter" style="margin:8px 0 12px;">0/4 Persetujuan Dicentang</div>
      <button class="btn-glass-primary btn-full" id="confirmBookingBtn" type="button" disabled>
        Konfirmasi & Hold ${pkg.price_muse} ◈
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
      submitBtn.textContent = 'Memproses Kontrak...';

      try {
        const clientNotes = document.getElementById('contractNotesInput').value;
        const res = await window.AgencyAPI.post('/api/bookings', {
          talentId: talent.id,
          packageId: pkg.id,
          clientNotes,
          consentAccepted: true
        });

        updateBalanceUI((state.user?.museBalance ?? 0) - pkg.price_muse);
        closeSheet();
        showToast(res.message);
        switchTab('sessions');
      } catch (err) {
        showToast(err.message);
        submitBtn.disabled = false;
        submitBtn.textContent = `Konfirmasi & Hold ${pkg.price_muse} ◈`;
      }
    });
  }

  async function loadBookings() {
    const container = document.getElementById('bookingsList');
    if (!container) return;
    container.innerHTML = '<div class="empty-state">Memuat kontrak & tiket sesi...</div>';

    try {
      const data = await window.AgencyAPI.get('/api/bookings');
      const list = data.bookings || [];

      if (!list.length) {
        container.innerHTML = '<div class="empty-state">Belum ada kontrak sesi. Pilih companion di tab Discover.</div>';
        return;
      }

      container.innerHTML = list.map((b) => renderTicketCard(b)).join('');
      bindTicketActions();
    } catch (err) {
      container.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderTicketCard(b) {
    const isClient = String(b.client_id) === String(state.user?.telegramId);
    const contactHtml = b.unlocked_talent_username
      ? `<a class="btn-glass-ghost" href="https://t.me/${escapeHtml(b.unlocked_talent_username)}" target="_blank" rel="noopener">💬 PM @${escapeHtml(b.unlocked_talent_username)}</a>`
      : '';

    const actions = [];
    if (['requested', 'confirmed'].includes(b.status)) {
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

    const timeInfo = b.ends_at && b.status === 'active'
      ? `Berakhir: ${new Date(b.ends_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB`
      : `Durasi: ${b.duration_minutes} menit`;

    return `
      <article class="session-ticket">
        <div class="ticket-header">
          <span class="ticket-code">${escapeHtml(b.contract_code)}</span>
          <span class="status-badge">${escapeHtml(b.status.toUpperCase())}</span>
        </div>
        <div style="margin-bottom:10px;">
          <h3 style="font-family:var(--font-editorial); font-size:18px;">${escapeHtml(b.stage_name)}</h3>
          <div class="section-meta">${escapeHtml(b.package_name)} · ${b.price} ◈ · ${timeInfo}</div>
          ${b.review_rating ? `<div class="talent-price-tag">Ulasan Anda: ★ ${b.review_rating}/5</div>` : ''}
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
        try {
          await window.AgencyAPI.post(`/api/bookings/${id}/action`, { action });
          showToast(`Status kontrak diperbarui (${action}).`);
          if (action === 'cancel') {
            const me = await window.AgencyAPI.get('/api/public/me');
            updateBalanceUI(me.user.museBalance);
          }
          loadBookings();
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    document.querySelectorAll('.review-open-btn').forEach((btn) => {
      btn.addEventListener('click', () => openReviewSheet(btn.dataset.id, btn.dataset.name));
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

  return {
    openContractSheet,
    loadBookings
  };
})();
