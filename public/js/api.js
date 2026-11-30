window.AgencyAPI = (() => {
  const tg = window.Telegram?.WebApp;

  function getInitData() {
    return tg?.initData || '';
  }

  async function request(path, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      'x-telegram-init-data': getInitData(),
      ...(options.headers || {})
    };

    const response = await fetch(path, {
      ...options,
      headers
    });

    const data = await response.json().catch(() => ({
      ok: false,
      message: 'Respon server tidak valid.'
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
        'x-telegram-init-data': getInitData()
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
