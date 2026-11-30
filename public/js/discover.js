window.DiscoverModule = (() => {
  const { state, escapeHtml, showToast, openSheet, closeSheet } = window.AgencyApp;

  let allTalents = [];
  let currentCollection = 'ALL';
  let onlyAvailable = false;
  let searchQuery = '';
  let sortBy = 'recommended';
  let searchTimer = null;

  const FALLBACK_AVATAR =
    'data:image/svg+xml;charset=UTF-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
          '<stop offset="0%" stop-color="#25252A"/>' +
          '<stop offset="100%" stop-color="#101012"/>' +
        '</linearGradient></defs>' +
        '<rect width="300" height="400" fill="url(#g)"/>' +
        '<text x="150" y="205" fill="#E6B76B" font-family="Georgia,serif" font-size="22" font-weight="bold" letter-spacing="4" text-anchor="middle">OFFSCRIPT.</text>' +
      '</svg>'
    );

  function formatStatusLabel(rawStatus) {
    const s = String(rawStatus || 'rest').toLowerCase();
    const labels = {
      available: 'Available',
      scheduled: 'Scheduled',
      in_session: 'In Session',
      busy: 'In Session',
      rest: 'Rest Mode',
      away: 'Away',
      offline: 'Offline'
    };
    return { key: s, text: labels[s] || 'Rest Mode' };
  }

  function renderTalentGrid(customList = null) {
    const grid = document.getElementById('talentGrid');
    const countLabel = document.getElementById('talentCountLabel');
    if (!grid) return;

    const source = Array.isArray(customList) ? customList : allTalents;
    const savedSet = new Set((state.savedTalentIds || []).map(Number));

    const filtered = source.filter((t) => {
      const col = String(t.collection || '').toUpperCase();
      const matchCollection =
        currentCollection === 'ALL'
          ? true
          : currentCollection === 'SAVED'
          ? savedSet.has(Number(t.id)) || Boolean(t.is_saved)
          : col === currentCollection;

      const avail = String(t.availability || t.status || '').toLowerCase();
      const matchAvail = !onlyAvailable || avail === 'available';
      return matchCollection && matchAvail;
    });

    if (countLabel) {
      countLabel.textContent = `${filtered.length} Cast`;
    }

    if (filtered.length === 0) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${
        currentCollection === 'SAVED'
          ? 'Belum ada cast di daftar Saved Cast Anda.'
          : 'Belum ada cast yang cocok dengan filter ini.'
      }</div>`;
      return;
    }

    grid.innerHTML = filtered.map((t, idx) => {
      const st = formatStatusLabel(t.availability || t.status);
      const vibes = Array.isArray(t.vibe_tags) ? t.vibe_tags.slice(0, 3) : [];
      const imgSrc = t.avatar_url || t.photos?.[0] ? escapeHtml(t.avatar_url || t.photos[0]) : FALLBACK_AVATAR;
      const isSaved = savedSet.has(Number(t.id)) || Boolean(t.is_saved);
      const priceText = t.starting_price_muse
        ? `Mulai ${Number(t.starting_price_muse).toLocaleString('id-ID')} ◈`
        : 'Lihat Paket';

      return `
        <article class="talent-card" data-talent-id="${escapeHtml(t.id)}" style="--stagger:${idx};">
          <div class="talent-photo-wrap">
            <span class="status-pill-overlay">
              <span class="status-dot ${escapeHtml(st.key)}"></span>
              <span>${st.text}</span>
            </span>
            <button
              type="button"
              class="card-bookmark-btn ${isSaved ? 'saved' : ''}"
              data-bookmark-id="${escapeHtml(t.id)}"
              aria-label="Simpan cast"
            >
              ${isSaved ? '★' : '☆'}
            </button>
            <img src="${imgSrc}" alt="${escapeHtml(t.stage_name)}" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK_AVATAR}';" />
          </div>
          <div class="talent-card-body">
            <div class="talent-collection-tag">${escapeHtml(t.collection || 'NEW WAVE')}</div>
            <h3 class="talent-name">${escapeHtml(t.stage_name)}</h3>
            <p class="talent-tagline">${escapeHtml(t.tagline || '')}</p>
            ${vibes.length ? `<div class="vibe-row">${vibes.map((v) => `<span class="vibe-chip">${escapeHtml(v)}</span>`).join('')}</div>` : ''}
            <div class="talent-price-tag">${priceText}</div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('.card-bookmark-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await toggleBookmark(Number(btn.dataset.bookmarkId), btn);
      });
    });

    grid.querySelectorAll('.talent-card').forEach((card) => {
      card.addEventListener('click', () => openTalentDetail(card.dataset.talentId));
    });
  }

  async function toggleBookmark(talentId, btnEl = null) {
    try {
      const res = await window.AgencyAPI.post('/api/public/bookmarks', {
        targetType: 'talent',
        targetId: talentId
      });
      const current = new Set((state.savedTalentIds || []).map(Number));
      if (res.saved) {
        current.add(talentId);
      } else {
        current.delete(talentId);
      }
      state.savedTalentIds = Array.from(current);
      window.OffscriptMotion?.haptic('light');

      if (btnEl) {
        btnEl.classList.toggle('saved', res.saved);
        btnEl.textContent = res.saved ? '★' : '☆';
      }
      if (currentCollection === 'SAVED') {
        renderTalentGrid();
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  async function loadTalents() {
    const grid = document.getElementById('talentGrid');
    if (grid && allTalents.length === 0) {
      grid.innerHTML = '<div class="skeleton-card"></div><div class="skeleton-card"></div>';
    }

    try {
      const params = new URLSearchParams();
      if (searchQuery) params.set('q', searchQuery);
      if (sortBy && sortBy !== 'recommended') params.set('sort', sortBy);

      const qs = params.toString() ? `?${params.toString()}` : '';
      const data = await window.AgencyAPI.get(`/api/public/talents${qs}`);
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
      const packages = t.packages || data.packages || [];
      const reviews = t.reviews || [];
      const cabinet = t.giftCabinet || [];
      const vibes = Array.isArray(t.vibe_tags) ? t.vibe_tags : [];
      const st = formatStatusLabel(t.availability || t.status);
      const imgSrc = t.avatar_url || t.photos?.[0] ? escapeHtml(t.avatar_url || t.photos[0]) : FALLBACK_AVATAR;
      const isBookable = !t.vacation_mode && !['rest', 'away', 'offline', 'suspended', 'archived'].includes(st.key);

      const packagesHtml = packages.length === 0
        ? '<div class="empty-state" style="margin-bottom:12px;">Talent ini belum memiliki paket sesi aktif.</div>'
        : packages.map((pkg) => {
            const pkgName = pkg.name || pkg.title || 'Session Package';
            return `
              <div class="package-item">
                <div>
                  <div style="font-size:13.5px; font-weight:600;">${escapeHtml(pkgName)}</div>
                  <div class="section-meta">${Number(pkg.duration_minutes)} Menit · <span class="mono-serial">${Number(pkg.price_muse).toLocaleString('id-ID')} ◈</span></div>
                  ${pkg.description ? `<div style="font-size:11.5px; color:var(--os-muted); margin-top:3px;">${escapeHtml(pkg.description)}</div>` : ''}
                </div>
                <button
                  type="button"
                  class="btn-glass-primary btn-book-pkg"
                  data-pkg-id="${escapeHtml(pkg.id)}"
                  ${!isBookable ? 'disabled' : ''}
                >
                  ${isBookable ? 'Book' : st.text}
                </button>
              </div>
            `;
          }).join('');

      const cabinetHtml = cabinet.length === 0
        ? ''
        : `
          <div class="section-row"><h3 class="section-heading" style="font-size:15px;">Gift Cabinet</h3></div>
          <div class="vibe-row" style="margin-bottom:12px;">
            ${cabinet.slice(0, 6).map((g) => `<span class="vibe-chip">🎁 ${escapeHtml(g.gift_name)} · ${escapeHtml(g.sender_name)}</span>`).join('')}
          </div>
        `;

      const reviewsHtml = reviews.length === 0
        ? ''
        : `
          <div class="section-row"><h3 class="section-heading" style="font-size:15px;">Verified Reviews (${reviews.length})</h3></div>
          <div class="form-stack" style="margin-bottom:12px;">
            ${reviews.slice(0, 3).map((r) => `
              <div style="padding:10px; border-radius:10px; background:rgba(255,255,255,0.04); border:1px solid var(--os-border); font-size:12px;">
                <div style="display:flex; justify-content:space-between;">
                  <strong>${escapeHtml(r.client_name || 'Guest')}</strong>
                  <span style="color:var(--accent-gold);">★ ${Number(r.rating)}/5</span>
                </div>
                ${r.comment ? `<p style="color:var(--os-muted); margin-top:4px;">${escapeHtml(r.comment)}</p>` : ''}
              </div>
            `).join('')}
          </div>
        `;

      openSheet(`
        <div style="display:flex; gap:14px; align-items:center; margin-bottom:14px;">
          <img src="${imgSrc}" alt="${escapeHtml(t.stage_name)}" style="width:76px; height:96px; object-fit:cover; border-radius:16px; border:1px solid var(--os-border);" onerror="this.onerror=null;this.src='${FALLBACK_AVATAR}';" />
          <div style="flex:1; min-width:0;">
            <div class="talent-collection-tag">${escapeHtml(t.collection)} · ${st.text.toUpperCase()}</div>
            <h2 class="section-heading" style="margin:2px 0 4px;">${escapeHtml(t.stage_name)}</h2>
            <p style="font-size:12px; color:var(--os-muted);">${escapeHtml(t.tagline || '')}</p>
            <div style="display:flex; gap:8px; margin-top:8px;">
              <button type="button" id="sheetFollowBtn" class="pill ${t.is_following ? 'active' : ''}">
                ${t.is_following ? '✓ Following' : '+ Follow'}
              </button>
              <button type="button" id="sheetSaveTalentBtn" class="pill ${t.is_saved ? 'active' : ''}">
                ${t.is_saved ? '★ Saved' : '☆ Save'}
              </button>
            </div>
          </div>
        </div>

        ${vibes.length ? `<div class="vibe-row" style="margin-bottom:12px;">${vibes.map((v) => `<span class="vibe-chip">${escapeHtml(v)}</span>`).join('')}</div>` : ''}

        <p style="font-size:13px; line-height:1.55; color:var(--os-text); margin-bottom:12px; white-space:pre-line;">
          ${escapeHtml(t.bio || 'Belum ada deskripsi lengkap.')}
        </p>

        ${t.chat_preview ? `
          <div style="padding:10px 12px; border-left:2px solid var(--accent-gold); background:rgba(255,255,255,0.04); border-radius:0 10px 10px 0; margin-bottom:14px; font-size:12px; font-style:italic; color:var(--os-muted);">
            "${escapeHtml(t.chat_preview)}"
          </div>
        ` : ''}

        <div class="section-row">
          <h3 class="section-heading" style="font-size:16px;">Session Packages</h3>
          <span class="section-meta">${escapeHtml(t.active_hours || '')}</span>
        </div>
        <div style="margin-bottom:12px;">${packagesHtml}</div>

        ${cabinetHtml}
        ${reviewsHtml}

        <div class="form-stack">
          <button type="button" id="sheetSendGiftBtn" class="btn-glass-ghost btn-full">
            ◈ Kirim Animated Gift ke ${escapeHtml(t.stage_name)}
          </button>
          <button type="button" id="sheetReportTalentBtn" class="btn-danger-ghost btn-full">
            Laporkan Profil Ini
          </button>
        </div>
      `);

      document.getElementById('sheetFollowBtn')?.addEventListener('click', async (e) => {
        try {
          const res = await window.AgencyAPI.post('/api/public/follows', { talentId: t.id });
          e.currentTarget.classList.toggle('active', res.following);
          e.currentTarget.textContent = res.following ? '✓ Following' : '+ Follow';
        } catch (err) {
          showToast(err.message);
        }
      });

      document.getElementById('sheetSaveTalentBtn')?.addEventListener('click', async (e) => {
        await toggleBookmark(Number(t.id));
        const savedNow = (state.savedTalentIds || []).map(Number).includes(Number(t.id));
        e.currentTarget.classList.toggle('active', savedNow);
        e.currentTarget.textContent = savedNow ? '★ Saved' : '☆ Save';
      });

      document.getElementById('sheetSendGiftBtn')?.addEventListener('click', () => {
        window.WalletModule?.openGiftDrawer(t.id, t.stage_name, null);
      });

      document.getElementById('sheetReportTalentBtn')?.addEventListener('click', () => {
        window.AgencyApp.openReportSheet('talent', t.id);
      });

      document.querySelectorAll('.btn-book-pkg').forEach((btn) => {
        btn.addEventListener('click', () => {
          const selectedPkg = packages.find((p) => String(p.id) === String(btn.dataset.pkgId));
          if (!selectedPkg) return;
          const normalizedPkg = {
            ...selectedPkg,
            name: selectedPkg.name || selectedPkg.title || 'Session Package'
          };
          if (window.SessionModule?.openContractSheet) {
            window.SessionModule.openContractSheet(t, normalizedPkg);
          }
        });
      });
    } catch (err) {
      openSheet(`<div class="empty-state">${escapeHtml(err.message)}</div>`);
    }
  }

  function openChemistryFinder() {
    const vibeOptions = ['slow-burn', 'humor', 'deep-talk', 'late-night', 'witty', 'calm', 'cinematic'];
    const selectedVibes = new Set();

    openSheet(`
      <span class="eyebrow">CHEMISTRY FINDER 2.0</span>
      <h2 class="section-heading" style="margin-bottom:6px;">Temukan Chemistry yang Pas</h2>
      <p class="hero-caption">Pilih vibe, gaya komunikasi, dan batas budget untuk rekomendasi yang transparan.</p>

      <div class="vibe-row" id="chemVibePicker" style="margin-bottom:12px;">
        ${vibeOptions.map((v) => `<button type="button" class="pill chem-vibe-btn" data-vibe="${v}">${v}</button>`).join('')}
      </div>

      <div class="form-stack" style="margin-bottom:12px;">
        <select id="chemStyleSelect" class="glass-input">
          <option value="">Semua Gaya Komunikasi</option>
          <option value="semi-lit">Semi-Lit / Deskriptif</option>
          <option value="casual">Casual & Banter</option>
          <option value="literate">Literate / Panjang</option>
        </select>
        <input type="number" id="chemBudgetInput" class="glass-input" min="10" step="10" placeholder="Maksimal budget MUSE (opsional)..." />
        <button type="button" id="runChemistryBtn" class="btn-glass-primary btn-full">✦ Cari Kecocokan</button>
      </div>

      <div id="chemResultsContainer"></div>
    `);

    document.querySelectorAll('.chem-vibe-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.vibe;
        if (selectedVibes.has(v)) {
          selectedVibes.delete(v);
          btn.classList.remove('active');
        } else {
          selectedVibes.add(v);
          btn.classList.add('active');
        }
      });
    });

    document.getElementById('runChemistryBtn')?.addEventListener('click', async () => {
      const resultsEl = document.getElementById('chemResultsContainer');
      const style = document.getElementById('chemStyleSelect').value;
      const maxBudget = document.getElementById('chemBudgetInput').value;

      resultsEl.innerHTML = '<div class="skeleton-row"></div>';
      try {
        const res = await window.AgencyAPI.post('/api/public/chemistry-finder', {
          vibes: Array.from(selectedVibes),
          communicationStyle: style,
          maxBudget: maxBudget ? Number(maxBudget) : null,
          availableOnly: false
        });

        const recs = res.recommendations || [];
        if (recs.length === 0) {
          resultsEl.innerHTML = '<div class="empty-state">Tidak ada cast yang memenuhi kriteria tersebut. Coba naikkan budget atau kurangi filter.</div>';
          return;
        }

        resultsEl.innerHTML = recs.map((r) => `
          <div class="package-item" style="align-items:flex-start;">
            <div>
              <div style="font-weight:700; font-size:14px;">${escapeHtml(r.stage_name)} <span class="section-meta">· ${escapeHtml(r.collection)}</span></div>
              <div style="font-size:11.5px; color:var(--os-success); margin:3px 0;">
                ${(r.matchReasons || []).map((reason) => `• ${escapeHtml(reason)}`).join('<br/>')}
              </div>
              <div class="talent-price-tag">Mulai ${Number(r.starting_price_muse || 0).toLocaleString('id-ID')} ◈</div>
            </div>
            <button type="button" class="btn-glass-primary chem-open-talent" data-id="${r.id}">Lihat</button>
          </div>
        `).join('');

        resultsEl.querySelectorAll('.chem-open-talent').forEach((btn) => {
          btn.addEventListener('click', () => openTalentDetail(btn.dataset.id));
        });
      } catch (err) {
        resultsEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
      }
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
      e.currentTarget.style.borderColor = onlyAvailable ? 'var(--os-success)' : '';
      e.currentTarget.style.color = onlyAvailable ? 'var(--os-success)' : '';
      renderTalentGrid();
    });

    document.getElementById('discoverSearchInput')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchQuery = e.target.value.trim();
      searchTimer = setTimeout(() => loadTalents(), 260);
    });

    document.getElementById('discoverSortSelect')?.addEventListener('change', (e) => {
      sortBy = e.target.value;
      loadTalents();
    });

    document.getElementById('openChemistryBtn')?.addEventListener('click', openChemistryFinder);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindDiscoverEvents);
  } else {
    bindDiscoverEvents();
  }

  return {
    loadTalents,
    openTalentDetail
  };
})();
