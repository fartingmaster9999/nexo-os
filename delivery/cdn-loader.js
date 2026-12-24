/* Loads NexoOS from the CDN, or from this server if the CDN is slow, blocked or altered. */
(() => {
  const { base, entry, entryIntegrity, css, cssIntegrity } = document.currentScript.dataset;
  const TIMEOUT = 8000;
  let settled = false;

  const load = (from) => new Promise((resolve, reject) => {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = from + css;
    style.integrity = cssIntegrity;
    style.crossOrigin = 'anonymous';
    const script = document.createElement('script');
    script.type = 'module';
    script.src = from + entry;
    script.integrity = entryIntegrity;
    script.crossOrigin = 'anonymous';
    const undo = (reason) => { style.remove(); script.remove(); reject(reason); };
    style.onerror = () => undo('stylesheet');
    script.onerror = () => undo('script');
    // Run the app only once its styles are in, so the desktop never flashes unstyled.
    style.onload = () => { if (!settled || from === './') document.head.append(script); };
    script.onload = resolve;
    document.head.append(style);
  });

  const timeout = new Promise((_, reject) => { setTimeout(() => reject('timeout'), TIMEOUT); });
  Promise.race([load(base), timeout]).then(
    () => { settled = true; },
    (reason) => {
      settled = true;
      if (window.__nexoBooted) return;
      console.warn(`NexoOS: CDN unavailable (${reason}); using this server instead.`);
      load('./').catch(() => {
        document.getElementById('boot-status').textContent = 'NexoOS could not be downloaded. Check your connection and reload.';
      });
    },
  );
})();
