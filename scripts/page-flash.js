// Upload to device. build-site.mjs inlines this after page-filters.js, in the
// page's only script element. It adds a button to each Simple Touch entry. The
// first click loads webdfu and flash.js from this site (static/ in the repo);
// until then the page loads no other script. Each dialog opens with the entry's
// summary, copied from its card or row, and links to its README and releases.
//
// static/flash.js is simple-touch-labels/flash.js, copied unchanged. It takes
// esc, escAttr and normRepo from simple-touch-labels' core.js and loadDirectory
// from its community.js, so this script sets those globals before loading it.
// Only Simple Touch entries get the button: flash.js tells the user to connect
// "the Simple Touch".
(() => {
  const LABEL = 'Upload to device';
  const SCRIPTS = ['vendor/webdfu/dfu.js', 'vendor/webdfu/dfuse.js', 'flash.js'];
  const NOTE = "Uploads the author's release as published. Synthux does not test it.";

  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escAttr = (t) => esc(t).replace(/"/g, '&quot;');
  const normRepo = (url) => String(url || '').trim().replace(/\/+$/, '').replace(/\.git$/, '');
  let directory = null;
  const loadDirectory = () =>
    (directory ||= fetch('projects.json')
      .then((r) => {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .then((d) => (Array.isArray(d.projects) ? d.projects : []))
      .catch((err) => {
        directory = null;
        throw err;
      }));

  const addScript = (path) =>
    (window.__loadedScripts ||= new Map()).get(path) ||
    (() => {
      const p = new Promise((resolve, reject) => {
        const node = document.createElement('script');
        node.onload = resolve;
        node.onerror = () => reject(new Error(`${path} did not load`));
        node.src = path;
        document.head.append(node);
      });
      window.__loadedScripts.set(path, p);
      return p;
    })();

  // In order: dfuse.js needs dfu.js. A failed load is retried on the next click.
  let loading = null;
  function load() {
    Object.assign(window, { esc, escAttr, normRepo, loadDirectory });
    loading ||= SCRIPTS.reduce((p, path) => p.then(() => addScript(path)), Promise.resolve()).catch((err) => {
      window.__loadedScripts?.delete(path);
      loading = null;
      throw err;
    });
    return loading;
  }

  const el = (tag, className, children = []) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  };
  const outLink = (href, text) => {
    const a = el('a', 'btn-outline', [text]);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  };

  // What the card or row shows, copied into the dialog above the upload steps:
  // author, description, tags, and where the instructions are.
  function summary(item, repo) {
    const copy = (selector) => [...(item.querySelector(selector)?.childNodes ?? [])].map((n) => n.cloneNode(true));
    const tags = item.querySelector('ul.tags');
    return el('section', 'fw-summary', [
      el('p', 'fw-author', copy('.card-creator, td[data-label="Author"]')),
      el('p', 'fw-desc', copy('.card-desc, .desc')),
      ...(tags ? [tags.cloneNode(true)] : []),
      el('p', 'fw-links', [outLink(repo, 'README ↗'), outLink(`${normRepo(repo)}/releases/latest`, 'Releases ↗')]),
      el('p', 'hint', [`The README has the controls and install steps. ${NOTE}`]),
    ]);
  }

  async function open(button, item, name, repo) {
    button.disabled = true;
    button.textContent = 'Loading…';
    try {
      await load();
    } catch {
      button.textContent = 'Could not load: try again';
      button.disabled = false;
      return;
    }
    button.textContent = LABEL;
    button.disabled = false;
    openFlash({ name, repo });
    // openFlash appends its dialog to <body> and opens it before returning.
    const dialog = [...document.querySelectorAll('dialog.flash')].pop();
    dialog?.querySelector('.mhead')?.after(summary(item, repo));
  }

  for (const item of document.querySelectorAll('[data-project]')) {
    const link = item.querySelector('.card-link, .name-link');
    if (!link) continue;
    const name = link.textContent;
    const repo = link.getAttribute('href');
    const authorLink = item.querySelector('.card-creator a')?.getAttribute('href') || '';
    const hasManual = authorLink && !/^https?:\/\/(github\.com|codeberg\.org)\/[^/]+\/?$/i.test(authorLink);

    const row = document.createElement('div');
    row.className = 'flash-row';
    if (item.dataset.platform === 'touch') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn-outline btn-flash';
      button.title = "Checks the latest release's .bin and writes it over USB";
      button.textContent = LABEL;
      button.addEventListener('click', () => open(button, item, name, repo));
      row.append(button);
    }
    row.append(outLink(repo, 'GitHub ↗'));
    if (hasManual) row.append(outLink(authorLink, 'Manual ↗'));
    row.querySelectorAll('a').forEach((a) => a.classList.add('btn-flash'));
    (item.querySelector('td.name') ?? item).append(row);
  }
})();
