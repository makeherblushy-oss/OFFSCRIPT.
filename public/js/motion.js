window.OffscriptMotion = (() => {
  const tg = window.Telegram?.WebApp;

  function applyPreference(reduceMotion) {
    document.documentElement.dataset.motion = reduceMotion ? 'off' : 'on';
  }

  function haptic(type = 'light') {
    if (document.documentElement.dataset.motion === 'off') return;
    try {
      if (['success', 'warning', 'error'].includes(type)) {
        tg?.HapticFeedback?.notificationOccurred?.(type);
      } else if (type === 'selection') {
        tg?.HapticFeedback?.selectionChanged?.();
      } else {
        tg?.HapticFeedback?.impactOccurred?.(type);
      }
    } catch {
      // Ignore on unsupported clients
    }
  }

  function pulseBalance(el) {
    if (!el || document.documentElement.dataset.motion === 'off') return;
    el.classList.remove('os-balance-updated');
    void el.offsetWidth;
    el.classList.add('os-balance-updated');
  }

  return {
    applyPreference,
    haptic,
    pulseBalance
  };
})();
