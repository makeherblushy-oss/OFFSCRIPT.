window.OwnerPanelModule = (() => {
  const { escapeHtml, showToast, openSheet } = window.AgencyApp;

  let activeSection = 'talents';
  let cachedKpi = null;

  function renderKpiStrip() {
    if (!cachedKpi) return '';
    return `
      <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-bottom:14px;">
        <div class="consent-box" style="display:block; padding:10px; text-align:center;">
          <div class="section-meta" style="font-size:10px;">MEMBERS</div>
          <strong class="mono-serial" style="font-size:15px;">${Number(cachedKpi.total_members || 0)}</strong>
        </div>
        <div class="consent-box" style="display:block; padding:10px; text-align:center;">
          <div class="section-meta" style="font-size:10px;">ACTIVE CAST</div>
          <strong class="mono-serial" style="font-size:15px;">${Number(cachedKpi.active_talents || 0)}</strong>
        </div>
        <div class="consent-box" style="display:block; padding:10px; text-align:center;">
          <div class="section-meta" style="font-size:10px;">SESSIONS</div>
          <strong class="mono-serial" style="font-size:15px;">${Number(cachedKpi.active_sessions || 0)}</strong>
        </div>
      </div>
    `;
  }

  function renderStudioShell(bodyHtml) {
    openSheet(`
      <span class="eyebrow">OWNER CONTROL STUDIO</span>
      <h2 class="section-heading" style="margin-bottom:10px;">Agency Governance</h2>

      ${renderKpiStrip()}

      <div class="collection-pills" id="ownerStudioTabs" style="margin-bottom:14px;">
        <button type="button" class="pill ${activeSection === 'talents' ? 'active' : ''}" data-sec="talents">✦ Cast & Paket</button>
        <button type="button" class="pill ${activeSection === 'gifts' ? 'active' : ''}" data-sec="gifts">◈ Gift .webm</button>
        <button type="button" class="pill ${activeSection === 'promos' ? 'active' : ''}" data-sec="promos">❖ Kode Promo</button>
        <button type="button" class="pill ${activeSection === 'moments' ? 'active' : ''}" data-sec="moments">♪ Moments</button>
        <button type="button" class="pill ${activeSection === 'moderation' ? 'active' : ''}" data-sec="moderation">⚖ Moderasi</button>
        <button type="button" class="pill ${activeSection === 'audit' ? 'active' : ''}" data-sec="audit">≡ Audit Log</button>
      </div>

      <div id="ownerStudioBody">${bodyHtml}</div>
    `);

    document.querySelectorAll('#ownerStudioTabs .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSection = btn.dataset.sec;
        loadStudioSection(activeSection);
      });
    });
  }

  async function renderTalentsSection() {
    renderStudioShell('<div class="skeleton-row"></div><div class="skeleton-row"></div>');

    let talents = [];
    try {
      const [tRes, kpiRes] = await Promise.all([
        window.AgencyAPI.get('/api/owner/talents'),
        window.AgencyAPI.get('/api/owner/overview').catch(() => null)
      ]);
      talents = tRes.talents || [];
      if (kpiRes?.kpi) cachedKpi = kpiRes.kpi;
    } catch (err) {
      showToast(err.message);
    }

    const existingListHtml = talents.length === 0
      ? '<div class="empty-state" style="margin-bottom:14px;">Belum ada talent terdaftar. Tambahkan cast pertama di bawah.</div>'
      : talents.map((t) => {
          const st = String(t.availability || 'rest').toLowerCase();
          return `
            <div class="package-item" style="align-items:flex-start;">
              <div>
                <strong style="font-size:13px;">${escapeHtml(t.stage_name)}</strong>
                ${t.is_approved ? '' : '<span class="status-badge" style="margin-left:6px; color:var(--os-warning);">PENDING</span>'}
                <div class="section-meta">${escapeHtml(t.collection)} · ID: <span class="mono-serial">${escapeHtml(t.telegram_id)}</span></div>
              </div>
              <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; justify-content:flex-end;">
                ${!t.is_approved ? `
                  <button type="button" class="btn-glass-primary btn-approve-talent" data-id="${t.id}" style="min-height:34px; padding:5px 10px; font-size:11px;">
                    Approve
                  </button>
                ` : ''}
                <select class="compact-select owner-status-select" data-id="${t.id}" style="min-height:34px; padding:4px 8px; font-size:11px;">
                  <option value="available" ${st === 'available' ? 'selected' : ''}>● Available</option>
                  <option value="scheduled" ${st === 'scheduled' ? 'selected' : ''}>◐ Scheduled</option>
                  <option value="rest" ${st === 'rest' ? 'selected' : ''}>○ Rest Mode</option>
                  <option value="suspended" ${st === 'suspended' ? 'selected' : ''}>⛔ Suspended</option>
                  <option value="archived" ${st === 'archived' ? 'selected' : ''}>🗄 Archived</option>
                </select>
                <button type="button" class="btn-danger-ghost btn-del-talent" data-id="${t.id}" style="min-height:34px; padding:5px 10px; font-size:11px;">
                  Hapus
                </button>
              </div>
            </div>
          `;
        }).join('');

    renderStudioShell(`
      <div style="margin-bottom:16px;">${existingListHtml}</div>

      <h3 class="section-heading" style="font-size:16px; margin-bottom:8px;">+ Tambah Talent Baru</h3>
      <form id="createTalentForm" class="form-stack" style="margin-bottom:18px;">
        <input type="text" id="tStageName" class="glass-input" placeholder="Stage Name (contoh: Ken Parker)" required />
        <input type="text" id="tTelegramId" class="glass-input" placeholder="Telegram ID Talent (angka, misal: 7923120047)" required />
        <input type="text" id="tUsername" class="glass-input" placeholder="Username Telegram tanpa @ (opsional)" />
        <select id="tCollection" class="glass-input">
          <option value="NEW WAVE">NEW WAVE</option>
          <option value="THE ICONS">THE ICONS</option>
          <option value="WEST END">WEST END</option>
          <option value="IT GIRLS">IT GIRLS</option>
          <option value="OFF SCRIPT">OFF SCRIPT</option>
        </select>
        <input type="text" id="tTagline" class="glass-input" placeholder="Tagline singkat karakter..." required />
        <textarea id="tBio" class="glass-input" rows="2" placeholder="Deskripsi karakter, gaya ketik & boundaries..."></textarea>
        <input type="text" id="tVibes" class="glass-input" placeholder="Vibe tags pisahkan koma (contoh: slow-burn, humor, late-night)" />
        <label class="section-meta">Foto Avatar Talent (JPG/PNG/WEBP):</label>
        <input type="file" id="tAvatarFile" accept="image/*" class="glass-input" />
        <button type="submit" class="btn-glass-primary btn-full" id="saveTalentBtn">Simpan Talent ke Katalog</button>
      </form>

      <h3 class="section-heading" style="font-size:16px; margin-bottom:8px;">+ Tambah Paket Sesi Talent</h3>
      <form id="createPackageForm" class="form-stack">
        <select id="pkgTalentId" class="glass-input" required>
          <option value="">-- Pilih Talent --</option>
          ${talents.map((t) => `<option value="${t.id}">${escapeHtml(t.stage_name)}</option>`).join('')}
        </select>
        <input type="text" id="pkgTitle" class="glass-input" placeholder="Nama Paket (contoh: Midnight Drive · 45 Menit)" required />
        <input type="number" id="pkgDuration" class="glass-input" placeholder="Durasi (menit, contoh: 45)" value="45" min="15" max="240" required />
        <input type="number" id="pkgPrice" class="glass-input" placeholder="Harga (MUSE, contoh: 50)" value="50" min="10" required />
        <button type="submit" class="btn-glass-ghost btn-full">Tambah Paket Sesi</button>
      </form>
    `);

    document.querySelectorAll('.btn-approve-talent').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await window.AgencyAPI.patch(`/api/owner/talents/${btn.dataset.id}`, {
            isApproved: true,
            availability: 'available'
          });
          showToast('Talent disetujui & tampil di katalog!');
          renderTalentsSection();
          window.DiscoverModule?.loadTalents();
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    document.querySelectorAll('.owner-status-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          await window.AgencyAPI.patch(`/api/owner/talents/${sel.dataset.id}`, {
            availability: sel.value
          });
          showToast(`Status talent diubah ke ${sel.value.toUpperCase()}.`);
          window.DiscoverModule?.loadTalents();
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    document.querySelectorAll('.btn-del-talent').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Hapus / arsipkan talent ini dari katalog?')) return;
        try {
          await window.AgencyAPI.del(`/api/owner/talents/${btn.dataset.id}`);
          showToast('Talent dihapus dari katalog.');
          renderTalentsSection();
          window.DiscoverModule?.loadTalents();
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    document.getElementById('createTalentForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById('saveTalentBtn');
      saveBtn.disabled = true;
      saveBtn.textContent = 'Menyimpan...';

      try {
        let avatarUrl = null;
        const fileInput = document.getElementById('tAvatarFile');
        if (fileInput?.files?.length > 0) {
          const uploaded = await window.AgencyAPI.uploadFile(fileInput.files[0]);
          if (uploaded.url) avatarUrl = uploaded.url;
        }

        const vibesRaw = document.getElementById('tVibes').value;
        const vibeTags = vibesRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

        await window.AgencyAPI.post('/api/owner/talents', {
          stageName: document.getElementById('tStageName').value.trim(),
          telegramId: document.getElementById('tTelegramId').value.trim(),
          telegramUsername: document.getElementById('tUsername').value.trim().replace(/^@/, ''),
          collection: document.getElementById('tCollection').value,
          tagline: document.getElementById('tTagline').value.trim(),
          bio: document.getElementById('tBio').value.trim(),
          vibeTags,
          avatarUrl
        });

        showToast('Talent berhasil ditambahkan!');
        renderTalentsSection();
        window.DiscoverModule?.loadTalents();
      } catch (err) {
        showToast(err.message);
        saveBtn.disabled = false;
        saveBtn.textContent = 'Simpan Talent ke Katalog';
      }
    });

    document.getElementById('createPackageForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await window.AgencyAPI.post('/api/owner/packages', {
          talentId: Number(document.getElementById('pkgTalentId').value),
          name: document.getElementById('pkgTitle').value.trim(),
          durationMinutes: Number(document.getElementById('pkgDuration').value || 45),
          priceMuse: Number(document.getElementById('pkgPrice').value || 50),
          isApproved: true
        });
        showToast('Paket sesi berhasil ditambahkan!');
        e.target.reset();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  async function renderGiftsSection() {
    renderStudioShell('<div class="skeleton-row"></div>');
    let gifts = [];
    try {
      const res = await window.AgencyAPI.get('/api/wallet/gifts');
      gifts = res.gifts || [];
    } catch (_) {}

    const giftsHtml = gifts.length === 0
      ? '<div class="empty-state" style="margin-bottom:14px;">Belum ada gift aktif.</div>'
      : gifts.map((g) => `
          <div class="package-item">
            <div>
              <strong style="font-size:13px;">${escapeHtml(g.name)}</strong>
              <div class="section-meta"><span class="mono-serial">${Number(g.price_muse).toLocaleString('id-ID')} ◈</span> · ${escapeHtml(g.category || 'classic')}</div>
            </div>
            <button type="button" class="btn-danger-ghost btn-del-gift" data-id="${g.id}" style="min-height:34px; padding:5px 10px; font-size:11px;">Nonaktifkan</button>
          </div>
        `).join('');

    renderStudioShell(`
      <div style="margin-bottom:14px;">${giftsHtml}</div>
      <h3 class="section-heading" style="font-size:16px; margin-bottom:8px;">+ Upload Animated Gift (.webm)</h3>
      <p class="hero-caption">Gunakan video .webm dengan alpha transparency (VP9) agar animasi melayang bersih di layar.</p>
      <form id="createGiftForm" class="form-stack">
        <input type="text" id="gName" class="glass-input" placeholder="Nama Gift (contoh: Velvet Rose)" required />
        <input type="number" id="gPrice" class="glass-input" placeholder="Harga Gift (MUSE, contoh: 25)" value="25" min="5" required />
        <label class="section-meta">File Animasi (.webm):</label>
        <input type="file" id="gWebmFile" accept="video/webm" class="glass-input" required />
        <button type="submit" class="btn-glass-primary btn-full" id="saveGiftBtn">Upload & Simpan Gift</button>
      </form>
    `);

    document.querySelectorAll('.btn-del-gift').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await window.AgencyAPI.del(`/api/owner/gifts/${btn.dataset.id}`);
          showToast('Gift dinonaktifkan.');
          renderGiftsSection();
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    document.getElementById('createGiftForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('saveGiftBtn');
      btn.disabled = true;
      btn.textContent = 'Mengunggah .webm...';

      try {
        const file = document.getElementById('gWebmFile').files[0];
        if (!file) throw new Error('Pilih file .webm terlebih dahulu.');
        const uploaded = await window.AgencyAPI.uploadFile(file);

        await window.AgencyAPI.post('/api/owner/gifts', {
          name: document.getElementById('gName').value.trim(),
          priceMuse: Number(document.getElementById('gPrice').value || 25),
          webmUrl: uploaded.url
        });

        showToast('Gift animasi .webm berhasil ditambahkan!');
        renderGiftsSection();
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Upload & Simpan Gift';
      }
    });
  }

  function renderPromosSection() {
    renderStudioShell(`
      <h3 class="section-heading" style="font-size:16px; margin-bottom:8px;">+ Buat Kode Promo MUSE</h3>
      <form id="createPromoForm" class="form-stack">
        <input type="text" id="pCode" class="glass-input" placeholder="Kode Promo (contoh: GRANDOPENING)" required />
        <input type="number" id="pAmount" class="glass-input" placeholder="Jumlah Bonus MUSE (contoh: 100)" value="100" min="1" required />
        <input type="number" id="pMaxUses" class="glass-input" placeholder="Batas Klaim Total (contoh: 50)" value="50" min="1" required />
        <button type="submit" class="btn-glass-primary btn-full">Terbitkan Kode Promo</button>
      </form>
    `);

    document.getElementById('createPromoForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await window.AgencyAPI.post('/api/owner/promos', {
          code: document.getElementById('pCode').value.trim().toUpperCase(),
          amountMuse: Number(document.getElementById('pAmount').value || 100),
          maxUses: Number(document.getElementById('pMaxUses').value || 50)
        });
        showToast('Kode promo berhasil diterbitkan!');
        e.target.reset();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  async function renderMomentsSection() {
    let talents = [];
    try {
      const res = await window.AgencyAPI.get('/api/owner/talents');
      talents = res.talents || [];
    } catch (_) {}

    renderStudioShell(`
      <h3 class="section-heading" style="font-size:16px; margin-bottom:8px;">+ Posting Lounge Moment</h3>
      <form id="createMomentForm" class="form-stack">
        <select id="mTalentId" class="glass-input" required>
          <option value="">-- Pilih Talent Pengirim --</option>
          ${talents.map((t) => `<option value="${t.id}">${escapeHtml(t.stage_name)}</option>`).join('')}
        </select>
        <textarea id="mContent" class="glass-input" rows="3" placeholder="Tulis status atau catatan suasana hati talent..." required></textarea>
        <input type="text" id="mTrackTitle" class="glass-input" placeholder="Judul lagu yang disematkan (opsional, misal: Hindia - Cincin)" />
        <button type="submit" class="btn-glass-primary btn-full">Publikasikan ke Lounge</button>
      </form>
    `);

    document.getElementById('createMomentForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await window.AgencyAPI.post('/api/owner/moments', {
          talentId: Number(document.getElementById('mTalentId').value),
          content: document.getElementById('mContent').value.trim(),
          trackTitle: document.getElementById('mTrackTitle').value.trim() || null
        });
        showToast('Moment berhasil dipublikasikan ke Lounge!');
        e.target.reset();
        window.AgencyApp.loadMoments?.();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  async function renderModerationSection() {
    renderStudioShell('<div class="skeleton-row"></div>');
    try {
      const res = await window.AgencyAPI.get('/api/owner/reports');
      const reports = res.reports || [];

      if (reports.length === 0) {
        renderStudioShell('<div class="empty-state">Tidak ada laporan moderasi atau sengketa terbuka saat ini.</div>');
        return;
      }

      const listHtml = reports.map((r) => `
        <div class="package-item" style="flex-direction:column; align-items:stretch;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong style="font-size:12.5px;">#${r.id} · ${escapeHtml(r.target_type.toUpperCase())} (${escapeHtml(r.target_id)})</strong>
            <span class="status-badge">${escapeHtml(r.status.toUpperCase())}</span>
          </div>
          <div class="section-meta">Alasan: ${escapeHtml(r.reason)}</div>
          ${r.details ? `<p style="font-size:12px; color:var(--os-text);">${escapeHtml(r.details)}</p>` : ''}
          ${r.status === 'open' ? `
            <div class="hero-actions" style="margin-top:6px;">
              <button type="button" class="btn-glass-primary owner-report-act" data-id="${r.id}" data-status="resolved" style="min-height:34px; padding:5px 12px; font-size:11px;">Tandai Selesai</button>
              <button type="button" class="btn-glass-ghost owner-report-act" data-id="${r.id}" data-status="dismissed" style="min-height:34px; padding:5px 12px; font-size:11px;">Abaikan</button>
            </div>
          ` : ''}
        </div>
      `).join('');

      renderStudioShell(listHtml);

      document.querySelectorAll('.owner-report-act').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await window.AgencyAPI.patch(`/api/owner/reports/${btn.dataset.id}`, {
              status: btn.dataset.status
            });
            showToast('Status laporan diperbarui.');
            renderModerationSection();
          } catch (err) {
            showToast(err.message);
          }
        });
      });
    } catch (err) {
      renderStudioShell(`<div class="empty-state">${escapeHtml(err.message)}</div>`);
    }
  }

  async function renderAuditSection() {
    renderStudioShell('<div class="skeleton-row"></div>');
    try {
      const res = await window.AgencyAPI.get('/api/owner/audit-logs');
      const logs = res.logs || [];

      if (logs.length === 0) {
        renderStudioShell('<div class="empty-state">Belum ada catatan audit log.</div>');
        return;
      }

      const listHtml = logs.map((l) => `
        <div class="ledger-item" style="padding:12px;">
          <div class="ledger-row">
            <div>
              <strong style="font-size:12.5px;">${escapeHtml(l.action)}</strong>
              <div class="section-meta">${escapeHtml(l.target_type || '-')} #${escapeHtml(l.target_id || '-')} · Actor: <span class="mono-serial">${escapeHtml(l.actor_id)}</span></div>
            </div>
            <span class="section-meta">${new Date(l.created_at).toLocaleDateString('id-ID')}</span>
          </div>
        </div>
      `).join('');

      renderStudioShell(listHtml);
    } catch (err) {
      renderStudioShell(`<div class="empty-state">${escapeHtml(err.message)}</div>`);
    }
  }

  function loadStudioSection(sec) {
    if (sec === 'talents') return renderTalentsSection();
    if (sec === 'gifts') return renderGiftsSection();
    if (sec === 'promos') return renderPromosSection();
    if (sec === 'moments') return renderMomentsSection();
    if (sec === 'moderation') return renderModerationSection();
    if (sec === 'audit') return renderAuditSection();
  }

  function openOwnerStudio() {
    activeSection = 'talents';
    loadStudioSection('talents');
  }

  function bindOwnerEvents() {
    document.getElementById('openOwnerPanelBtn')?.addEventListener('click', openOwnerStudio);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindOwnerEvents);
  } else {
    bindOwnerEvents();
  }

  return { openOwnerStudio };
})();
