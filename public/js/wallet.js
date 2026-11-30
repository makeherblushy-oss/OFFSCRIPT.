window.WalletModule = (() => {
  const { escapeHtml, showToast, openSheet, closeSheet, playGiftOverlay, updateBalanceUI } = window.AgencyApp;

  let cachedTransactions = [];
  let ledgerFilter = 'all';

  const TX_LABELS = {
    welcome_bonus: 'Welcome Bonus Member',
    daily_claim: 'Daily Check-in Reward',
    daily_checkin: 'Daily Check-in Reward',
    promo_redeem: 'Redeem Kode Promo',
    escrow_hold: 'Escrow Reservasi Sesi',
    booking_hold: 'Escrow Booking Sesi',
    escrow_release: 'Pengembalian Escrow',
    booking_refund: 'Refund Sesi Dibatalkan',
    booking_settlement: 'Settlement Sesi Talent',
    booking_payout: 'Payout Sesi Talent',
    gift_sent: 'Kirim Animated Gift',
    gift_received: 'Terima Animated Gift',
    owner_adjustment: 'Penyesuaian Saldo Admin',
    owner_adjust: 'Penyesuaian Saldo Admin'
  };

  function renderLedgerList() {
    const ledgerEl = document.getElementById('ledgerList');
    if (!ledgerEl) return;

    const items = ledgerFilter === 'all'
      ? cachedTransactions
      : cachedTransactions.filter((tx) => tx.tx_type === ledgerFilter);

    if (items.length === 0) {
      ledgerEl.innerHTML = '<div class="empty-state">Belum ada riwayat transaksi MUSE Credits pada kategori ini.</div>';
      return;
    }

    ledgerEl.innerHTML = items.map((tx, idx) => {
      const isPlus = Number(tx.amount) >= 0;
      const label = tx.description || TX_LABELS[tx.tx_type] || tx.tx_type;
      const dateStr = tx.created_at
        ? new Date(tx.created_at).toLocaleString('id-ID', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit'
          })
        : '';

      return `
        <div class="ledger-item" style="animation: cardReveal 0.35s var(--os-ease) ${idx * 40}ms both;">
          <div class="ledger-row">
            <div>
              <div style="font-size:13px; font-weight:600; color:var(--os-text);">${escapeHtml(label)}</div>
              <div class="section-meta" style="margin-top:2px;">${escapeHtml(dateStr)}${tx.reference_id ? ` · <span class="mono-serial">${escapeHtml(tx.reference_id)}</span>` : ''}</div>
            </div>
            <div class="${isPlus ? 'amount-plus' : 'amount-minus'}">
              ${isPlus ? '+' : ''}${Number(tx.amount).toLocaleString('id-ID')} ◈
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  async function loadWallet() {
    const ledgerEl = document.getElementById('ledgerList');
    if (ledgerEl) {
      ledgerEl.innerHTML = '<div class="skeleton-row"></div><div class="skeleton-row"></div>';
    }

    try {
      const data = await window.AgencyAPI.get('/api/wallet');
      if (typeof data.balance === 'number') {
        updateBalanceUI(data.balance, typeof data.reservedBalance === 'number' ? data.reservedBalance : null);
      }

      cachedTransactions = data.transactions || data.ledger || [];
      renderLedgerList();
    } catch (err) {
      if (ledgerEl) {
        ledgerEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
      }
    }
  }

  async function openGiftDrawer(talentId, stageName, contractId = null) {
    openSheet(`
      <span class="eyebrow">SEND ANIMATED GIFT</span>
      <h2 class="section-heading" style="margin-bottom:6px;">Apresiasi untuk ${escapeHtml(stageName)}</h2>
      <p class="hero-caption">Pilih hadiah animasi (.webm) untuk dikirim langsung ke talent.</p>
      <div id="giftCatalogContainer" class="gift-grid">
        <div class="skeleton-row"></div>
        <div class="skeleton-row"></div>
      </div>
      <div class="form-stack" style="margin-top:10px;">
        <input type="text" id="giftNoteInput" class="glass-input" placeholder="Tulis pesan singkat (opsional)..." maxlength="120" />
        <label class="consent-box" style="margin-bottom:0;">
          <input type="checkbox" id="giftPublicChk" checked />
          <span>Tampilkan nama saya di Gift Cabinet profil talent</span>
        </label>
        <button type="button" id="confirmSendGiftBtn" class="btn-glass-primary btn-full" disabled>
          Pilih Gift Terlebih Dahulu
        </button>
      </div>
    `);

    let selectedGift = null;

    try {
      const res = await window.AgencyAPI.get('/api/wallet/gifts');
      const gifts = res.gifts || [];
      const container = document.getElementById('giftCatalogContainer');
      const sendBtn = document.getElementById('confirmSendGiftBtn');
      if (!container || !sendBtn) return;

      if (gifts.length === 0) {
        container.innerHTML = '<div class="empty-state" style="grid-column:1/-1;">Katalog gift belum tersedia.</div>';
        return;
      }

      container.innerHTML = gifts.map((g) => `
        <div class="gift-card" data-gift-id="${escapeHtml(g.id)}">
          ${g.webm_url
            ? `<video src="${escapeHtml(g.webm_url)}" poster="${escapeHtml(g.poster_url || '')}" autoplay loop muted playsinline></video>`
            : `<img src="${escapeHtml(g.poster_url || '')}" alt="${escapeHtml(g.name)}" />`
          }
          <div style="font-size:12px; font-weight:600;">${escapeHtml(g.name)}</div>
          <div class="talent-price-tag" style="margin-top:2px;">${Number(g.price_muse).toLocaleString('id-ID')} ◈</div>
        </div>
      `).join('');

      container.querySelectorAll('.gift-card').forEach((card) => {
        card.addEventListener('click', () => {
          container.querySelectorAll('.gift-card').forEach((c) => c.classList.remove('selected'));
          card.classList.add('selected');
          selectedGift = gifts.find((item) => String(item.id) === String(card.dataset.giftId));
          if (selectedGift) {
            sendBtn.disabled = false;
            sendBtn.textContent = `✦ Kirim ${selectedGift.name} (${selectedGift.price_muse} ◈)`;
          }
        });
      });

      sendBtn.addEventListener('click', async () => {
        if (!selectedGift) return;
        sendBtn.disabled = true;
        sendBtn.textContent = 'Mengirim Gift...';

        try {
          const message = document.getElementById('giftNoteInput')?.value?.trim() || '';
          const isPublic = Boolean(document.getElementById('giftPublicChk')?.checked);
          const idempotencyKey = window.AgencyAPI.createIdempotencyKey('gift');

          const result = await window.AgencyAPI.post(
            '/api/wallet/gifts/send',
            {
              talentId,
              giftId: selectedGift.id,
              contractId,
              message,
              isPublic
            },
            { idempotencyKey }
          );

          if (typeof result.balance === 'number') {
            updateBalanceUI(result.balance);
          }

          const giftToPlay = selectedGift;
          closeSheet();
          playGiftOverlay(
            giftToPlay.webm_url,
            `${giftToPlay.name} terkirim untuk ${stageName}!`,
            giftToPlay.poster_url || ''
          );
          if (window.AgencyApp.state.activeTab === 'you') {
            loadWallet();
          }
        } catch (err) {
          showToast(err.message);
          sendBtn.disabled = false;
          sendBtn.textContent = `✦ Kirim ${selectedGift.name} (${selectedGift.price_muse} ◈)`;
        }
      });
    } catch (err) {
      const container = document.getElementById('giftCatalogContainer');
      if (container) {
        container.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${escapeHtml(err.message)}</div>`;
      }
    }
  }

  function bindWalletEvents() {
    document.getElementById('claimDailyBtn')?.addEventListener('click', async () => {
      const btn = document.getElementById('claimDailyBtn');
      if (btn) btn.disabled = true;
      try {
        const res = await window.AgencyAPI.post('/api/wallet/daily-claim');
        updateBalanceUI(res.balance);
        showToast(res.message || 'Daily check-in berhasil diklaim!');
        loadWallet();
      } catch (err) {
        showToast(err.message);
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById('redeemPromoBtn')?.addEventListener('click', async () => {
      const input = document.getElementById('promoCodeInput');
      const code = input?.value?.trim() || '';
      if (!code) {
        showToast('Masukkan kode promo terlebih dahulu.');
        return;
      }
      try {
        const res = await window.AgencyAPI.post('/api/wallet/redeem', { code });
        if (input) input.value = '';
        updateBalanceUI(res.balance);
        showToast(res.message || 'Kode promo berhasil ditukar!');
        loadWallet();
      } catch (err) {
        showToast(err.message);
      }
    });

    document.getElementById('ledgerFilterSelect')?.addEventListener('change', (e) => {
      ledgerFilter = e.target.value;
      renderLedgerList();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindWalletEvents);
  } else {
    bindWalletEvents();
  }

  return {
    loadWallet,
    openGiftDrawer
  };
})();
