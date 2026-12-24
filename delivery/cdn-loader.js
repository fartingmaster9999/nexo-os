/**
 * Starts NexoOS from the CDN, or from this server if the CDN is slow, blocked or altered.
 *
 * Code from the CDN is only downloaded at first. It runs once every file has arrived and matched its
 * hash, in a single step. Until then the CDN can be abandoned with nothing to undo, and a reply that
 * comes after that is never executed.
 */
(() => {
  const { base, entry, core, css, cssIntegrity } = document.currentScript.dataset;
  const { integrity } = JSON.parse(document.querySelector('script[type="importmap"]').textContent);
  const here = new URL('./', document.baseURI).href;
  const TIMEOUT = 8000;
  const REMEMBER = 'nexo.integrity';

  const add = (links, rel, url, hash) => new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = rel;
    link.href = url;
    link.integrity = hash;
    link.crossOrigin = 'anonymous';
    link.onload = resolve;
    link.onerror = () => reject(new Error(`could not load ${url}`));
    links.push(link);
    document.head.append(link);
  });
  // Each link holds one verified file, in the module map or as the stylesheet. None of them runs code.
  const collect = (from, links) => Promise.all([
    add(links, 'stylesheet', from + css, cssIntegrity),
    ...core.split(' ').map((file) => add(links, 'modulepreload', from + file, integrity[from === here ? `./${file}` : from + file])),
  ]);

  /**
   * Whether this browser checks import map hashes, which is what protects each module it runs. The
   * probe is a local file listed with the wrong hash: a browser that runs it would run anything.
   * The one console error this causes appears once per browser version.
   */
  const verifiesModules = async () => {
    try { if (localStorage.getItem(REMEMBER) === navigator.userAgent) return true; } catch { /* storage blocked */ }
    const probe = `${here}integrity-probe.js`;
    const refused = await import(probe).then(() => false, () => true);
    // Refused only counts if the file was there to refuse.
    if (!refused || !(await fetch(probe)).ok) return false;
    try { localStorage.setItem(REMEMBER, navigator.userAgent); } catch { /* storage blocked */ }
    return true;
  };

  const fail = (text) => {
    let status = document.getElementById('boot-status');
    if (!status) {
      status = document.createElement('p');
      status.id = 'boot-status';
      status.setAttribute('role', 'status');
      document.body.append(status);
    }
    status.textContent = text;
  };

  const fromCdn = async () => {
    const links = [];
    let timer;
    try {
      if (!document.createElement('link').relList.supports('modulepreload')) throw new Error('this browser cannot preload modules');
      const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), TIMEOUT); });
      const [verified] = await Promise.race([Promise.all([verifiesModules(), collect(base, links)]), deadline]);
      if (!verified) throw new Error('this browser cannot verify modules');
      clearTimeout(timer);
      // Firefox reports a blocked download as loaded, so this can still fail before running anything.
      await import(base + entry);
      return true;
    } catch (error) {
      if (globalThis.__nexoStarted) throw error; // it ran and broke, and a second copy would not help
      for (const link of links) link.remove();
      console.warn(`NexoOS: not using the CDN (${error.message}). Loading from this server instead.`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  };

  (async () => {
    if (await fromCdn()) return;
    await collect(here, []);
    await import(here + entry);
  })().catch((error) => {
    console.error(error);
    fail('NexoOS could not be downloaded. Check your connection and reload.');
  });
})();
