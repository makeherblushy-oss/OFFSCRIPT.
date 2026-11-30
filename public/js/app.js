window.AgencyApp = (() => {
  const tg = window.Telegram?.WebApp;
  const state = {
    config: { agencyName: 'OFFSCRIPT.', currencyName: 'MUSE', currencySymbol: '◈' },
    user: null,
    talentProfile: null,
    activeTab: 'discover'
  };

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = String(str ?? '');
    return div.innerHTML;
  }

  function showToast(message) {
    const toast = document.getElementById('glassToast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.add('hidden'), 3200);
  }

  function openSheet(htmlContent, { dismissible = true } = {}) {
    const backdrop = document.getElementById('sheetBackdrop');
    const content = document.getElementById('sheetContent');
    content.innerHTML = htmlContent;
    backdrop.classList.remove('hidden');
    backdrop.dataset.dismissible = dismissible ? '1' : '0';
    tg?.HapticFeedback?.impactOccurred('light');
  }

  function closeSheet() {
    const backdrop = document.getElementById('sheetBackdrop');
    backdrop.classList.add('hidden');
    document.getElementById('sheetContent').innerHTML = '';
  }

  function playGiftOverlay(webmUrl, captionText) {
    const overlay = document.getElementById('giftOverlay');
    const player = document.getElementById('giftWebmPlayer');
    const caption = document.getElementById('giftOverlayCaption');
    if (!overlay || !player) return;

    player.src = webmUrl;
    caption.textContent = captionText || '';
    overlay.classList.remove('hidden');
    tg?.HapticFeedback?.notificationOccurred('success');
  }

  function closeGiftOverlay() {
    const overlay = document.getElementById('giftOverlay');
    const player = document.getElementById('giftWebmPlayer');
    if (!overlay) return;
    overlay.classList.add('hidden');
    if (player) {
      player.pause();
      player.removeAttribute('src');
    }
  }

  function updateBalanceUI(newBalance) {
    if (state.user && typeof newBalance === 'number') {
      state.user.museBalance = newBalance;
    }
    const bal = state.user?.museBalance ?? 0;
    const headerBal = document.getElementById('headerBalance');
    const bigBal = document.getElementById('walletBigBalance');
    if (headerBal) headerBal.textContent = bal.toLocaleString('id-ID');
    if (bigBal) bigBal.textContent = bal.toLocaleString('id-ID');
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab-view').forEach((el) => {
      el.classList.toggle('active', el.id === `view-${tabName}`);
    });
    document.querySelectorAll('.dock-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    tg?.HapticFeedback?.selectionChanged?.();

    if (tabName === 'discover') window.DiscoverModule?.loadTalents();
    if (tabName === 'lounge') loadMoments();
    if (tabName === 'sessions') window.SessionModule?.loadBookings();
    if (tabName === 'you') window.WalletModule?.loadWallet();
  }

  async function loadMoments() {
    const container = document.getElementById('momentsList');
    if (!container) return;
    container.innerHTML = '<div class="skeleton-row"></div><div class="skeleton-row"></div>';

    try {
      const data = await window.AgencyAPI.get('/api/public/moments');
      if (!data.moments || data.moments.length === 0) {
        container.innerHTML = '<div class="empty-state">Belum ada Moments terbaru dari para talent.</div>';
        return;
      }

      container.innerHTML = data.moments.map((m, idx) => `
        <article class="moment-card" style="animation: cardReveal 0.4s cubic-bezier(0.22, 1, 0.36, 1) ${idx * 60}ms both;">
          <div class="ledger-row" style="margin-bottom:8px;">
            <div>
              <strong>${escapeHtml(m.stage_name)}</strong>
              <span class="section-meta" style="margin-left:6px;">· ${escapeHtml(m.collection)}</span>
            </div>
            <span class="section-meta">${new Date(m.created_at).toLocaleDateString('id-ID')}</span>
          </div>
          <p style="font-size:13px; color:var(--text-primary);">${escapeHtml(m.content)}</p>
          ${m.track_title ? `
            <div class="track-pill">
              <span class="eq-bars"><span></span><span></span><span></span></span>
              <span>${escapeHtml(m.track_title)}</span>
            </div>
          ` : ''}
        </article>
      `).join('');
    } catch (err) {
      container.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderConsentGate() {
    openSheet(`
      <span class="eyebrow">HOUSE RULES & ELIGIBILITY</span>
      <h2 class="section-heading" style="margin-bottom:8px;">Selamat datang di ${escapeHtml(state.config.agencyName)}</h2>
      <p class="hero-caption">
        Seluruh layanan agensi berlangsung dalam konteks roleplay fiktif. Booking adalah layanan terbatas waktu, bukan kepemilikan atas talent.
      </p>
      <label class="consent-box">
        <input type="checkbox" id="chkTerms" />
        <span>Saya menyetujui <strong>House Rules</strong> (tanpa NSFW, doxing, pelecehan, atau pemaksaan OOC).</span>
      </label>
      <label class="consent-box">
        <input type="checkbox" id="chkAdult" />
        <span>Saya menyatakan berusia <strong>18 tahun ke atas</strong> (diperlukan untuk akses layanan privat & pengiriman gift).</span>
      </label>
      <button class="btn-glass-primary btn-full" id="submitConsentBtn" type="button" style="margin-top:12px;">
        Masuk ke Club
      </button>
    `, { dismissible: false });

    document.getElementById('submitConsentBtn').addEventListener('click', async () => {
      const acceptTerms = document.getElementById('chkTerms').checked;
      const confirmAdult = document.getElementById('chkAdult').checked;

      if (!acceptTerms) {
        showToast('Centang persetujuan House Rules terlebih dahulu.');
        return;
      }

      try {
        const res = await window.AgencyAPI.post('/api/public/consent', { acceptTerms, confirmAdult });
        state.user.termsAccepted = res.termsAccepted;
        state.user.isAdultVerified = res.isAdultVerified;
        closeSheet();
        switchTab('discover');
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  function bindGlassEffects() {
    const heroCard = document.querySelector('.hero-glass-card');
    if (heroCard) {
      heroCard.addEventListener('pointermove', (e) => {
        const rect = heroCard.getBoundingClientRect();
        heroCard.style.setProperty('--mx', `${e.clientX - rect.left}px`);
        heroCard.style.setProperty('--my', `${e.clientY - rect.top}px`);
      });
    }
  }

  async function init() {
    if (tg) {
      tg.ready();
      tg.expand();
      tg.setHeaderColor?.('#0A0A0F');
      tg.setBackgroundColor?.('#0A0A0F');
    }

    bindGlassEffects();

    document.querySelectorAll('.dock-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.getElementById('headerWalletBtn')?.addEventListener('click', () => switchTab('you'));
    document.getElementById('closeGiftOverlayBtn')?.addEventListener('click', closeGiftOverlay);
    document.getElementById('sheetBackdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'sheetBackdrop' && e.currentTarget.dataset.dismissible === '1') {
        closeSheet();
      }
    });

    const grid = document.getElementById('talentGrid');
    if (grid) {
      grid.innerHTML = '<div class="skeleton-card"></div><div class="skeleton-card"></div>';
    }

    try {
      const sessionData = await window.AgencyAPI.get('/api/public/me');
      state.config = sessionData.config;
      state.user = sessionData.user;
      state.talentProfile = sessionData.talentProfile;

      document.getElementById('headerAgencyName').textContent = state.config.agencyName;
      updateBalanceUI(state.user.museBalance);

      if (state.talentProfile) {
        document.getElementById('talentEntryContainer')?.classList.remove('hidden');
      }

      if (state.user.role === 'owner') {
        document.getElementById('ownerEntryContainer')?.classList.remove('hidden');
      }

      if (!state.user.termsAccepted) {
        renderConsentGate();
      } else {
        const startTab = new URLSearchParams(window.location.search).get('tab') || 'discover';
        switchTab(['discover', 'lounge', 'sessions', 'you'].includes(startTab) ? startTab : 'discover');
      }
    } catch (err) {
      showToast(err.message);
      if (grid) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;color:#FCA5A5;">${escapeHtml(err.message)}</div>`;
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    state,
    escapeHtml,
    showToast,
    openSheet,
    closeSheet,
    playGiftOverlay,
    updateBalanceUI,
    switchTab
  };
})();
