<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
  <title>OFFSCRIPT. — Curated RP Companion Club</title>
  <script src="https://telegram.org/js/telegram-web-app.js"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Playfair+Display:ital,wght@0,600;0,700;1,500&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/css/tokens.css?v=3" />
  <link rel="stylesheet" href="/css/layout.css?v=3" />
  <link rel="stylesheet" href="/css/components.css?v=3" />
</head>
<body>
  <div class="ambient-bg" aria-hidden="true">
    <div class="orb orb-rose"></div>
    <div class="orb orb-gold"></div>
    <div class="orb orb-indigo"></div>
  </div>

  <!-- Top Editorial Header -->
  <header class="glass-header">
    <div class="brand-block">
      <span class="brand-title" id="headerAgencyName">OFFSCRIPT.</span>
      <span class="brand-sub">THE PRIVATE SOCIAL CLUB</span>
    </div>
    <button class="wallet-pill" id="headerWalletBtn" type="button">
      <span class="wallet-symbol">◈</span>
      <span id="headerBalance">0</span>
    </button>
  </header>

  <!-- Main Viewport -->
  <main class="app-container" id="appMain">
    <!-- TAB 1: DISCOVER -->
    <section class="tab-view active" id="view-discover">
      <div class="hero-glass-card">
        <span class="eyebrow">CURATED COMPANIONSHIP</span>
        <h1 class="editorial-headline">Good company.<br /><em>Better stories.</em></h1>
        <p class="hero-caption">Temukan partner roleplay berdasarkan karakter, gaya ketik, dan chemistry.</p>
        <div class="hero-actions">
          <button class="btn-glass-primary" id="openChemistryBtn" type="button">✦ Chemistry Finder</button>
          <button class="btn-glass-ghost" id="filterAvailableBtn" type="button">● Available Now</button>
        </div>
      </div>

      <div class="collection-pills" id="collectionFilters">
        <button class="pill active" data-collection="ALL">All Cast</button>
        <button class="pill" data-collection="NEW WAVE">New Wave</button>
        <button class="pill" data-collection="THE ICONS">The Icons</button>
        <button class="pill" data-collection="WEST END">West End</button>
        <button class="pill" data-collection="IT GIRLS">It Girls</button>
        <button class="pill" data-collection="OFF SCRIPT">Off Script</button>
      </div>

      <div class="section-row">
        <h2 class="section-heading">The Spotlight</h2>
        <span class="section-meta" id="talentCountLabel">0 Cast</span>
      </div>

      <div class="talent-grid" id="talentGrid"></div>
    </section>

    <!-- TAB 2: LOUNGE -->
    <section class="tab-view" id="view-lounge">
      <div class="section-row">
        <h2 class="section-heading">Moments & Notes</h2>
        <span class="section-meta">Live Club Feed</span>
      </div>
      <div class="moments-list" id="momentsList"></div>
    </section>

    <!-- TAB 3: SESSIONS -->
    <section class="tab-view" id="view-sessions">
      <div class="section-row">
        <h2 class="section-heading">Contracts & Tickets</h2>
        <span class="section-meta">Active & Archive</span>
      </div>
      <div class="bookings-list" id="bookingsList"></div>
    </section>

    <!-- TAB 4: YOU -->
    <section class="tab-view" id="view-you">
      <div class="wallet-hero-card">
        <span class="eyebrow">PERSONAL WALLET</span>
        <div class="wallet-big-balance">
          <span id="walletBigBalance">0</span>
          <small>MUSE CREDITS ◈</small>
        </div>
        <div class="wallet-action-row">
          <button class="btn-glass-primary" id="claimDailyBtn" type="button">✦ Daily Check-in (+10 ◈)</button>
        </div>
        <div class="promo-redeem-box">
          <input type="text" id="promoCodeInput" placeholder="Masukkan kode promo..." maxlength="32" />
          <button class="btn-glass-ghost" id="redeemPromoBtn" type="button">Redeem</button>
        </div>
      </div>

      <div id="ownerEntryContainer" class="hidden">
        <button class="btn-owner-banner" id="openOwnerPanelBtn" type="button">
          ⚡ Buka Owner Control Studio (CRUD Talent, Gift .webm & Promo)
        </button>
      </div>

      <div class="section-row">
        <h2 class="section-heading">Ledger History</h2>
      </div>
      <div class="ledger-list" id="ledgerList"></div>
    </section>
  </main>

  <!-- Floating iOS 26 Liquid Glass Pill Dock -->
  <nav class="glass-dock" aria-label="Main Navigation">
    <button class="dock-item active" data-tab="discover" type="button">
      <span class="dock-icon">✦</span>
      <span class="dock-label">Discover</span>
    </button>
    <button class="dock-item" data-tab="lounge" type="button">
      <span class="dock-icon">◈</span>
      <span class="dock-label">Lounge</span>
    </button>
    <button class="dock-item" data-tab="sessions" type="button">
      <span class="dock-icon">❖</span>
      <span class="dock-label">Sessions</span>
    </button>
    <button class="dock-item" data-tab="you" type="button">
      <span class="dock-icon">◉</span>
      <span class="dock-label">You</span>
    </button>
  </nav>

  <!-- Bottom Sheet & Modals Container -->
  <div class="sheet-backdrop hidden" id="sheetBackdrop">
    <div class="liquid-sheet" id="sheetContent"></div>
  </div>

  <!-- Full-Screen .webm Gift Overlay -->
  <div class="gift-overlay hidden" id="giftOverlay">
    <video id="giftWebmPlayer" autoplay loop muted playsinline></video>
    <div class="gift-overlay-caption" id="giftOverlayCaption"></div>
    <button class="btn-glass-ghost" id="closeGiftOverlayBtn" type="button">Tutup Animasi</button>
  </div>

  <!-- Toast Notification -->
  <div class="glass-toast hidden" id="glassToast"></div>

  <script>
    window.addEventListener('error', function (e) {
      var box = document.getElementById('talentGrid');
      if (box) {
        box.innerHTML = '<div class="empty-state" style="grid-column:1/-1;color:#FCA5A5;">JS Error: ' + e.message + ' (' + (e.filename || '').split('/').pop() + ':' + e.lineno + ')</div>';
      }
    });
  </script>
  <script src="/js/api.js?v=3"></script>
  <script src="/js/app.js?v=3"></script>
  <script src="/js/discover.js?v=3"></script>
  <script src="/js/session.js?v=3"></script>
  <script src="/js/wallet.js?v=3"></script>
  <script src="/js/ownerPanel.js?v=3"></script>
</body>
</html>
