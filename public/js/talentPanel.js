window.TalentPanelModule = (() => {
  const { escapeHtml, showToast, openSheet } = window.AgencyApp;

  let activeSection = 'profile';

  async function uploadTalentAvatar(file) {
    const formData = new FormData();
    formData.append('file', file);

    const initData = window.Telegram?.WebApp?.initData || '';
    const res = await fetch('/api/owner/upload', {
      method: 'POST',
      headers: { 'x-telegram-init-data': initData },
      body: formData
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.message || 'Gagal mengunggah foto avatar.');
    }
    return data.url;
  }

  function renderShell(talent, bodyHtml) {
    const status = String(talent?.status || 'offline').toLowerCase();

    openSheet(`
      <span class="eyebrow">TALENT SELF-SERVICE STUDIO</span>
      <h2 class="section-heading" style="margin-bottom:4px;">${escapeHtml(talent?.stage_name || 'Talent Studio')}</h2>
      <p class="hero-caption" style="margin-bottom:12px;">Kelola status online, profil karakter, paket sesi & Lounge Moments kamu sendiri.</p>

      <div class="collection-pills" style="margin-bottom:14px;">
        <button type="button" class="pill talent-status-btn ${status === 'available' ? 'active' : ''}" data-status="available">● Available</button>
        <button type="button" class="pill talent-status-btn ${status === 'busy' ? 'active' : ''}" data-status="busy">◐ Busy</button>
        <button type="button" class="pill talent-status-btn ${status === 'offline' ? 'active' : ''}" data-status="offline">○ Offline</button>
      </div>

      <div class="collection-pills" id="talentStudioTabs" style="margin-bottom:14px;">
        <button type="button" class="pill ${activeSection === 'profile' ? 'active' : ''}" data-sec="profile">✦ Profil & Bio</button>
        <button type="button" class="pill ${activeSection === 'packages' ? 'active' : ''}" data-sec="packages">❖ Paket Sesi</button>
        <button type="button" class="pill ${activeSection === 'moments' ? 'active' : ''}" data-sec="moments">♪ Post Moment</button>
      </div>

      <div id="talentStudioBody">${bodyHtml}</div>
    `);

    document.querySelectorAll('.talent-status-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await window.AgencyAPI.patch('/api/talent/status', {
            status: btn.dataset.status
          });
          if (window.AgencyApp.state.talentProfile) {
            window.AgencyApp.state.talentProfile.status = res.talent.status;
          }
          showToast(`Status diubah ke ${res.talent.status.toUpperCase()}`);
          window.DiscoverModule?.loadTalents();
          openTalentStudio();
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    document.querySelectorAll('#talentStudioTabs .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSection = btn.dataset.sec;
        openTalentStudio();
      });
    });
  }

  async function openTalentStudio() {
    openSheet('<div class="skeleton-row"></div><div class="skeleton-row" style="margin-top:10px;"></div>');

    try {
      const data = await window.AgencyAPI.get('/api/talent/me');
      const talent = data.talent;
      const packages = data.packages || [];

      if (!talent) {
        openSheet('<div class="empty-state">Akun Telegram kamu belum tertaut dengan profil talent mana pun.</div>');
        return;
      }

      window.AgencyApp.state.talentProfile = talent;

      if (activeSection === 'profile') {
        const vibesStr = Array.isArray(talent.vibe_tags) ? talent.vibe_tags.join(', ') : '';
        renderShell(talent, `
          <form id="talentEditProfileForm" class="form-stack">
            <input type="text" id="tpStageName" class="glass-input" value="${escapeHtml(talent.stage_name)}" placeholder="Stage Name" required />
            <input type="text" id="tpTagline" class="glass-input" value="${escapeHtml(talent.tagline || '')}" placeholder="Tagline singkat..." required />
            <textarea id="tpBio" class="glass-input" rows="3" placeholder="Bio, gaya ketik & boundaries...">${escapeHtml(talent.bio || '')}</textarea>
            <input type="text" id="tpVibes" class="glass-input" value="${escapeHtml(vibesStr)}" placeholder="Vibe tags (pisahkan koma)" />
            <input type="number" id="tpPrice" class="glass-input" value="${Number(talent.starting_price_muse || 50)}" min="1" placeholder="Harga mulai (MUSE)" required />
            <label class="section-meta">Ganti Foto Avatar (opsional):</label>
            <input type="file" id="tpAvatarFile" accept="image/*" class="glass-input" />
            <button type="submit" id="tpSaveBtn" class="btn-glass-primary btn-full">Simpan Perubahan Profil</button>
          </form>
        `);

        document.getElementById('talentEditProfileForm')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const btn = document.getElementById('tpSaveBtn');
          btn.disabled = true;
          btn.textContent = 'Menyimpan...';

          try {
            let avatarUrl = talent.avatar_url || '';
            const fileInput = document.getElementById('tpAvatarFile');
            if (fileInput?.files?.length > 0) {
              avatarUrl = await uploadTalentAvatar(fileInput.files[0]);
            }

            const vibeTags = document.getElementById('tpVibes').value
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);

            await window.AgencyAPI.patch('/api/talent/profile', {
              stageName: document.getElementById('tpStageName').value.trim(),
              tagline: document.getElementById('tpTagline').value.trim(),
              bio: document.getElementById('tpBio').value.trim(),
              vibeTags,
              startingPriceMuse: Number(document.getElementById('tpPrice').value || 50),
              avatarUrl
            });

            showToast('Profil talent berhasil diperbarui!');
            window.DiscoverModule?.loadTalents();
            openTalentStudio();
          } catch (err) {
            showToast(err.message);
            btn.disabled = false;
            btn.textContent = 'Simpan Perubahan Profil';
          }
        });
        return;
      }

      if (activeSection === 'packages') {
        const listHtml = packages.length === 0
          ? '<div class="empty-state" style="margin-bottom:12px;">Belum ada paket sesi. Buat paket pertamamu di bawah.</div>'
          : packages.map((p) => `
              <div class="package-item">
                <div>
                  <strong style="font-size:13px;">${escapeHtml(p.title)}</strong>
                  <div class="section-meta">${Number(p.duration_minutes)} Menit · ${Number(p.price_muse).toLocaleString('id-ID')} ◈</div>
                </div>
                <button type="button" class="btn-danger-ghost tp-del-pkg" data-id="${p.id}" style="padding:6px 10px; font-size:11px;">Hapus</button>
              </div>
            `).join('');

        renderShell(talent, `
          <div style="margin-bottom:14px;">${listHtml}</div>
          <h3 class="section-heading" style="font-size:15px; margin-bottom:8px;">+ Tambah Paket Sesi Baru</h3>
          <form id="tpAddPkgForm" class="form-stack">
            <input type="text" id="tpPkgTitle" class="glass-input" placeholder="Nama Paket (contoh: Late Night Talk · 45 Menit)" required />
            <input type="number" id="tpPkgDur" class="glass-input" value="45" min="5" placeholder="Durasi (menit)" required />
            <input type="number" id="tpPkgPrice" class="glass-input" value="50" min="1" placeholder="Harga (MUSE)" required />
            <button type="submit" class="btn-glass-primary btn-full">Tambah Paket</button>
          </form>
        `);

        document.querySelectorAll('.tp-del-pkg').forEach((btn) => {
          btn.addEventListener('click', async () => {
            try {
              await window.AgencyAPI.delete(`/api/talent/packages/${btn.dataset.id}`);
              showToast('Paket dihapus.');
              openTalentStudio();
            } catch (err) {
              showToast(err.message);
            }
          });
        });

        document.getElementById('tpAddPkgForm')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            await window.AgencyAPI.post('/api/talent/packages', {
              title: document.getElementById('tpPkgTitle').value.trim(),
              durationMinutes: Number(document.getElementById('tpPkgDur').value || 45),
              priceMuse: Number(document.getElementById('tpPkgPrice').value || 50)
            });
            showToast('Paket sesi berhasil ditambahkan!');
            openTalentStudio();
          } catch (err) {
            showToast(err.message);
          }
        });
        return;
      }

      if (activeSection === 'moments') {
        renderShell(talent, `
          <form id="tpMomentForm" class="form-stack">
            <textarea id="tpMomentContent" class="glass-input" rows="3" placeholder="Tulis update atau catatan suasana hati untuk Lounge..." required></textarea>
            <input type="text" id="tpMomentTrack" class="glass-input" placeholder="Judul lagu yang disematkan (opsional, misal: Hindia - Cincin)" />
            <button type="submit" class="btn-glass-primary btn-full">Publikasikan ke Lounge</button>
          </form>
        `);

        document.getElementById('tpMomentForm')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            await window.AgencyAPI.post('/api/talent/moments', {
              content: document.getElementById('tpMomentContent').value.trim(),
              trackTitle: document.getElementById('tpMomentTrack').value.trim() || null
            });
            showToast('Moment berhasil dipublikasikan!');
            e.target.reset();
          } catch (err) {
            showToast(err.message);
          }
        });
      }
    } catch (err) {
      openSheet(`<div class="empty-state">${escapeHtml(err.message)}</div>`);
    }
  }

  function bindTalentEvents() {
    document.getElementById('openTalentPanelBtn')?.addEventListener('click', openTalentStudio);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindTalentEvents);
  } else {
    bindTalentEvents();
  }

  return { openTalentStudio };
})();
