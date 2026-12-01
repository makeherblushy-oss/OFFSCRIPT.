window.TalentPanelModule = (() => {
  const { escapeHtml, showToast, openSheet } = window.AgencyApp;

  let activeSection = 'inbox';

  function renderShell(talent, bodyHtml, pendingCount = 0) {
    const status = String(talent?.availability || talent?.status || 'rest').toLowerCase();
    const statusLabelMap = {
      available: '● AVAILABLE',
      scheduled: '◐ SCHEDULED',
      rest: '○ REST MODE',
      away: '◌ AWAY'
    };

    openSheet(`
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <span class="eyebrow">TALENT SELF-SERVICE STUDIO</span>
        <span class="status-badge">${statusLabelMap[status] || status.toUpperCase()}</span>
      </div>
      <h2 class="section-heading" style="margin-bottom:4px;">${escapeHtml(talent?.stage_name || 'Talent Studio')}</h2>
      <p class="hero-caption" style="margin-bottom:12px;">Kelola reservasi masuk, status ketersediaan, profil karakter, paket sesi & Lounge Moments.</p>

      <div class="collection-pills" style="margin-bottom:12px;">
        <button type="button" class="pill talent-status-btn ${status === 'available' ? 'active' : ''}" data-status="available">● Available</button>
        <button type="button" class="pill talent-status-btn ${status === 'scheduled' ? 'active' : ''}" data-status="scheduled">◐ Scheduled</button>
        <button type="button" class="pill talent-status-btn ${status === 'rest' ? 'active' : ''}" data-status="rest">○ Rest Mode</button>
      </div>

      <div class="collection-pills" id="talentStudioTabs" style="margin-bottom:14px;">
        <button type="button" class="pill ${activeSection === 'inbox' ? 'active' : ''}" data-sec="inbox">
          ✉ Inbox${pendingCount > 0 ? ` (${pendingCount})` : ''}
        </button>
        <button type="button" class="pill ${activeSection === 'profile' ? 'active' : ''}" data-sec="profile">✦ Profil & Bio</button>
        <button type="button" class="pill ${activeSection === 'packages' ? 'active' : ''}" data-sec="packages">❖ Paket Sesi</button>
        <button type="button" class="pill ${activeSection === 'moments' ? 'active' : ''}" data-sec="moments">♪ Post Moment</button>
      </div>

      <div id="talentStudioBody">${bodyHtml}</div>
    `);

    document.querySelectorAll('.talent-status-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const nextAvail = btn.dataset.status;
          const res = await window.AgencyAPI.patch('/api/talent/profile', {
            availability: nextAvail
          });
          const updatedAvail = res.talent?.availability || nextAvail;
          if (window.AgencyApp.state.talentProfile) {
            window.AgencyApp.state.talentProfile.availability = updatedAvail;
          }
          showToast(`Status diubah ke ${updatedAvail.toUpperCase()}`);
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
      const incoming = data.incomingRequests || [];

      if (!talent) {
        openSheet('<div class="empty-state">Akun Telegram kamu belum tertaut dengan profil talent mana pun.</div>');
        return;
      }

      window.AgencyApp.state.talentProfile = talent;

      if (activeSection === 'inbox') {
        const inboxHtml = incoming.length === 0
          ? '<div class="empty-state">Belum ada permintaan reservasi yang menunggu konfirmasi.</div>'
          : incoming.map((reqItem) => {
              const pkgName = reqItem.package_snapshot?.name || 'Session Package';
              return `
                <div class="session-ticket" style="margin-bottom:10px;">
                  <div class="ticket-header">
                    <span class="ticket-code">${escapeHtml(reqItem.contract_code)}</span>
                    <span class="mono-serial" style="color:var(--accent-gold);">${Number(reqItem.price).toLocaleString('id-ID')} ◈</span>
                  </div>
                  <div style="font-size:13px; margin-bottom:6px;">
                    <strong>${escapeHtml(reqItem.client_name || 'Guest')}</strong> · ${escapeHtml(pkgName)} (${reqItem.duration_minutes} menit)
                  </div>
                  ${reqItem.client_notes ? `<p style="font-size:12px; color:var(--os-muted); margin-bottom:10px;">"${escapeHtml(reqItem.client_notes)}"</p>` : ''}
                  <div class="hero-actions">
                    <button type="button" class="btn-glass-primary tp-respond-btn" data-id="${reqItem.id}" data-act="accept">✓ Terima</button>
                    <button type="button" class="btn-danger-ghost tp-respond-btn" data-id="${reqItem.id}" data-act="decline">✕ Tolak</button>
                  </div>
                </div>
              `;
            }).join('');

        renderShell(talent, inboxHtml, incoming.length);

        document.querySelectorAll('.tp-respond-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              const action = btn.dataset.act;
              const idempotencyKey = window.AgencyAPI.createIdempotencyKey(`talent_${action}`);
              const res = await window.AgencyAPI.post(
                `/api/talent/bookings/${btn.dataset.id}/respond`,
                { action },
                { idempotencyKey }
              );
              showToast(res.message || 'Respons reservasi tersimpan.');
              openTalentStudio();
            } catch (err) {
              btn.disabled = false;
              showToast(err.message);
            }
          });
        });
        return;
      }

      if (activeSection === 'profile') {
        const vibesStr = Array.isArray(talent.vibe_tags) ? talent.vibe_tags.join(', ') : '';
        renderShell(talent, `
          <form id="talentEditProfileForm" class="form-stack">
            <input type="text" id="tpStageName" class="glass-input" value="${escapeHtml(talent.stage_name)}" placeholder="Stage Name" required />
            <input type="text" id="tpTagline" class="glass-input" value="${escapeHtml(talent.tagline || '')}" placeholder="Tagline singkat..." required />
            <textarea id="tpBio" class="glass-input" rows="3" placeholder="Bio, gaya ketik & boundaries...">${escapeHtml(talent.bio || '')}</textarea>
            <input type="text" id="tpChatPreview" class="glass-input" value="${escapeHtml(talent.chat_preview || '')}" placeholder="Contoh sapaan chat preview..." />
            <input type="text" id="tpActiveHours" class="glass-input" value="${escapeHtml(talent.active_hours || '19:00 - 01:00 WIB')}" placeholder="Jam aktif (misal: 20:00 - 01:00 WIB)" />
            <input type="text" id="tpVibes" class="glass-input" value="${escapeHtml(vibesStr)}" placeholder="Vibe tags (pisahkan koma)" />
            <label class="section-meta">Ganti Foto Avatar (opsional):</label>
            <input type="file" id="tpAvatarFile" accept="image/*" class="glass-input" />
            <button type="submit" id="tpSaveBtn" class="btn-glass-primary btn-full">Simpan Perubahan Profil</button>
          </form>
        `, incoming.length);

        document.getElementById('talentEditProfileForm')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const btn = document.getElementById('tpSaveBtn');
          btn.disabled = true;
          btn.textContent = 'Menyimpan...';

          try {
            let photos = Array.isArray(talent.photos) ? [...talent.photos] : [];
            const fileInput = document.getElementById('tpAvatarFile');
            if (fileInput?.files?.length > 0) {
              const uploaded = await window.AgencyAPI.uploadFile(fileInput.files[0], '/api/talent/upload');
              if (uploaded.url) photos[0] = uploaded.url;
            }

            const vibeTags = document.getElementById('tpVibes').value
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);

            await window.AgencyAPI.patch('/api/talent/profile', {
              stageName: document.getElementById('tpStageName').value.trim(),
              tagline: document.getElementById('tpTagline').value.trim(),
              bio: document.getElementById('tpBio').value.trim(),
              chatPreview: document.getElementById('tpChatPreview').value.trim(),
              activeHours: document.getElementById('tpActiveHours').value.trim(),
              vibeTags,
              photos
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
          : packages.map((p) => {
              const pkgName = p.name || p.title || 'Session Package';
              return `
                <div class="package-item">
                  <div>
                    <strong style="font-size:13px;">${escapeHtml(pkgName)}</strong>
                    <div class="section-meta">${Number(p.duration_minutes)} Menit · <span class="mono-serial">${Number(p.price_muse).toLocaleString('id-ID')} ◈</span></div>
                  </div>
                  <button type="button" class="btn-danger-ghost tp-del-pkg" data-id="${p.id}" style="padding:6px 10px; font-size:11px;">Nonaktifkan</button>
                </div>
              `;
            }).join('');

        renderShell(talent, `
          <div style="margin-bottom:14px;">${listHtml}</div>
          <h3 class="section-heading" style="font-size:15px; margin-bottom:8px;">+ Tambah Paket Sesi Baru</h3>
          <form id="tpAddPkgForm" class="form-stack">
            <input type="text" id="tpPkgTitle" class="glass-input" placeholder="Nama Paket (contoh: Late Night Talk · 45 Menit)" required />
            <input type="number" id="tpPkgDur" class="glass-input" value="45" min="15" max="240" placeholder="Durasi (menit)" required />
            <input type="number" id="tpPkgPrice" class="glass-input" value="50" min="10" placeholder="Harga (MUSE)" required />
            <button type="submit" class="btn-glass-primary btn-full">Tambah Paket</button>
          </form>
        `, incoming.length);

        document.querySelectorAll('.tp-del-pkg').forEach((btn) => {
          btn.addEventListener('click', async () => {
            try {
              await window.AgencyAPI.del(`/api/talent/packages/${btn.dataset.id}`);
              showToast('Paket dinonaktifkan.');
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
              name: document.getElementById('tpPkgTitle').value.trim(),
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
        `, incoming.length);

        document.getElementById('tpMomentForm')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            await window.AgencyAPI.post('/api/talent/moments', {
              content: document.getElementById('tpMomentContent').value.trim(),
              trackTitle: document.getElementById('tpMomentTrack').value.trim() || null
            });
            showToast('Moment berhasil dipublikasikan!');
            e.target.reset();
            window.AgencyApp.loadMoments?.();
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
