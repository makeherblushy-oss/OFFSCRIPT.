window.OwnerPanelModule = (() => {
  const { escapeHtml, showToast, openSheet } = window.AgencyApp;

  let activeSection = 'talents';

  async function uploadAssetFile(file) {
    const formData = new FormData();
    formData.append('file', file);

    const initData = window.Telegram?.WebApp?.initData || '';
    const res = await fetch('/api/owner/upload', {
      method: 'POST',
      headers: {
        'x-telegram-init-data': initData
      },
      body: formData
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.message || 'Gagal mengunggah file ke volume server.');
    }
    return data.url;
  }

  function renderStudioShell(bodyHtml) {
    openSheet(`
      <span class="eyebrow">OWNER CONTROL STUDIO</span>
      <h2 class="section-heading" style="margin-bottom:10px;">Agency Management</h2>

      <div class="collection-pills" id="ownerStudioTabs" style="margin-bottom:14px;">
        <button type="button" class="pill ${activeSection === 'talents' ? 'active' : ''}" data-sec="talents">✦ Cast & Paket</button>
        <button type="button" class="pill ${activeSection === 'gifts' ? 'active' : ''}" data-sec="gifts">◈ Gift .webm</button>
        <button type="button" class="pill ${activeSection === 'promos' ? 'active' : ''}" data-sec="promos">❖ Kode Promo</button>
        <button type="button" class="pill ${activeSection === 'moments' ? 'active' : ''}" data-sec="moments">♪ Moments</button>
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
      const res = await window.AgencyAPI.get('/api/public/talents');
      talents = res.talents || [];
    } catch (err) {
      showToast(err.message);
    }

    const existingListHtml = talents.length === 0
      ? '<div class="empty-state" style="margin-bottom:14px;">Belum ada talent terdaftar. Tambahkan cast pertama di bawah.</div>'
      : talents.map((t) => {
          const st = String(t.status || 'offline').toLowerCase();
          return `
            <div class="package-item">
              <div>
                <strong style="font-size:13px;">${escapeHtml(t.stage_name)}</strong>
                <div class="section-meta">${escapeHtml(t.collection)} · ID: ${escapeHtml(t.telegram_id)}</div>
              </div>
              <div style="display:flex; gap:6px; align-items:center;">
                <select class="glass-input owner-status-select" data-id="${t.id}" style="padding:5px 8px; font-size:11px; width:auto;">
                  <option value="available" ${st === 'available' ? 'selected' : ''}>● Online</option>
                  <option value="busy" ${st === 'busy' ? 'selected' : ''}>◐ Busy</option>
                  <option value="offline" ${st === 'offline' ? 'selected' : ''}>○ Offline</option>
                </select>
                <button type="button" class="btn-danger-ghost btn-del-talent" data-id="${t.id}" style="padding:6px 10px; font-size:11px;">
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
        <input type="text" id="tVibes" class="glass-input" placeholder="Vibe tags pisahkan koma (contoh: Slow-burn, Deadpan Humor, Nocturnal)" />
        <input type="number" id="tStartingPrice" class="glass-input" placeholder="Harga mulai (MUSE, contoh: 50)" value="50" min="1" required />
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
        <input type="text" id="pkgTitle" class="glass-input" placeholder="Nama Paket (contoh: Midnight Drive & Random Talk · 45 Menit)" required />
        <input type="number" id="pkgDuration" class="glass-input" placeholder="Durasi (menit, contoh: 45)" value="45" min="5" required />
        <input type="number" id="pkgPrice" class="glass-input" placeholder="Harga (MUSE, contoh: 50)" value="50" min="1" required />
        <button type="submit" class="btn-glass-ghost btn-full">Tambah Paket Sesi</button>
      </form>
    `);

    document.querySelectorAll('.owner-status-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          await window.AgencyAPI.patch(`/api/owner/talents/${sel.dataset.id}`, {
            status: sel.value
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
        try {
          await window.AgencyAPI.delete(`/api/owner/talents/${btn.dataset.id}`);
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
        let avatarUrl = '';
        const fileInput = document.getElementById('tAvatarFile');
        if (fileInput?.files?.length > 0) {
          avatarUrl = await uploadAssetFile(fileInput.files[0]);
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
          startingPriceMuse: Number(document.getElementById('tStartingPrice').value || 50),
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
          title: document.getElementById('pkgTitle').value.trim(),
          durationMinutes: Number(document.getElementById('pkgDuration').value || 45),
          priceMuse: Number(document.getElementById('pkgPrice').value || 50)
        });
        showToast('Paket sesi berhasil ditambahkan!');
        e.target.reset();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  function renderGiftsSection() {
    renderStudioShell(`
      <h3 class="section-heading" style="font-size:16px; margin-bottom:8px;">+ Upload Animated Gift (.webm)</h3>
      <p class="hero-caption">Gunakan video .webm dengan alpha transparency (VP9) agar animasi melayang bersih di layar.</p>
      <form id="createGiftForm" class="form-stack">
        <input type="text" id="gName" class="glass-input" placeholder="Nama Gift (contoh: Velvet Rose)" required />
        <input type="number" id="gPrice" class="glass-input" placeholder="Harga Gift (MUSE, contoh: 25)" value="25" min="1" required />
        <label class="section-meta">File Animasi (.webm):</label>
        <input type="file" id="gWebmFile" accept="video/webm" class="glass-input" required />
        <button type="submit" class="btn-glass-primary btn-full" id="saveGiftBtn">Upload & Simpan Gift</button>
      </form>
    `);

    document.getElementById('createGiftForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('saveGiftBtn');
      btn.disabled = true;
      btn.textContent = 'Mengunggah .webm...';

      try {
        const file = document.getElementById('gWebmFile').files[0];
        if (!file) throw new Error('Pilih file .webm terlebih dahulu.');
        const webmUrl = await uploadAssetFile(file);

        await window.AgencyAPI.post('/api/owner/gifts', {
          name: document.getElementById('gName').value.trim(),
          priceMuse: Number(document.getElementById('gPrice').value || 25),
          webmUrl
        });

        showToast('Gift animasi .webm berhasil ditambahkan!');
        e.target.reset();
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
      const res = await window.AgencyAPI.get('/api/public/talents');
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
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  function loadStudioSection(sec) {
    if (sec === 'talents') return renderTalentsSection();
    if (sec === 'gifts') return renderGiftsSection();
    if (sec === 'promos') return renderPromosSection();
    if (sec === 'moments') return renderMomentsSection();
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
