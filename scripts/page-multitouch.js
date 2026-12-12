// Mounts the optional MultiTouch Bootloader panel and loads packer.js + multitouch.js
// alongside the existing static/vendor/webdfu runtime. Must stay free of external URLs.
(() => {
  const main = document.querySelector('main');
  if (!main || !document.querySelector('[data-project]')) return;

  const ensureScript = (src) =>
    (window.__loadedScripts ||= new Map()).get(src) ||
    (() => {
      const p = new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        el.onload = resolve;
        el.onerror = () => reject(new Error(`${src} did not load`));
        document.head.append(el);
      });
      window.__loadedScripts.set(src, p);
      return p;
    })();

  const section = document.createElement('section');
  section.className = 'panel mt-bar';
  section.id = 'multitouch';
  section.setAttribute('aria-labelledby', 'multitouch-heading');
  main.append(section);

  const nav = document.querySelector('.nav-actions');
  if (nav) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-outline';
    btn.textContent = 'MultiTouch Bootloader';
    btn.addEventListener('click', () => section.scrollIntoView({ behavior: 'smooth' }));
    nav.append(btn);
  }

  const FILES = ['vendor/webdfu/dfu.js', 'vendor/webdfu/dfuse.js', 'packer.js', 'multitouch.js'];
  FILES.reduce((p, f) => p.then(() => ensureScript(f)), Promise.resolve())
    .then(() => window.initMultiTouchSection?.(section))
    .catch((err) => {
      section.textContent = `MultiTouch Bootloader could not load (${err.message}).`;
    });
})();
