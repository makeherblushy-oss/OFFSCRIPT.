window.OwnerPanelModule = (() => {
  const { escapeHtml, showToast, openSheet } = window.AgencyApp;

  async function openOwnerStudio() {
    openSheet(`
      <span class="eyebrow">OWNER GOVERNANCE STUDIO</span>
      <h2 class="section-heading" style="margin-bottom:6px;">Agency Control Panel</h2>
      <p class="hero-caption">Kelola katalog cast resmi, paket layanan, koleksi gift .webm, dan kode promo.</p>

      <div class="collection-pills" id="ownerSubTabs" style="margin-bottom:14px;">
        <button class="pill active" data-sub="add-talent" type="button">+ Talent</button>
        <button class="pill" data-sub="add-package" type="button">+ Paket</button>
        <button class="pill" data-sub="add-gift" type="button">+ Gift .webm</button>
        <button class="pill" data-sub="add-promo" type="button">+ Promo</button>
        <button class="pill" data-sub="manage-cast" type="button">Kelola Cast</button>
      </div>

      <div id="ownerSubContent"></div>
    `);

    document.querySelectorAll('#ownerSubTabs .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#ownerSubTabs .pill').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        renderSubView(btn.dataset.sub);
      });
    });

    renderSubView('add-talent');
  }

  async function renderSubView(view) {
    const box = document.getElementById('ownerSubContent');
    if (!box) return;

    if (view === 'add-talent') {
      box.innerHTML = `
        <div class="form-stack">
          <input class="glass-input" id="ownTgId" type="text" placeholder="Telegram ID Talent (angka, misal: 123456789)" />
          <input class="glass-input" id="ownStageName" type="text" placeholder="Stage Name / Nama Muse" />
          <input class="glass-input" id="ownTagline" type="text" placeholder="Tagline singkat karakter" />
          <select class="glass-input" id="ownCollection">
            <option value="NEW WAVE">NEW WAVE</option>
            <option value="THE ICONS">THE ICONS</option>
            <option value="WEST END">WEST END</option>
            <option value="IT GIRLS">IT GIRLS</option>
            <option value="OFF SCRIPT" selected>OFF SCRIPT</option>
          </select>
          <textarea class="glass-input" id="ownBio" rows="2" placeholder="Bio singkat karakter..."></textarea>
          <input class="glass-input" id="ownVibes" type="text" placeholder="Vibe tags (pisah koma: Calm, Literary, Playful)" />
          <input class="glass-input" id="ownActiveHours" type="text" value="19.00 - 23.00 WIB" placeholder="Jam aktif" />
          <select class="glass-input" id="ownResponseMode">
            <option value="live">Live (1-5 menit)</option>
            <option value="fast">Fast (5-15 menit)</option>
            <option value="casual" selected>Casual (15-60 menit)</option>
            <option value="flexible">Flexible (1-3 jam)</option>
            <option value="scheduled">Scheduled</option>
          </select>
          <label class="section-meta">Upload Foto Muse (.jpg / .png / .webp):</label>
          <input class="glass-input" id="ownPhotoFile" type="file" accept=".png,.jpg,.jpeg,.webp" />
          <button class="btn-glass-primary btn-full" id="saveTalentBtn" type="button">Terbitkan ke Katalog</button>
        </div>
      `;

      document.getElementById('saveTalentBtn').addEventListener('click', async () => {
        const btn = document.getElementById('saveTalentBtn');
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';

        try {
          let photos = [];
          const fileInput = document.getElementById('ownPhotoFile');
          if (fileInput?.files?.[0]) {
            const uploaded = await window.AgencyAPI.uploadFile(fileInput.files[0]);
            photos = [uploaded.url];
          }

          const vibesRaw = document.getElementById('ownVibes').value;
          const vibeTags = vibesRaw.split(',').map((s) => s.trim()).filter(Boolean);

          const res = await window.AgencyAPI.post('/api/owner/talents', {
            telegramId: document.getElementById('ownTgId').value,
            stageName: document.getElementById('ownStageName').value,
            tagline: document.getElementById('ownTagline').value,
            collection: document.getElementById('ownCollection').value,
            bio: document.getElementById('ownBio').value,
            vibeTags,
            activeHours: document.getElementById('ownActiveHours').value,
            responseMode: document.getElementById('ownResponseMode').value,
            photos
          });

          showToast(res.message);
          window.DiscoverModule?.loadTalents();
          renderSubView('manage-cast');
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
          btn.textContent = 'Terbitkan ke Katalog';
        }
      });
    }

    if (view === 'add-package') {
      box.innerHTML = '<div class="empty-state">Memuat daftar talent...</div>';
      const data = await window.AgencyAPI.get('/api/public/talents');
      const talents = data.talents || [];

      if (!talents.length) {
        box.innerHTML = '<div class="empty-state">Tambahkan talent terlebih dahulu sebelum membuat paket.</div>';
        return;
      }

      box.innerHTML = `
        <div class="form-stack">
          <select class="glass-input" id="pkgTalentId">
            ${talents.map((t) => `<option value="${t.id}">${escapeHtml(t.stage_name)} (${escapeHtml(t.collection)})</option>`).join('')}
          </select>
          <input class="glass-input" id="pkgName" type="text" placeholder="Nama Paket (misal: Midnight Talk)" />
          <input class="glass-input" id="pkgDesc" type="text" placeholder="Deskripsi singkat deliverables..." />
          <input class="glass-input" id="pkgDuration" type="number" value="60" placeholder="Durasi (menit)" />
          <input class="glass-input" id="pkgPrice" type="number" value="75" placeholder="Harga (MUSE Credits ◈)" />
          <label class="consent-box">
            <input type="checkbox" id="pkgAdultOnly" />
            <span>Khusus Dewasa (18+)</span>
          </label>
          <button class="btn-glass-primary btn-full" id="savePkgBtn" type="button">Tambah Paket Layanan</button>
        </div>
      `;

      document.getElementById('savePkgBtn').addEventListener('click', async () => {
        try {
          await window.AgencyAPI.post('/api/owner/packages', {
            talentId: document.getElementById('pkgTalentId').value,
            name: document.getElementById('pkgName').value,
            description: document.getElementById('pkgDesc').value,
            durationMinutes: document.getElementById('pkgDuration').value,
            priceMuse: document.getElementById('pkgPrice').value,
            isAdultOnly: document.getElementById('pkgAdultOnly').checked
          });
          showToast('Paket layanan berhasil ditambahkan.');
          window.DiscoverModule?.loadTalents();
        } catch (err) {
          showToast(err.message);
        }
      });
    }

    if (view === 'add-gift') {
      box.innerHTML = `
        <div class="form-stack">
          <input class="glass-input" id="giftName" type="text" placeholder="Nama Gift (misal: Velvet Rose)" />
          <select class="glass-input" id="giftCategory">
            <option value="classic">Classic Collection</option>
            <option value="prestige">Prestige Collection</option>
          </select>
          <input class="glass-input" id="giftPrice" type="number" value="50" placeholder="Harga (MUSE Credits ◈)" />
          <label class="section-meta">Upload File Animasi .webm (Transparan VP9):</label>
          <input class="glass-input" id="giftWebmFile" type="file" accept=".webm" />
          <label class="consent-box">
            <input type="checkbox" id="giftFullscreen" checked />
            <span>Putar animasi layar penuh saat terkirim</span>
          </label>
          <button class="btn-glass-primary btn-full" id="saveGiftBtn" type="button">Simpan Koleksi Gift</button>
        </div>
      `;

      document.getElementById('saveGiftBtn').addEventListener('click', async () => {
        const fileInput = document.getElementById('giftWebmFile');
        if (!fileInput?.files?.[0]) {
          showToast('Pilih file .webm terlebih dahulu.');
          return;
        }

        const btn = document.getElementById('saveGiftBtn');
        btn.disabled = true;
        btn.textContent = 'Mengunggah .webm...';

        try {
          const uploaded = await window.AgencyAPI.uploadFile(fileInput.files[0]);
          const res = await window.AgencyAPI.post('/api/owner/gifts', {
            name: document.getElementById('giftName').value,
            category: document.getElementById('giftCategory').value,
            webmUrl: uploaded.url,
            priceMuse: document.getElementById('giftPrice').value,
            isFullscreen: document.getElementById('giftFullscreen').checked
          });
          showToast(res.message);
          btn.disabled = false;
          btn.textContent = 'Simpan Koleksi Gift';
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
          btn.textContent = 'Simpan Koleksi Gift';
        }
      });
    }

    if (view === 'add-promo') {
      box.innerHTML = `
        <div class="form-stack">
          <input class="glass-input" id="ownPromoCode" type="text" placeholder="Kode Promo (misal: GRANDOPENING)" />
          <input class="glass-input" id="ownPromoReward" type="number" value="100" placeholder="Bonus MUSE Credits (◈)" />
          <input class="glass-input" id="ownPromoQuota" type="number" value="50" placeholder="Maksimal Kuota Klaim" />
          <button class="btn-glass-primary btn-full" id="savePromoBtn" type="button">Aktifkan Kode Promo</button>
        </div>
      `;

      document.getElementById('savePromoBtn').addEventListener('click', async () => {
        try {
          const res = await window.AgencyAPI.post('/api/owner/promo', {
            code: document.getElementById('ownPromoCode').value,
            rewardMuse: document.getElementById('ownPromoReward').value,
            maxUses: document.getElementById('ownPromoQuota').value
          });
          showToast(res.message);
        } catch (err) {
          showToast(err.message);
        }
      });
    }

    if (view === 'manage-cast') {
      box.innerHTML = '<div class="empty-state">Memuat daftar cast...</div>';
      const data = await window.AgencyAPI.get('/api/public/talents');
      const talents = data.talents || [];

      if (!talents.length) {
        box.innerHTML = '<div class="empty-state">Katalog masih kosong.</div>';
        return;
      }

      box.innerHTML = talents.map((t) => `
        <div class="package-item">
          <div>
            <strong>${escapeHtml(t.stage_name)}</strong>
            <div class="section-meta">${escapeHtml(t.collection)} · ${escapeHtml(t.availability)}</div>
          </div>
          <button class="btn-danger-ghost del-talent-btn" data-id="${t.id}" data-name="${escapeHtml(t.stage_name)}" type="button">Hapus</button>
        </div>
      `).join('');

      box.querySelectorAll('.del-talent-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm(`Hapus ${btn.dataset.name} dari katalog resmi?`)) return;
          try {
            const res = await window.AgencyAPI.del(`/api/owner/talents/${btn.dataset.id}`);
            showToast(res.message);
            window.DiscoverModule?.loadTalents();
            renderSubView('manage-cast');
          } catch (err) {
            showToast(err.message);
          }
        });
      });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('openOwnerPanelBtn')?.addEventListener('click', openOwnerStudio);
  });

  return { openOwnerStudio };
})();
