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

  function createIdempotencyKey(prefix = 'req') {
    if (window.crypto?.randomUUID) {
      return `${prefix}_${window.crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  async function request(path, options = {}) {
    const initData = extractInitData();
    const headers = {
      'Content-Type': 'application/json',
      'x-telegram-init-data': initData,
      ...(options.headers || {})
    };

    if (options.idempotencyKey) {
      headers['x-idempotency-key'] = options.idempotencyKey;
    }

    let response;
    try {
      response = await fetch(path, {
        ...options,
        headers
      });
    } catch {
      throw new Error('Koneksi jaringan terputus. Periksa internet Anda.');
    }

    const data = await response.json().catch(() => ({
      ok: false,
      message: `Respon server tidak valid (HTTP ${response.status}).`
    }));

    if (!response.ok || !data.ok) {
      const msg = data.error?.message || data.message || `Error ${response.status}`;
      const err = new Error(msg);
      err.code = data.error?.code || 'API_ERROR';
      err.requestId = data.requestId || null;
      throw err;
    }

    return data;
  }

  async function uploadFile(file, endpoint = '/api/owner/upload') {
    const formData = new FormData();
    formData.append('file', file);

    const response = await fetch(endpoint, {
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
      const msg = data.error?.message || data.message || 'Upload gagal.';
      throw new Error(msg);
    }

    return data;
  }

  return {
    createIdempotencyKey,
    get: (path) => request(path, { method: 'GET' }),
    post: (path, body, opts = {}) =>
      request(path, {
        method: 'POST',
        body: JSON.stringify(body || {}),
        idempotencyKey: opts.idempotencyKey || null
      }),
    patch: (path, body, opts = {}) =>
      request(path, {
        method: 'PATCH',
        body: JSON.stringify(body || {}),
        idempotencyKey: opts.idempotencyKey || null
      }),
    del: (path) => request(path, { method: 'DELETE' }),
    uploadFile
  };
})();
