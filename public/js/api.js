window.AgencyAPI = (() => {
  const tg = window.Telegram?.WebApp;

  function extractInitData() {
    if (tg?.initData && tg.initData.length > 0) {
      sessionStorage.setItem('tg_init_data', tg.initData);
      return tg.initData;
    }

    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const fromHash = hashParams.get('tgWebAppData');
    if (fromHash) {
      sessionStorage.setItem('tg_init_data', fromHash);
      return fromHash;
    }

    const queryParams = new URLSearchParams(window.location.search);
    const fromQuery = queryParams.get('tgWebAppData');
    if (fromQuery) {
      sessionStorage.setItem('tg_init_data', fromQuery);
      return fromQuery;
    }

    return sessionStorage.getItem('tg_init_data') || '';
  }

  async function request(path, options = {}) {
    const initData = extractInitData();
    const headers = {
      'Content-Type': 'application/json',
      'x-telegram-init-data': initData,
      ...(options.headers || {})
    };

    const response = await fetch(path, {
      ...options,
      headers
    });

    const data = await response.json().catch(() => ({
      ok: false,
      message: `Respon server tidak valid (HTTP ${response.status}).`
    }));

    if (!response.ok || !data.ok) {
      throw new Error(data.message || `Error ${response.status}`);
    }

    return data;
  }

  async function uploadFile(file) {
    const formData = new FormData();
    formData.append('file', file);

    const response = await fetch('/api/owner/upload', {
      method: 'POST',
      headers: {
        'x-telegram-init-data': extractInitData()
      },
      body: formData
    });

    const data = await response.json().catch(() => ({
      ok: false,
      message: 'Gagal mengunggah file.'
    }));

    if (!response.ok || !data.ok) {
      throw new Error(data.message || 'Upload gagal.');
    }

    return data;
  }

  return {
    get: (path) => request(path, { method: 'GET' }),
    post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body || {}) }),
    del: (path) => request(path, { method: 'DELETE' }),
    uploadFile
  };
})();
