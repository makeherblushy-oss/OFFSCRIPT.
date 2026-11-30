window.WalletModule = (() => {
  const { escapeHtml, showToast, openSheet, closeSheet, playGiftOverlay, updateBalanceUI } = window.AgencyApp;

  async function loadWallet() {
    const ledgerList = document.getElementById('ledgerList');
    if (!ledgerList) return;
    ledgerList.innerHTML = '<div class="empty-state">Memuat riwayat transaksi...</div>';

    try {
      const data = await window.AgencyAPI.get('/api/wallet');
      updateBalanceUI(data.balance);

      const history = data.history || [];
      if (!history.length) {
        ledgerList.innerHTML = '<div class="empty-state">Belum ada riwayat transaksi MUSE Credits.</div>';
        return;
      }

      ledgerList.innerHTML = history.map((item) => {
        const isPlus = item.amount > 0;
        const sign = isPlus ? '+' : '';
        return `
          <div class="ledger-item">
            <div class="ledger-row">
              <div>
                <div style="font-size:13px; font-weight:500;">${escapeHtml(item.description || item.tx_type)}</div>
                <div class="section-meta">${new Date(item.created_at).toLocaleString('id-ID')}</div>
              </div>
              <span class="${isPlus ? 'amount-plus' : 'amount-minus'}">${sign}${item.amount} ◈</span>
            </div>
          </div>
        `;
      }).join('');
    } catch (err) {
      ledgerList.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  async function openGiftDrawer(talent) {
    openSheet(`
      <span class="eyebrow">VOLUNTARY APPRECIATION</span>
      <h2 class="section-heading" style="margin-bottom:6px;">Kirim Gift untuk ${escapeHtml(talent.stage_name)}</h2>
      <p class="hero-caption">Gift bersifat sukarela sebagai apresiasi dan tidak menambah kewajiban emosional atau prioritas respons.</p>
      <div id="giftCatalogContainer" class="empty-state">Memuat koleksi gift .webm...</div>
    `);

    try {
      const data = await window.AgencyAPI.get('/api/wallet/gifts');
      const gifts = data.gifts || [];
      const container = document.getElementById('giftCatalogContainer');
      if (!container) return;

      if (!gifts.length) {
        container.innerHTML = 'Owner belum menambahkan koleksi gift .webm saat ini.';
        return;
      }

      container.className = '';
      container.innerHTML = `
        <div class="gift-grid" id="giftChoiceGrid">
          ${gifts.map((g, idx) => `
            <div class="gift-card ${idx === 0 ? 'selected' : ''}" data-gift-id="${g.id}">
              <video src="${escapeHtml(g.webm_url)}" autoplay loop muted playsinline></video>
              <div style="font-weight:600; font-size:13px;">${escapeHtml(g.name)}</div>
              <div class="talent-price-tag">${g.price_muse} ◈</div>
            </div>
          `).join('')}
        </div>
        <div class="form-stack">
          <input class="glass-input" type="text" id="giftNoteInput" maxlength="160" placeholder="Pesan singkat opsional..." />
          <label class="consent-box">
            <input type="checkbox" id="giftPublicChk" checked />
            <span>Tampilkan nama saya sebagai pengirim ke talent</span>
          </label>
          <button class="btn-glass-primary btn-full" id="confirmSendGiftBtn" type="button">🎁 Kirim Gift Sekarang</button>
        </div>
      `;

      let selectedGiftId = gifts[0].id;
      document.querySelectorAll('.gift-card').forEach((card) => {
        card.addEventListener('click', () => {
          document.querySelectorAll('.gift-card').forEach((c) => c.classList.remove('selected'));
          card.classList.add('selected');
          selectedGiftId = Number(card.dataset.giftId);
        });
      });

      document.getElementById('confirmSendGiftBtn').addEventListener('click', async () => {
        const btn = document.getElementById('confirmSendGiftBtn');
        btn.disabled = true;
        btn.textContent = 'Mengirim...';

        try {
          const message = document.getElementById('giftNoteInput').value;
          const isPublic = document.getElementById('giftPublicChk').checked;
          const res = await window.AgencyAPI.post('/api/wallet/gifts/send', {
            giftId: selectedGiftId,
            talentId: talent.id,
            message,
            isPublic
          });

          updateBalanceUI(res.balance);
          closeSheet();
          showToast(res.message);

          if (res.gift?.webm_url) {
            playGiftOverlay(res.gift.webm_url, `${res.gift.name} → ${res.talentName}`);
          }
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
          btn.textContent = '🎁 Kirim Gift Sekarang';
        }
      });
    } catch (err) {
      showToast(err.message);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('claimDailyBtn')?.addEventListener('click', async () => {
      try {
        const res = await window.AgencyAPI.post('/api/wallet/daily');
        updateBalanceUI(res.balance);
        showToast(res.message);
        loadWallet();
      } catch (err) {
        showToast(err.message);
      }
    });

    document.getElementById('redeemPromoBtn')?.addEventListener('click', async () => {
      const input = document.getElementById('promoCodeInput');
      const code = input?.value || '';
      try {
        const res = await window.AgencyAPI.post('/api/wallet/promo', { code });
        input.value = '';
        updateBalanceUI(res.balance);
        showToast(res.message);
        loadWallet();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  return {
    loadWallet,
    openGiftDrawer
  };
})();
