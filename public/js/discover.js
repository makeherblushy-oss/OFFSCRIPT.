window.DiscoverModule = (() => {
  const { escapeHtml, showToast, openSheet } = window.AgencyApp;
  let cachedTalents = [];
  let activeCollection = 'ALL';
  let onlyAvailable = false;

  const FALLBACK_COVER = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="533" viewBox="0 0 400 533"><rect width="400" height="533" fill="%23171722"/><text x="50%" y="50%" fill="%23F5D08A" font-family="Georgia,serif" font-size="22" text-anchor="middle">OFFSCRIPT.</text></svg>';

  async function loadTalents() {
    const grid = document.getElementById('talentGrid');
    if (!grid) return;
    grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;">Memuat katalog cast...</div>';

    try {
      const qs = new URLSearchParams();
      if (activeCollection !== 'ALL') qs.set('collection', activeCollection);
      if (onlyAvailable) qs.set('availability', 'available');

      const data = await window.AgencyAPI.get(`/api/public/talents?${qs.toString()}`);
      cachedTalents = data.talents || [];
      renderTalentGrid(cachedTalents);
    } catch (err) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderTalentGrid(list) {
    const grid = document.getElementById('talentGrid');
    const countLabel = document.getElementById('talentCountLabel');
    if (countLabel) countLabel.textContent = `${list.length} Cast`;

    if (!list.length) {
      grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;">Belum ada talent yang sesuai filter saat ini.</div>';
      return;
    }

    grid.innerHTML = list.map((t) => {
      const cover = (t.photos && t.photos[0]) || FALLBACK_COVER;
      const minPrice = t.packages?.length
        ? Math.min(...t.packages.map((p) => p.price_muse))
        : 50;

      return `
        <article class="talent-card" data-talent-id="${t.id}">
          <img class="talent-cover" src="${escapeHtml(cover)}" alt="${escapeHtml(t.stage_name)}" loading="lazy" onerror="this.src='${FALLBACK_COVER}'" />
          <div class="talent-overlay">
            <span class="status-badge">
              <span class="status-dot ${escapeHtml(t.availability)}"></span>
              ${escapeHtml(t.availability.replace('_', ' '))}
            </span>
            <div class="talent-meta-bottom">
              <h3>${escapeHtml(t.stage_name)}</h3>
              <p class="talent-tagline">${escapeHtml(t.tagline || t.collection)}</p>
              <div class="talent-price-tag">Mulai ${minPrice} ◈ · ★ ${t.avg_rating || 'New'}</div>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('.talent-card').forEach((card) => {
      card.addEventListener('click', () => {
        const talent = cachedTalents.find((item) => String(item.id) === card.dataset.talentId);
        if (talent) openTalentMagazine(talent);
      });
    });
  }

  function openTalentMagazine(talent) {
    const b = talent.boundaries || {};
    const boundaryLabels = [
      b.nsfw ? '✅ NSFW' : '❌ No NSFW',
      b.call ? '✅ Call/VN' : '❌ No Call/VN',
      b.ooc_disclosure ? '✅ OOC Open' : '❌ No OOC Info',
      b.public_interaction ? '✅ Public RP' : '⚠️ Public by Consent'
    ];

    const chatSamples = Array.isArray(talent.chat_preview) && talent.chat_preview.length
      ? talent.chat_preview.map((line) => `<p style="font-size:12px; font-style:italic; color:var(--text-secondary); margin-bottom:4px;">“${escapeHtml(line)}”</p>`).join('')
      : `<p style="font-size:12px; font-style:italic; color:var(--text-secondary);">“${escapeHtml(talent.tagline || 'Ready when you are.')}”</p>`;

    const packagesHtml = (talent.packages || []).map((pkg) => `
      <div class="package-item">
        <div>
          <strong>${escapeHtml(pkg.name)}</strong>
          <div class="section-meta">${pkg.duration_minutes} menit · ${escapeHtml(pkg.description || '')}</div>
        </div>
        <button class="btn-glass-primary book-pkg-btn" data-pkg-id="${pkg.id}" type="button" ${talent.availability !== 'available' ? 'disabled' : ''}>
          ${pkg.price_muse} ◈
        </button>
      </div>
    `).join('');

    openSheet(`
      <div class="ledger-row" style="margin-bottom:6px;">
        <span class="eyebrow" style="margin:0;">${escapeHtml(talent.collection)} · ${escapeHtml(talent.rank)}</span>
        <span class="status-badge"><span class="status-dot ${escapeHtml(talent.availability)}"></span>${escapeHtml(talent.availability)}</span>
      </div>
      <h2 class="editorial-headline" style="font-size:24px;">${escapeHtml(talent.stage_name)}</h2>
      <p class="hero-caption">${escapeHtml(talent.bio || 'Curated companion profile.')}</p>

      <div class="tag-row">
        ${(talent.vibe_tags || []).map((tag) => `<span class="vibe-chip">${escapeHtml(tag)}</span>`).join('')}
        <span class="vibe-chip">⌨️ ${escapeHtml(talent.typing_style)}</span>
        <span class="vibe-chip">🕒 ${escapeHtml(talent.active_hours)}</span>
      </div>

      <div class="glass-card" style="padding:12px; margin:12px 0;">
        <span class="eyebrow">CHAT PREVIEW</span>
        ${chatSamples}
      </div>

      <div class="tag-row">
        ${boundaryLabels.map((lbl) => `<span class="vibe-chip">${lbl}</span>`).join('')}
      </div>

      <div style="margin:14px 0;">
        <button class="btn-glass-ghost btn-full" id="sendGiftToTalentBtn" type="button">
          🎁 Kirim Apresiasi / Gift .webm ke ${escapeHtml(talent.stage_name)}
        </button>
      </div>

      <h3 class="section-heading" style="font-size:16px; margin-bottom:8px;">Pilih Paket Sesi</h3>
      ${packagesHtml || '<p class="section-meta">Belum ada paket aktif untuk akun Anda.</p>'}
    `);

    document.getElementById('sendGiftToTalentBtn')?.addEventListener('click', () => {
      window.WalletModule?.openGiftDrawer(talent);
    });

    document.querySelectorAll('.book-pkg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pkg = (talent.packages || []).find((p) => String(p.id) === btn.dataset.pkgId);
        if (pkg) window.SessionModule?.openContractSheet(talent, pkg);
      });
    });
  }

  function openChemistryFinder() {
    const vibeOptions = ['Playful', 'Calm', 'Attentive', 'Poetic', 'Literary', 'Chaotic', 'Dry Humor'];
    openSheet(`
      <span class="eyebrow">CHEMISTRY FINDER</span>
      <h2 class="section-heading" style="margin-bottom:6px;">Temukan Partner yang Sepemikiran</h2>
      <p class="hero-caption">Pilih vibe karakter dan bahasa yang paling nyaman untuk obrolan Anda.</p>

      <div class="tag-row" id="finderVibeChoices">
        ${vibeOptions.map((v) => `<button type="button" class="pill finder-vibe" data-vibe="${v}">${v}</button>`).join('')}
      </div>

      <div class="form-stack">
        <select class="glass-input" id="finderLangSelect">
          <option value="">Semua Bahasa</option>
          <option value="Indonesian">Indonesian</option>
          <option value="English">English</option>
          <option value="Bilingual">Bilingual</option>
        </select>
        <button class="btn-glass-primary btn-full" id="runChemistryBtn" type="button">✦ Cari Kecocokan</button>
      </div>
      <div id="chemistryResults" style="margin-top:14px;"></div>
    `);

    const selectedVibes = new Set();
    document.querySelectorAll('.finder-vibe').forEach((btn) => {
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

    document.getElementById('runChemistryBtn').addEventListener('click', async () => {
      const resultsBox = document.getElementById('chemistryResults');
      resultsBox.innerHTML = '<p class="section-meta">Mencocokkan preferensi...</p>';

      try {
        const language = document.getElementById('finderLangSelect').value;
        const data = await window.AgencyAPI.post('/api/public/chemistry-finder', {
          vibes: Array.from(selectedVibes),
          language,
          availableOnly: false
        });

        if (!data.recommendations?.length) {
          resultsBox.innerHTML = '<p class="section-meta">Belum ada rekomendasi yang cocok.</p>';
          return;
        }

        resultsBox.innerHTML = data.recommendations.map((rec) => `
          <div class="package-item">
            <div>
              <strong>${escapeHtml(rec.stage_name)}</strong>
              <div class="section-meta">${escapeHtml(rec.matchReasons.join(' · '))}</div>
            </div>
            <button class="btn-glass-ghost open-rec-btn" data-id="${rec.id}" type="button">Profil</button>
          </div>
        `).join('');

        resultsBox.querySelectorAll('.open-rec-btn').forEach((b) => {
          b.addEventListener('click', () => {
            const fullTalent = cachedTalents.find((t) => String(t.id) === b.dataset.id);
            if (fullTalent) openTalentMagazine(fullTalent);
          });
        });
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('#collectionFilters .pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('#collectionFilters .pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        activeCollection = pill.dataset.collection;
        loadTalents();
      });
    });

    document.getElementById('filterAvailableBtn')?.addEventListener('click', (e) => {
      onlyAvailable = !onlyAvailable;
      e.currentTarget.classList.toggle('active-filter', onlyAvailable);
      loadTalents();
    });

    document.getElementById('openChemistryBtn')?.addEventListener('click', openChemistryFinder);
  });

  return { loadTalents };
})();
