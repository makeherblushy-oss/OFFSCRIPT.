window.DiscoverModule = (() => {
  const { escapeHtml, showToast, openSheet, closeSheet, updateBalanceUI } = window.AgencyApp;

  let allTalents = [];
  let currentCollection = 'ALL';
  let onlyAvailable = false;

  const FALLBACK_AVATAR =
    'data:image/svg+xml;charset=UTF-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
          '<stop offset="0%" stop-color="#2A1B2E"/>' +
          '<stop offset="100%" stop-color="#111118"/>' +
        '</linearGradient></defs>' +
        '<rect width="300" height="400" fill="url(#g)"/>' +
        '<text x="150" y="205" fill="#E8CFA0" font-family="Georgia,serif" font-size="22" font-weight="bold" letter-spacing="4" text-anchor="middle">OFFSCRIPT.</text>' +
      '</svg>'
    );

  function renderTalentGrid() {
    const grid = document.getElementById('talentGrid');
    const countLabel = document.getElementById('talentCountLabel');
    if (!grid) return;

    const filtered = allTalents.filter((t) => {
      const matchCollection = currentCollection === 'ALL' || String(t.collection || '').toUpperCase() === currentCollection;
      const matchAvail = !onlyAvailable || String(t.status || '').toLowerCase() === 'available';
      return matchCollection && matchAvail;
    });

    if (countLabel) {
      countLabel.textContent = `${filtered.length} Cast`;
    }

    if (filtered.length === 0) {
      grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;">Belum ada cast yang cocok dengan filter ini.</div>';
      return;
    }

    grid.innerHTML = filtered.map((t, idx) => {
      const status = String(t.status || 'offline').toLowerCase();
      const statusText = status === 'available' ? 'Available' : status === 'busy' ? 'In Session' : 'Offline';
      const vibes = Array.isArray(t.vibe_tags) ? t.vibe_tags.slice(0, 3) : [];
      const imgSrc = t.avatar_url ? escapeHtml(t.avatar_url) : FALLBACK_AVATAR;

      return `
        <article class="talent-card" data-talent-id="${escapeHtml(t.id)}" style="--stagger:${idx};">
          <div class="talent-photo-wrap">
            <span class="status-pill-overlay">
              <span class="status-dot ${escapeHtml(status)}"></span>
              <span>${statusText}</span>
            </span>
            <img src="${imgSrc}" alt="${escapeHtml(t.stage_name)}" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK_AVATAR}';" />
          </div>
          <div class="talent-card-body">
            <div class="talent-collection-tag">${escapeHtml(t.collection || 'NEW WAVE')}</div>
            <h3 class="talent-name">${escapeHtml(t.stage_name)}</h3>
            <p class="talent-tagline">${escapeHtml(t.tagline || '')}</p>
            ${vibes.length ? `<div class="vibe-row">${vibes.map((v) => `<span class="vibe-chip">${escapeHtml(v)}</span>`).join('')}</div>` : ''}
            <div class="talent-price-tag">Mulai ${Number(t.starting_price_muse || 50).toLocaleString('id-ID')} ◈</div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('.talent-card').forEach((card) => {
      card.addEventListener('click', () => openTalentDetail(card.dataset.talentId));
    });
  }

  async function loadTalents() {
    const grid = document.getElementById('talentGrid');
    if (grid && allTalents.length === 0) {
      grid.innerHTML = '<div class="skeleton-card"></div><div class="skeleton-card"></div>';
    }

    try {
      const data = await window.AgencyAPI.get('/api/public/talents');
      allTalents = data.talents || [];
      renderTalentGrid();
    } catch (err) {
      if (grid) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;color:#FCA5A5;">${escapeHtml(err.message)}</div>`;
      }
    }
  }

  async function openTalentDetail(talentId) {
    openSheet('<div class="skeleton-row"></div><div class="skeleton-row" style="margin-top:10px;"></div>');

    try {
      const data = await window.AgencyAPI.get(`/api/public/talents/${talentId}`);
      const t = data.talent;
      const packages = data.packages || [];
      const vibes = Array.isArray(t.vibe_tags) ? t.vibe_tags : [];
      const status = String(t.status || 'offline').toLowerCase();
      const imgSrc = t.avatar_url ? escapeHtml(t.avatar_url) : FALLBACK_AVATAR;

      const packagesHtml = packages.length === 0
        ? '<div class="empty-state" style="margin-bottom:12px;">Talent ini belum menambahkan paket sesi.</div>'
        : packages.map((pkg) => `
            <div class="package-item">
              <div>
                <div style="font-size:13px; font-weight:600;">${escapeHtml(pkg.title)}</div>
                <div class="section-meta">${Number(pkg.duration_minutes)} Menit · ${Number(pkg.price_muse).toLocaleString('id-ID')} ◈</div>
              </div>
              <button
                type="button"
                class="btn-glass-primary btn-book-pkg"
                data-pkg-id="${escapeHtml(pkg.id)}"
                data-pkg-title="${escapeHtml(pkg.title)}"
                data-pkg-price="${Number(pkg.price_muse)}"
                ${status === 'offline' ? 'disabled' : ''}
              >
                ${status === 'offline' ? 'Offline' : 'Book'}
              </button>
            </div>
          `).join('');

      openSheet(`
        <div style="display:flex; gap:14px; align-items:center; margin-bottom:14px;">
          <img src="${imgSrc}" alt="${escapeHtml(t.stage_name)}" style="width:76px; height:96px; object-fit:cover; border-radius:16px; border:1px solid var(--glass-border);" onerror="this.onerror=null;this.src='${FALLBACK_AVATAR}';" />
          <div>
            <div class="talent-collection-tag">${escapeHtml(t.collection)} · ${status.toUpperCase()}</div>
            <h2 class="section-heading" style="margin:2px 0 4px;">${escapeHtml(t.stage_name)}</h2>
            <p style="font-size:12px; color:var(--text-secondary);">${escapeHtml(t.tagline || '')}</p>
          </div>
        </div>

        ${vibes.length ? `<div class="vibe-row" style="margin-bottom:12px;">${vibes.map((v) => `<span class="vibe-chip">${escapeHtml(v)}</span>`).join('')}</div>` : ''}

        <p style="font-size:13px; line-height:1.55; color:var(--text-primary); margin-bottom:14px;">
          ${escapeHtml(t.bio || 'Belum ada deskripsi lengkap.')}
        </p>

        <div class="section-row">
          <h3 class="section-heading" style="font-size:16px;">Session Packages</h3>
        </div>
        <div style="margin-bottom:12px;">${packagesHtml}</div>

        <button type="button" id="sheetSendGiftBtn" class="btn-glass-ghost btn-full">
          ◈ Kirim Animated Gift (.webm) ke ${escapeHtml(t.stage_name)}
        </button>
      `);

      document.getElementById('sheetSendGiftBtn')?.addEventListener('click', () => {
        window.WalletModule?.openGiftDrawer(t.id, t.stage_name, null);
      });

      document.querySelectorAll('.btn-book-pkg').forEach((btn) => {
        btn.addEventListener('click', () => {
          openBookingConfirm(t, {
            id: btn.dataset.pkgId,
            title: btn.dataset.pkgTitle,
            price: Number(btn.dataset.pkgPrice)
          });
        });
      });
    } catch (err) {
      openSheet(`<div class="empty-state">${escapeHtml(err.message)}</div>`);
    }
  }

  function openBookingConfirm(talent, pkg) {
    openSheet(`
      <span class="eyebrow">SESSION CONTRACT REQUEST</span>
      <h2 class="section-heading" style="margin-bottom:6px;">Book ${escapeHtml(talent.stage_name)}</h2>
      <p class="hero-caption">
        Paket: <strong>${escapeHtml(pkg.title)}</strong> · Biaya: <strong>${pkg.price.toLocaleString('id-ID')} ◈</strong><br/>
        Saldo ditahan sementara (escrow) dan otomatis kembali jika tidak dikonfirmasi dalam 15 menit.
      </p>
      <form id="confirmBookingForm" class="form-stack">
        <textarea id="bookingNoteInput" class="glass-input" rows="3" placeholder="Tulis skenario awal / topik obrolan / catatan boundaries (opsional)..." maxlength="300"></textarea>
        <button type="submit" id="submitBookingBtn" class="btn-glass-primary btn-full">
          ✦ Konfirmasi & Bayar ${pkg.price.toLocaleString('id-ID')} ◈
        </button>
      </form>
    `);

    document.getElementById('confirmBookingForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('submitBookingBtn');
      btn.disabled = true;
      btn.textContent = 'Mengirim Permintaan...';

      try {
        const note = document.getElementById('bookingNoteInput')?.value?.trim() || '';
        const res = await window.AgencyAPI.post('/api/bookings', {
          talentId: talent.id,
          packageId: pkg.id,
          clientNote: note
        });

        if (typeof res.balance === 'number') {
          updateBalanceUI(res.balance);
        }
        closeSheet();
        showToast(res.message || 'Request sesi terkirim ke talent!');
        window.AgencyApp.switchTab('sessions');
      } catch (err) {
        showToast(err.message);
        btn.disabled = false;
        btn.textContent = `✦ Konfirmasi & Bayar ${pkg.price.toLocaleString('id-ID')} ◈`;
      }
    });
  }

  function openChemistryFinder() {
    openSheet(`
      <span class="eyebrow">CHEMISTRY FINDER</span>
      <h2 class="section-heading" style="margin-bottom:6px;">Cari Vibe yang Pas</h2>
      <p class="hero-caption">Pilih suasana obrolan yang kamu inginkan malam ini:</p>
      <div class="form-stack">
        <button type="button" class="btn-glass-ghost btn-full chem-pick" data-kw="slow">🌙 Slow-burn & Deep Conversation</button>
        <button type="button" class="btn-glass-ghost btn-full chem-pick" data-kw="humor">⚡ Banter, Tengil & Deadpan Humor</button>
        <button type="button" class="btn-glass-ghost btn-full chem-pick" data-kw="night">🚘 Late-Night Drives & Chill</button>
        <button type="button" class="btn-glass-ghost btn-full chem-pick" data-kw="">✦ Tampilkan Semua Cast</button>
      </div>
    `);

    document.querySelectorAll('.chem-pick').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kw = btn.dataset.kw.toLowerCase();
        closeSheet();
        const grid = document.getElementById('talentGrid');
        if (!kw || !grid) {
          renderTalentGrid();
          return;
        }
        const matched = allTalents.filter((t) => {
          const blob = `${t.tagline || ''} ${t.bio || ''} ${(t.vibe_tags || []).join(' ')}`.toLowerCase();
          return blob.includes(kw);
        });
        if (matched.length === 0) {
          showToast('Belum ada match spesifik, menampilkan semua cast.');
          renderTalentGrid();
        } else {
          const prev = allTalents;
          allTalents = matched;
          renderTalentGrid();
          allTalents = prev;
        }
      });
    });
  }

  function bindDiscoverEvents() {
    document.querySelectorAll('#collectionFilters .pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('#collectionFilters .pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        currentCollection = pill.dataset.collection;
        renderTalentGrid();
      });
    });

    document.getElementById('filterAvailableBtn')?.addEventListener('click', (e) => {
      onlyAvailable = !onlyAvailable;
      e.currentTarget.style.borderColor = onlyAvailable ? 'var(--status-available)' : '';
      e.currentTarget.style.color = onlyAvailable ? 'var(--status-available)' : '';
      renderTalentGrid();
    });

    document.getElementById('openChemistryBtn')?.addEventListener('click', openChemistryFinder);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindDiscoverEvents);
  } else {
    bindDiscoverEvents();
  }

  return { loadTalents };
})();
