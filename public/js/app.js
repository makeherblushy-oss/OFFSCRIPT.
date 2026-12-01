window.AgencyApp = (() => {
  const tg = window.Telegram?.WebApp;
  const state = {
    config: {
      agencyName: 'OFFSCRIPT.',
      currencyName: 'MUSE',
      currencySymbol: '◈',
      activeRulesVersion: 'v1.0'
    },
    user: null,
    talentProfile: null,
    savedTalentIds: [],
    followedTalentIds: [],
    activeTab: 'discover',
    loungeFeed: 'all'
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

  function syncTelegramBackButton() {
    if (!tg?.BackButton) return;
    const sheetOpen = !document.getElementById('sheetBackdrop')?.classList.contains('hidden');
    const giftOpen = !document.getElementById('giftOverlay')?.classList.contains('hidden');
    if (sheetOpen || giftOpen) {
      tg.BackButton.show();
    } else {
      tg.BackButton.hide();
    }
  }

  function openSheet(htmlContent, { dismissible = true } = {}) {
    const backdrop = document.getElementById('sheetBackdrop');
    const content = document.getElementById('sheetContent');
    content.innerHTML = htmlContent;
    backdrop.classList.remove('hidden');
    backdrop.dataset.dismissible = dismissible ? '1' : '0';
    window.OffscriptMotion?.haptic('light');
    syncTelegramBackButton();
  }

  function closeSheet() {
    const backdrop = document.getElementById('sheetBackdrop');
    if (!backdrop) return;
    backdrop.classList.add('hidden');
    document.getElementById('sheetContent').innerHTML = '';
    syncTelegramBackButton();
  }

  function playGiftOverlay(webmUrl, captionText, posterUrl = '') {
    const overlay = document.getElementById('giftOverlay');
    const player = document.getElementById('giftWebmPlayer');
    const fallbackImg = document.getElementById('giftFallbackImg');
    const caption = document.getElementById('giftOverlayCaption');
    const muteBtn = document.getElementById('muteGiftBtn');
    if (!overlay || !player) return;

    caption.textContent = captionText || '';
    if (fallbackImg) {
      fallbackImg.classList.add('hidden');
      fallbackImg.src = posterUrl || '';
    }

    player.classList.remove('hidden');
    player.muted = true;
    if (muteBtn) muteBtn.textContent = '🔇 Unmute';

    player.onerror = () => {
      if (posterUrl && fallbackImg) {
        player.classList.add('hidden');
        fallbackImg.classList.remove('hidden');
      }
    };

    if (webmUrl) {
      player.src = webmUrl;
      player.play().catch(() => {});
    } else if (posterUrl && fallbackImg) {
      player.classList.add('hidden');
      fallbackImg.classList.remove('hidden');
    }

    overlay.classList.remove('hidden');
    window.OffscriptMotion?.haptic('success');
    syncTelegramBackButton();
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
    syncTelegramBackButton();
  }

  function updateBalanceUI(newBalance, newReserved = null) {
    if (state.user) {
      if (typeof newBalance === 'number') state.user.museBalance = newBalance;
      if (typeof newReserved === 'number') state.user.reservedBalance = newReserved;
    }
    const bal = state.user?.museBalance ?? 0;
    const reserved = state.user?.reservedBalance ?? 0;

    const headerBal = document.getElementById('headerBalance');
    const bigBal = document.getElementById('walletBigBalance');
    const resBal = document.getElementById('walletReservedBalance');

    if (headerBal) {
      headerBal.textContent = bal.toLocaleString('id-ID');
      window.OffscriptMotion?.pulseBalance(headerBal);
    }
    if (bigBal) {
      bigBal.textContent = bal.toLocaleString('id-ID');
      window.OffscriptMotion?.pulseBalance(bigBal);
    }
    if (resBal) {
      resBal.textContent = reserved.toLocaleString('id-ID');
    }
  }

  function renderMembershipUI() {
    if (!state.user) return;
    const serialEl = document.getElementById('memberSerialLabel');
    const nameEl = document.getElementById('memberDisplayName');
    const titleEl = document.getElementById('memberTitleBadge');

    if (serialEl && state.user.memberNumber) {
      serialEl.textContent = `NO. ${String(state.user.memberNumber).padStart(6, '0')}`;
    }
    if (nameEl) {
      nameEl.textContent = state.user.firstName || state.user.username || 'Member';
    }
    if (titleEl) {
      titleEl.textContent = state.user.title || 'The Guest';
    }
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab-view').forEach((el) => {
      el.classList.toggle('active', el.id === `view-${tabName}`);
    });
    document.querySelectorAll('.dock-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    window.OffscriptMotion?.haptic('selection');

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
      const qs = state.loungeFeed === 'following' ? '?feed=following' : '';
      const data = await window.AgencyAPI.get(`/api/public/moments${qs}`);
      if (!data.moments || data.moments.length === 0) {
        container.innerHTML = `<div class="empty-state">${
          state.loungeFeed === 'following'
            ? 'Belum ada catatan terbaru dari Cast yang Anda ikuti.'
            : 'Belum ada catatan terbaru di Lounge saat ini.'
        }</div>`;
        return;
      }

      container.innerHTML = data.moments.map((m, idx) => `
        <article class="moment-card" style="animation: cardReveal 0.4s var(--os-ease) ${idx * 50}ms both;">
          <div class="ledger-row" style="margin-bottom:8px;">
            <div data-open-talent="${m.talent_id}" style="cursor:pointer;">
              <strong>${escapeHtml(m.stage_name)}</strong>
              <span class="section-meta" style="margin-left:6px;">· ${escapeHtml(m.collection)}</span>
            </div>
            <span class="section-meta">${new Date(m.created_at).toLocaleDateString('id-ID')}</span>
          </div>
          ${m.media_url ? `
            <img src="${escapeHtml(m.media_url)}" alt="Moment media" style="width:100%;max-height:260px;object-fit:cover;border-radius:12px;margin-bottom:10px;" loading="lazy" />
          ` : ''}
          <p style="font-size:13.5px; color:var(--os-text); white-space:pre-line;">${escapeHtml(m.content)}</p>
          ${m.track_title ? `
            <div class="track-pill">
              <span class="eq-bars"><span></span><span></span><span></span></span>
              <span>${escapeHtml(m.track_title)}${m.track_artist ? ` — ${escapeHtml(m.track_artist)}` : ''}</span>
            </div>
          ` : ''}
          <div class="moment-actions">
            <button class="moment-action-btn ${m.is_liked ? 'active' : ''}" data-react-moment="${m.id}" type="button">
              ♥ <span class="mono-serial">${m.likes_count || 0}</span>
            </button>
            <button class="moment-action-btn ${m.is_bookmarked ? 'active' : ''}" data-save-moment="${m.id}" type="button">
              ${m.is_bookmarked ? '★ Saved' : '☆ Save'}
            </button>
            <button class="moment-action-btn" data-report-moment="${m.id}" type="button" style="margin-left:auto;">
              Report
            </button>
          </div>
        </article>
      `).join('');

      container.querySelectorAll('[data-open-talent]').forEach((el) => {
        el.addEventListener('click', () => {
          window.DiscoverModule?.openTalentDetail?.(Number(el.dataset.openTalent));
        });
      });

      container.querySelectorAll('[data-react-moment]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const res = await window.AgencyAPI.post(`/api/public/moments/${btn.dataset.reactMoment}/react`, {
              reactionType: 'heart'
            });
            btn.classList.toggle('active', res.liked);
            const counter = btn.querySelector('span');
            if (counter) counter.textContent = res.likesCount;
            window.OffscriptMotion?.haptic('light');
          } catch (err) {
            showToast(err.message);
          }
        });
      });

      container.querySelectorAll('[data-save-moment]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const res = await window.AgencyAPI.post('/api/public/bookmarks', {
              targetType: 'moment',
              targetId: Number(btn.dataset.saveMoment)
            });
            btn.classList.toggle('active', res.saved);
            btn.textContent = res.saved ? '★ Saved' : '☆ Save';
          } catch (err) {
            showToast(err.message);
          }
        });
      });

      container.querySelectorAll('[data-report-moment]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openReportSheet('moment', btn.dataset.reportMoment);
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  function openReportSheet(targetType, targetId) {
    openSheet(`
      <span class="eyebrow">CONCIERGE SAFETY & MODERATION</span>
      <h2 class="section-heading" style="margin-bottom:8px;">Laporkan Konten atau Sesi</h2>
      <p class="hero-caption">Setiap laporan ditinjau secara rahasia oleh tim moderasi ${escapeHtml(state.config.agencyName)}.</p>
      <div class="form-stack">
        <select id="reportReasonSelect" class="glass-input">
          <option value="boundary_violation">Pelanggaran Boundaries / Batas OOC</option>
          <option value="nsfw_harassment">Konten Tidak Pantas / Pelecehan</option>
          <option value="no_show_dispute">Kendala Sesi / Keterlambatan</option>
          <option value="spam_impersonation">Spam / Penyamaran Identitas</option>
        </select>
        <textarea id="reportDetailsInput" class="glass-input" rows="3" placeholder="Jelaskan kronologi singkat (opsional)..." maxlength="800"></textarea>
        <button class="btn-glass-primary btn-full" id="submitReportBtn" type="button">Kirim Laporan</button>
      </div>
    `);

    document.getElementById('submitReportBtn')?.addEventListener('click', async () => {
      const reason = document.getElementById('reportReasonSelect').value;
      const details = document.getElementById('reportDetailsInput').value.trim();
      try {
        const res = await window.AgencyAPI.post('/api/public/reports', {
          targetType,
          targetId: String(targetId),
          reason,
          details
        });
        closeSheet();
        showToast(res.message || 'Laporan berhasil dikirim.');
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  function openGuideSheet() {
    openSheet(`
      <span class="eyebrow">MEMBER CONCIERGE GUIDE</span>
      <h2 class="section-heading" style="margin-bottom:8px;">Panduan Reservasi Step-by-Step</h2>
      <p class="hero-caption">Alur lengkap menikmati sesi interaksi terkurasi di ${escapeHtml(state.config.agencyName)}.</p>
      <div class="form-stack" style="font-size:13px; color:var(--os-muted); line-height:1.55;">
        <div class="consent-box" style="display:block;">
          <strong style="color:var(--os-text);">1. Aktivasi Membership & Saldo</strong><br />
          Saldo awal MUSE otomatis aktif saat masuk. Anda dapat menambah saldo melalui tombol <em>Daily Check-in</em> harian atau menukarkan kode promo di tab <em>You</em>.
        </div>
        <div class="consent-box" style="display:block;">
          <strong style="color:var(--os-text);">2. Eksplorasi Katalog atau Chemistry Finder</strong><br />
          Pilih Cast di tab <em>Discover</em> atau gunakan <em>Chemistry Finder</em> untuk mencocokkan gaya bicara, bahasa, dan suasana interaksi yang Anda inginkan.
        </div>
        <div class="consent-box" style="display:block;">
          <strong style="color:var(--os-text);">3. Ajukan Reservasi & Perlindungan Escrow</strong><br />
          Pilih paket durasi pada profil Cast, tulis catatan pembuka singkat, lalu kirim permintaan. Saldo MUSE ditahan sementara di <strong>Escrow</strong> sampai Cast menerima order.
        </div>
        <div class="consent-box" style="display:block;">
          <strong style="color:var(--os-text);">4. Konfirmasi & Tiket Sesi</strong><br />
          Setelah dikonfirmasi, tiket sesi aktif di tab <em>Sessions</em> dan tautan chat langsung terbuka. Jika ditolak atau kedaluwarsa, saldo kembali 100% secara otomatis.
        </div>
        <div class="consent-box" style="display:block;">
          <strong style="color:var(--os-text);">5. Penyelesaian & Apresiasi</strong><br />
          Akhiri sesi di tab <em>Sessions</em> setelah waktu selesai. Anda juga dapat mengirim <em>Animated Gift</em> sebagai bentuk apresiasi sukarela.
        </div>
      </div>
    `);
  }

  function openApplySheet() {
    const tgId = state.user?.telegramId || '(cek di @userinfobot)';
    const tgUser = state.user?.username ? `@${state.user.username}` : '@username';
    const templateText = [
      `FORM PENDAFTARAN CAST — ${state.config.agencyName}`,
      `• Telegram ID   : ${tgId}`,
      `• Username      : ${tgUser}`,
      `• Stage Name    : `,
      `• Koleksi       : NEW WAVE / THE ICONS / WEST END / IT GIRLS`,
      `• Tagline       : (1 kalimat khas karakter Anda)`,
      `• Vibe Tags     : (contoh: Gentleman, Witty, Warm)`,
      `• Gaya Typing   : Semi-Lit / Casual & Banter / Literate`,
      `• Jam Aktif     : (contoh: 19.00 - 23.00 WIB)`
    ].join('\n');

    openSheet(`
      <span class="eyebrow">CAST AUDITION & ONBOARDING</span>
      <h2 class="section-heading" style="margin-bottom:8px;">Pendaftaran Cast ${escapeHtml(state.config.agencyName)}</h2>
      <p class="hero-caption">Bergabunglah sebagai Cast terkurasi dan kelola jadwal, paket durasi, serta profil karakter Anda secara mandiri melalui Talent Studio.</p>
      <div class="form-stack" style="font-size:13px; color:var(--os-muted);">
        <p>• <strong>Kriteria:</strong> Berusia 18+ tahun, memiliki persona orisinal yang konsisten, komunikatif, serta menghormati <em>boundaries</em> & ketepatan jadwal.</p>
        <pre id="castApplyTemplate" style="background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.1); border-radius:12px; padding:12px; font-family:'IBM Plex Mono',monospace; font-size:11.5px; color:var(--os-text); white-space:pre-wrap; overflow-x:auto;">${escapeHtml(templateText)}</pre>
        <button class="btn-glass-primary btn-full" id="copyApplyTemplateBtn" type="button">📋 Salin Format Pendaftaran</button>
      </div>
    `);

    document.getElementById('copyApplyTemplateBtn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(templateText);
        showToast('Format pendaftaran berhasil disalin. Silakan kirim ke Concierge / Owner.');
      } catch {
        showToast('Silakan salin teks formulir di atas secara manual.');
      }
    });
  }

  function openRulesSheet() {
    openSheet(`
      <span class="eyebrow">HOUSE RULES (${escapeHtml(state.config.activeRulesVersion)})</span>
      <h2 class="section-heading" style="margin-bottom:10px;">Etika & Perlindungan Club</h2>
      <div class="form-stack" style="font-size:13px; color:var(--os-muted); line-height:1.55;">
        <p>• <strong>Fictional & Consensual:</strong> Seluruh interaksi berlangsung dalam konteks roleplay fiktif atas persetujuan bersama.</p>
        <p>• <strong>Time-Bound Session:</strong> Reservasi adalah kontrak sesi berdurasi terbatas, bukan kepemilikan atas Cast.</p>
        <p>• <strong>Zero Tolerance:</strong> Dilarang konten eksplisit (NSFW), pelecehan, doxing, atau pemaksaan kontak di luar karakter (OOC).</p>
        <p>• <strong>Escrow Protection:</strong> Saldo MUSE ditahan aman di escrow selama proses reservasi dan otomatis kembali jika order ditolak atau kedaluwarsa.</p>
        <p>• <strong>Voluntary Gifts:</strong> Animated Gift merupakan bentuk apresiasi sukarela dan tidak mengikat kewajiban tambahan.</p>
      </div>
    `);
  }

  function renderConsentGate() {
    openSheet(`
      <span class="eyebrow">HOUSE RULES (${escapeHtml(state.config.activeRulesVersion)})</span>
      <h2 class="section-heading" style="margin-bottom:8px;">Selamat datang di ${escapeHtml(state.config.agencyName)}</h2>
      <p class="hero-caption">
        Seluruh layanan agensi berlangsung dalam ruang interaksi fiktif yang terkurasi. Reservasi bersifat terbatas waktu dengan perlindungan boundaries bagi kedua belah pihak.
      </p>
      <label class="consent-box">
        <input type="checkbox" id="chkTerms" />
        <span>Saya menyetujui <strong>House Rules</strong> (tanpa NSFW, doxing, pelecehan, atau pemaksaan informasi OOC).</span>
      </label>
      <label class="consent-box">
        <input type="checkbox" id="chkAdult" />
        <span>Saya menyatakan berusia <strong>18 tahun ke atas</strong> (diperlukan untuk akses sesi privat & apresiasi gift).</span>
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

  function bindConnectivityEvents() {
    const banner = document.getElementById('offlineBanner');
    if (!banner) return;
    window.addEventListener('offline', () => banner.classList.remove('hidden'));
    window.addEventListener('online', () => {
      banner.classList.add('hidden');
      showToast('Koneksi kembali terhubung.');
    });
  }

  async function init() {
    if (tg) {
      tg.ready();
      tg.expand();
      tg.setHeaderColor?.('#101012');
      tg.setBackgroundColor?.('#101012');
      tg.BackButton?.onClick?.(() => {
        if (!document.getElementById('giftOverlay')?.classList.contains('hidden')) {
          closeGiftOverlay();
        } else if (document.getElementById('sheetBackdrop')?.dataset.dismissible === '1') {
          closeSheet();
        }
      });
    }

    bindGlassEffects();
    bindConnectivityEvents();

    document.querySelectorAll('.dock-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('#loungeFeedTabs .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#loungeFeedTabs .pill').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        state.loungeFeed = btn.dataset.feed || 'all';
        loadMoments();
      });
    });

    document.getElementById('headerWalletBtn')?.addEventListener('click', () => switchTab('you'));
    document.getElementById('openGuideBtn')?.addEventListener('click', openGuideSheet);
    document.getElementById('openApplyBtn')?.addEventListener('click', openApplySheet);
    document.getElementById('openRulesBtn')?.addEventListener('click', openRulesSheet);
    document.getElementById('closeGiftOverlayBtn')?.addEventListener('click', closeGiftOverlay);

    document.getElementById('replayGiftBtn')?.addEventListener('click', () => {
      const player = document.getElementById('giftWebmPlayer');
      if (player && player.src) {
        player.currentTime = 0;
        player.play().catch(() => {});
      }
    });

    document.getElementById('muteGiftBtn')?.addEventListener('click', (e) => {
      const player = document.getElementById('giftWebmPlayer');
      if (!player) return;
      player.muted = !player.muted;
      e.currentTarget.textContent = player.muted ? '🔇 Unmute' : '🔊 Mute';
    });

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
      state.savedTalentIds = sessionData.savedTalentIds || [];
      state.followedTalentIds = sessionData.followedTalentIds || [];

      if (state.user.preferences?.reduceMotion) {
        window.OffscriptMotion?.applyPreference(true);
      }

      document.getElementById('headerAgencyName').textContent = state.config.agencyName;
      updateBalanceUI(state.user.museBalance, state.user.reservedBalance || 0);
      renderMembershipUI();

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
    switchTab,
    loadMoments,
    openReportSheet,
    openGuideSheet,
    openApplySheet
  };
})();
