#!/usr/bin/env node
// Build the static directory page into dist/.
//
// Usage: node scripts/build-site.mjs [--dir <projects dir>] [--collections <file>] [--out <output dir>]
// --collections defaults to collections.json for projects/ and to none for any other --dir.
// Env: GITHUB_REPOSITORY ("owner/repo") sets the repo used for the header and footer links.
//
// The page works without JS: every section and table renders in full. The one
// inline script (page-filters.js, then page-flash.js) adds tabs, tag and platform
// pills and search, reading only the data-* attributes written here, and the
// Upload to device buttons. static/ is copied into dist/ as is: page-flash.js
// loads flash.js and webdfu from there on the first click.
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PROJECTS_DIR, ROOT, displayPath, escapeHtml, loadAndCheckProjects } from './lib.mjs';

const DEFAULT_REPOSITORY = 'Synthux-Academy/community-instruments';
const TYPEKIT_CSS = 'https://use.typekit.net/sya2lhc.css';
const SYNTHUX_URL = 'https://www.synthux.academy/';
const SYNTHUX_FIRMWARE_URL = 'https://www.synthux.academy/firmware';
const NOTICE =
  "Projects listed here are created and maintained by independent makers and Synthux Residency artists. Each firmware has its own setup, controls and quirks. Read the author's documentation, manual and install instructions in their repository before flashing.";
const PLATFORM_LABELS = { spotykach: 'Spotykach', touch: 'Simple Touch', audrey: 'Audrey' };
const TAG_LABELS = { fx: 'FX', midi: 'MIDI' };

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dir = option('--dir') ? path.resolve(option('--dir')) : PROJECTS_DIR;
const outDir = option('--out') ? path.resolve(option('--out')) : path.join(ROOT, 'dist');
const collectionsFile = option('--collections') ? path.resolve(option('--collections')) : undefined;

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || byId(a, b);
const tagLabel = (tag) => TAG_LABELS[tag] ?? tag[0].toUpperCase() + tag.slice(1);
const platformLabel = (platform) => PLATFORM_LABELS[platform] ?? platform;
// Same folding as page-filters.js applies to the search box.
const fold = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');

/** Map of project id -> collection ids, in collections.json order. */
function membership(collections) {
  const memberOf = new Map();
  for (const c of collections) for (const id of c.projects) memberOf.set(id, [...(memberOf.get(id) ?? []), c.id]);
  return memberOf;
}

function renderJson(list, collections) {
  const memberOf = membership(collections);
  const sorted = [...list].sort(byId).map((p) => (memberOf.has(p.id) ? { ...p, collections: memberOf.get(p.id) } : p));
  return JSON.stringify({ schema_version: 1, generated_at: new Date().toISOString(), collections, projects: sorted }, null, 2) + '\n';
}

function link(href, text, className) {
  const cls = className ? ` class="${className}"` : '';
  return `<a${cls} href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`;
}

function authorHtml(p) {
  return p.author.url ? link(p.author.url, p.author.name) : escapeHtml(p.author.name);
}

/** data-* attributes read by page-filters.js. Every value is escaped. */
function itemAttrs(p, memberOf) {
  const attrs = {
    project: p.id,
    tags: (p.tags ?? []).join(' '),
    platform: p.platform,
    collections: (memberOf.get(p.id) ?? []).join(' '),
    search: fold(`${p.name} ${p.description} ${p.author.name}`),
  };
  return Object.entries(attrs).map(([k, v]) => `data-${k}="${escapeHtml(v)}"`).join(' ');
}

function renderTags(tags = []) {
  if (!tags.length) return '';
  return `<ul class="tags" aria-label="Tags">${tags.map((t) => `<li>${escapeHtml(tagLabel(t))}</li>`).join('')}</ul>`;
}

function renderCard(p, memberOf, titles = null, showPlatform = false) {
  const badges = titles
    ? (memberOf.get(p.id) ?? []).map((id) => ` <span class="badge">${escapeHtml(titles.get(id))}</span>`).join('')
    : '';
  const plat = showPlatform && p.platform && p.platform !== 'touch' ? ` <span class="badge">${escapeHtml(platformLabel(p.platform))}</span>` : '';
  return `<li class="card" ${itemAttrs(p, memberOf)}>
<h3 class="card-title">${link(p.repo, p.name, 'card-link')}${badges}${plat}</h3>
<p class="card-creator">${authorHtml(p)}</p>
<p class="card-desc">${escapeHtml(p.description)}</p>
${renderTags(p.tags)}
</li>`;
}

function renderFeatured(c, projectsById, memberOf) {
  const id = `collection-${c.id}`;
  const showcase = c.url ? link(c.url, `${c.title} showcase ↗`, 'btn-outline') : '';
  const cards = c.projects.map((pid) => projectsById.get(pid)).filter(Boolean).map((p) => renderCard(p, memberOf));
  return `<section class="panel" data-section aria-labelledby="${escapeHtml(id)}">
<div class="collection-head">
<h2 id="${escapeHtml(id)}">${escapeHtml(c.title)}</h2>
${showcase}
<p class="lead">${escapeHtml(c.description)}</p>
</div>
<ul class="instrument-grid">
${cards.join('\n')}
</ul>
</section>`;
}

function renderRest(list, memberOf, titles, hasFeatured) {
  if (!list.length) return '';
  const cards = list.map((p) => renderCard(p, memberOf, titles, true));
  return `<section class="panel" data-section aria-labelledby="more-projects">
<div class="collection-head">
<h2 id="more-projects">${hasFeatured ? 'Community' : 'All projects'}</h2>
</div>
<ul class="instrument-grid">
${cards.join('\n')}
</ul>
</section>`;
}

const filterButton = (cls, dataAttr, value, label, n) =>
  `<button type="button" class="${cls}" ${dataAttr}="${escapeHtml(value)}" aria-pressed="false">${escapeHtml(label)} (<span data-count>${n}</span>)</button>`;

/** Tabs, search, platform and tag pills. Ships hidden; page-filters.js reveals it. */
function renderFilters(list, collections, memberOf) {
  const tabs = [];
  if (collections.length) {
    const community = list.filter((p) => !memberOf.has(p.id)).length;
    const ordered = [...collections.filter((c) => c.featured), ...collections.filter((c) => !c.featured)];
    tabs.push(filterButton('tab', 'data-tab', 'all', 'All', list.length));
    for (const c of ordered) tabs.push(filterButton('tab', 'data-tab', c.id, c.title, c.projects.length));
    if (community) tabs.push(filterButton('tab', 'data-tab', 'community', 'Community', community));
  }

  const tagCounts = new Map();
  for (const p of list) for (const t of p.tags ?? []) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  const tags = [...tagCounts.keys()]
    .sort((a, b) => tagLabel(a).localeCompare(tagLabel(b)))
    .map((t) => filterButton('pill', 'data-tag', t, tagLabel(t), tagCounts.get(t)));

  const platformCounts = new Map();
  for (const p of list) platformCounts.set(p.platform, (platformCounts.get(p.platform) ?? 0) + 1);
  const platforms =
    platformCounts.size > 1
      ? [...platformCounts.keys()].sort().map((pl) => filterButton('pill', 'data-platform-pill', pl, platformLabel(pl), platformCounts.get(pl)))
      : [];

  const group = (label, buttons, cls) => (buttons.length ? `<div class="${cls}" role="group" aria-label="${label}">${buttons.join('')}</div>` : '');
  return `<div class="filters" data-filters hidden>
${group('Collections', tabs, 'tabs')}
<div class="filter-row">
<input type="search" class="search" data-search-input placeholder="Search name, description or author" aria-label="Search projects">
${group('Platforms', platforms, 'pills')}
</div>
${group('Tags', tags, 'pills')}
<p class="status" data-status aria-live="polite"></p>
</div>`;
}

// Synthux wordmark, copied from the residency-2026 page.
const WORDMARK = (await readFile(path.join(ROOT, 'scripts', 'wordmark.svg'), 'utf8')).trim();

function renderPage(list, collections, repo, script) {
  const memberOf = membership(collections);
  const projectsById = new Map(list.map((p) => [p.id, p]));
  const titles = new Map(collections.map((c) => [c.id, c.title]));
  const featured = collections.filter((c) => c.featured);
  const inFeatured = new Set(featured.flatMap((c) => c.projects));
  const rest = list.filter((p) => !inFeatured.has(p.id)).sort(byName);
  const spotlight = featured.find((c) => c.url);

  const body = list.length
    ? [
        renderFilters(list, collections, memberOf),
        ...featured.map((c) => renderFeatured(c, projectsById, memberOf)),
        renderRest(rest, memberOf, titles, featured.length > 0),
        '<div class="no-match" data-no-match hidden><p>No projects match these filters.</p><button type="button" class="btn-outline">Clear filters</button></div>',
      ].join('\n')
    : '<p class="empty">No projects are listed yet. Be the first to add one!</p>';

  const actions = [
    link(`${repo}/blob/main/CONTRIBUTING.md`, 'Add your project', 'btn-solid'),
    spotlight ? link(spotlight.url, `${spotlight.title} ↗`, 'btn-outline') : '',
    link(SYNTHUX_FIRMWARE_URL, 'Synthux Firmware ↗', 'btn-outline'),
    link(repo, 'GitHub Repo ↗', 'btn-outline'),
  ].filter(Boolean);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Synthux Community Projects</title>
<meta name="description" content="Firmware for Synthux instruments by independent makers and Synthux Residency artists.">
<link rel="stylesheet" href="${TYPEKIT_CSS}">
<style>
${CSS}
</style>
</head>
<body>
<header class="site-header">
<div class="topbar">
<a class="brand" href="${SYNTHUX_URL}" target="_blank" rel="noopener noreferrer">${WORDMARK}<span class="brand-eyebrow">Community Projects</span></a>
<nav class="nav-actions" aria-label="Links">${actions.join('\n')}</nav>
</div>
</header>
<div class="page-wrap">
<p class="banner" role="note">${escapeHtml(NOTICE)}</p>
<main>
<h1>Community Projects</h1>
${body}
</main>
<footer>
<p>${link(`${repo}/blob/main/CONTRIBUTING.md`, 'Add your project')} · ${link(repo, 'Source on GitHub')} · ${link('projects.json', 'projects.json')}</p>
</footer>
</div>
<script>
${script.trim()}
</script>
</body>
</html>
`;
}

const CSS = `:root {
  color-scheme: dark;
  --bg: #000000;
  --panel: #1a1a1a;
  --panel-alt: #222222;
  --border: #3b3b3b;
  --text: #ffffff;
  --muted: #999999;
  --soft: #c8c8c8;
  --cream: #f0e0a8;
  --dark-text: #1a1a1a;
  --ok: #3fb97a;
  --warn: #ff8a78;
  --font-body: "altivo", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --font-display: "fractul-variable", "altivo", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; min-height: 100vh; background: var(--bg); color: var(--text); font: 400 16px/1.55 var(--font-body); }
a { color: var(--cream); text-decoration: none; transition: color .25s ease-in-out; }
a:hover { color: var(--text); text-decoration: underline; }
a:focus-visible, button:focus-visible, input:focus-visible { outline: 2px solid var(--cream); outline-offset: 2px; }

.site-header { position: sticky; top: 0; z-index: 40; background: rgba(0, 0, 0, .86); backdrop-filter: blur(8px); border-bottom: 1px solid rgba(212, 216, 238, .18); padding: 14px clamp(16px, 4vw, 40px); }
.topbar { max-width: 1280px; margin: 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; }
.brand { display: inline-flex; align-items: center; gap: 14px; color: var(--text); }
.brand:hover { color: var(--text); text-decoration: none; }
.brand svg { height: 26px; width: auto; display: block; }
.brand-eyebrow { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: var(--cream); border-left: 1px solid var(--border); padding-left: 14px; }
.nav-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.btn-outline, .btn-solid { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; border: 1px solid var(--text); border-radius: 6px; padding: 7px 12px 8px; font: 500 12px/1.2 var(--font-body); text-transform: uppercase; letter-spacing: .04em; text-decoration: none; transition: all .3s ease-in-out; }
.btn-outline { color: var(--text); background: transparent; }
.btn-solid { color: var(--dark-text); background: var(--text); }
.btn-outline:hover, .btn-solid:hover { color: var(--dark-text); background: var(--cream); border-color: var(--cream); text-decoration: none; }

.page-wrap { max-width: 1280px; margin: 0 auto; padding: 28px clamp(16px, 4vw, 40px) 80px; }
.banner { color: var(--dark-text); background: var(--cream); border-radius: 6px; margin: 0 0 28px; padding: 14px 20px; font-size: 14px; line-height: 20px; }
h1 { font-family: var(--font-display); margin: 4px 0 24px; padding-bottom: 22px; border-bottom: 2px solid var(--border); font-size: clamp(32px, 4vw, 44px); font-weight: 700; line-height: 1.15; text-transform: uppercase; letter-spacing: -.01em; }
h2 { font-family: var(--font-display); margin: 0; font-size: clamp(24px, 3vw, 32px); font-weight: 700; line-height: 1.2; }

.filters { display: grid; gap: 14px; margin: 0 0 24px; padding: 18px 20px; background: var(--panel); border-radius: 10px; }
.tabs, .pills, .filter-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.tab, .pill { cursor: pointer; color: var(--text); background: transparent; border: 1px solid var(--border); font: 500 13px/1.2 var(--font-body); transition: all .2s ease-in-out; }
.tab { border-radius: 6px; padding: 7px 12px 8px; text-transform: uppercase; letter-spacing: .04em; }
.pill { border-radius: 999px; padding: 5px 12px; }
.tab:hover, .pill:hover { border-color: var(--cream); }
.tab[aria-pressed="true"], .pill[aria-pressed="true"] { color: var(--dark-text); background: var(--cream); border-color: var(--cream); }
.search { flex: 1 1 260px; max-width: 440px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 8px 12px; font: 400 14px/1.3 var(--font-body); }
.search::placeholder { color: var(--muted); }
.status { margin: 0; color: var(--muted); font-size: 13px; }

.panel { margin: 0 0 24px; padding: 32px clamp(20px, 4vw, 44px); background: var(--panel); border-radius: 10px; }
.panel > h2 { padding-bottom: 16px; border-bottom: 2px solid var(--border); }
.collection-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 20px; padding-bottom: 18px; border-bottom: 2px solid var(--border); }
.lead { flex-basis: 100%; margin: 0; max-width: 78ch; color: var(--soft); }

.instrument-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; margin: 24px 0 0; padding: 0; list-style: none; }
.card { position: relative; display: flex; flex-direction: column; padding: 16px 18px; background: var(--panel-alt); border: 1px solid var(--border); border-radius: 10px; transition: all .25s ease-in-out; }
.card-title { margin: 0; font-size: 16px; font-weight: 700; line-height: 1.25; }
.card-link { color: var(--text); }
.card-link::after { content: ""; position: absolute; inset: 0; border-radius: 10px; }
.card-link:focus-visible { outline: none; }
.card:focus-within { outline: 2px solid var(--cream); outline-offset: 2px; }
.card-creator { margin: 3px 0 0; color: var(--cream); font-size: 13px; font-weight: 500; line-height: 1.35; }
.card-creator a { position: relative; z-index: 1; }
.card-desc { margin: 10px 0 0; color: var(--soft); font-size: 13.5px; line-height: 1.4; }
.card .tags { margin-top: auto; padding-top: 14px; }
.card:hover { background: var(--cream); border-color: var(--cream); }
.card:hover .card-link, .card:hover .card-creator, .card:hover .card-creator a, .card:hover .card-desc, .card:hover .tags li { color: var(--dark-text); }
.card:hover .card-link { text-decoration: none; }
.card:hover .tags li { border-color: rgba(26, 26, 26, .4); }

.tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
.tags li { padding: 1px 8px; color: var(--soft); border: 1px solid var(--border); border-radius: 999px; font-size: 11.5px; letter-spacing: .03em; }

.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { text-align: left; vertical-align: top; padding: 12px 10px; border-bottom: 1px solid var(--border); }
th { color: var(--muted); font-size: 12px; font-weight: 500; text-transform: uppercase; letter-spacing: .05em; }
tbody tr:hover { background: var(--panel-alt); }
td.name { min-width: 18rem; }
.name-link { color: var(--text); font-weight: 700; }
.name-link:hover { color: var(--cream); }
.badge { display: inline-block; margin-left: 6px; padding: 1px 6px; color: var(--dark-text); background: var(--cream); border-radius: 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; vertical-align: 2px; }
.desc { margin: 4px 0 0; max-width: 70ch; color: var(--soft); font-size: 13.5px; }
.platform { color: var(--soft); white-space: nowrap; }

/* Upload to device: buttons added by page-flash.js, dialog built by flash.js. */
.btn-flash { position: relative; z-index: 1; padding: 6px 11px 7px; }
.btn-flash:disabled { opacity: .6; cursor: progress; }
.flash-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.card .flash-row { margin-top: auto; padding-top: 14px; }
.card .tags + .flash-row { margin-top: 0; padding-top: 12px; }
.card:hover .btn-flash { color: var(--dark-text); border-color: var(--dark-text); }
.card .btn-flash:hover { color: var(--cream); background: var(--dark-text); border-color: var(--dark-text); }
.card:hover .badge { color: var(--cream); background: var(--dark-text); }
.mt-bar { margin: 32px 0 24px; border: 1px solid var(--border); scroll-margin-top: 76px; }
.mt-head { padding-bottom: 18px; }
.mt-meta { color: var(--muted); font-size: 13px; white-space: nowrap; }
.mt-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.mt-manual { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 18px 0 20px; }
.mt-step { padding: 14px 16px; background: var(--panel-alt); border: 1px solid var(--border); border-radius: 8px; }
.mt-step h3 { margin: 0 0 6px; font-size: 14px; font-weight: 700; color: var(--cream); text-transform: uppercase; letter-spacing: .04em; }
.mt-step p { margin: 0; font-size: 13px; line-height: 1.45; color: var(--soft); }
.mt-step code { font: 12px var(--font-mono); color: var(--cream); }
.mt-banks { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 12px; }
.mt-pad-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.mt-device-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin: 0 0 14px; padding: 10px 14px; background: var(--panel-alt); border: 1px solid var(--border); border-radius: 6px; font-size: 13.5px; color: var(--soft); }
.mt-device-bar progress { flex: 1 1 160px; max-width: 260px; height: 10px; accent-color: var(--cream); }
.mt-device-bar.ok { border-color: var(--ok); color: var(--ok); }
.mt-device-bar.warn { border-color: var(--cream); color: var(--cream); }
.mt-device-bar.err { border-color: var(--warn); color: var(--warn); }
.mt-pads { display: grid; gap: 8px; }
.mt-row-top { display: grid; grid-template-columns: 1fr 0.7fr 1fr; gap: 8px; }
.mt-row-mid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
.mt-row-bot { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; max-width: 66%; margin: 0 auto; width: 100%; }
.mt-pad { position: relative; display: flex; flex-direction: column; justify-content: space-between; min-height: 62px; padding: 9px 11px; text-align: left; background: var(--panel-alt); border: 1px solid var(--border); border-radius: 8px; color: var(--text); cursor: pointer; transition: border-color .15s ease, background .15s ease; }
.mt-pad:hover { border-color: var(--cream); }
.mt-pad.empty { background: #141414; border-style: dashed; }
.mt-pad-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font: 600 11px/1 var(--font-mono); color: var(--cream); }
.mt-pad.empty .mt-pad-top { color: var(--muted); }
.mt-pad-name { margin-top: 6px; font-size: 13px; font-weight: 600; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mt-pad.empty .mt-pad-name { color: var(--muted); font-weight: 400; }
.mt-pad-clear { background: none; border: 0; color: var(--muted); cursor: pointer; padding: 0 3px; font-size: 13px; line-height: 1; }
.mt-pad-clear:hover { color: var(--text); }
.mt-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-top: 12px; font-size: 13px; color: var(--muted); }
.pad-picker-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pad-picker-group { margin-top: 12px; }
.pad-picker-group h4 { margin: 0 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
.pad-picker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.pad-choice { padding: 9px 12px; text-align: left; font: 600 13px/1.25 var(--font-body); color: var(--text); background: var(--panel-alt); border: 1px solid var(--border); border-radius: 6px; cursor: pointer; transition: all .15s ease; }
.pad-choice:hover { border-color: var(--cream); color: var(--cream); }
.pad-choice.active { background: var(--cream); border-color: var(--cream); color: var(--dark-text); }
@media (max-width: 820px) {
  .mt-manual { grid-template-columns: 1fr; }
  .mt-row-top, .mt-row-mid, .mt-row-bot { grid-template-columns: repeat(2, minmax(0, 1fr)); max-width: none; }
}
dialog.flash { --ok: #3fb97a; --warn: #ff8a78; width: min(100% - 32px, 760px); max-height: calc(100vh - 32px); overflow-y: auto; padding: 24px 28px; color: var(--text); background: var(--panel); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 24px 64px rgba(0, 0, 0, .78); }
dialog.flash::backdrop { background: rgba(0, 0, 0, .75); backdrop-filter: blur(4px); }
dialog.flash .modal { display: flex; flex-direction: column; gap: 14px; }
dialog.flash .mhead { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 2px solid var(--border); font: 700 18px/1.25 var(--font-display); text-transform: uppercase; }
dialog.flash .hint { margin: 0; color: var(--muted); font-size: 13.5px; }
dialog.flash .fw-summary { display: grid; gap: 10px; padding-bottom: 16px; border-bottom: 2px solid var(--border); }
dialog.flash .fw-summary p { margin: 0; }
dialog.flash .fw-author { color: var(--cream); font-size: 14px; font-weight: 500; }
dialog.flash .fw-desc { max-width: 70ch; color: var(--soft); font-size: 14.5px; }
dialog.flash .fw-links { display: flex; flex-wrap: wrap; gap: 8px; }
dialog.flash button { cursor: pointer; color: var(--text); background: transparent; border: 1px solid var(--text); border-radius: 6px; padding: 7px 12px 8px; font: 500 12px/1.2 var(--font-body); text-transform: uppercase; letter-spacing: .04em; transition: all .3s ease-in-out; }
dialog.flash button.primary { color: var(--dark-text); background: var(--text); }
dialog.flash button:hover:not(:disabled) { color: var(--dark-text); background: var(--cream); border-color: var(--cream); }
dialog.flash button:disabled { opacity: .45; cursor: not-allowed; }
dialog.flash select, dialog.flash input[type="file"] { width: 100%; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; font: 400 14px/1.3 var(--font-body); }
dialog.flash select:focus-visible, dialog.flash summary:focus-visible { outline: 2px solid var(--cream); outline-offset: 2px; }
dialog.flash summary { cursor: pointer; color: var(--cream); font-size: 14px; font-weight: 600; }
dialog.flash details > input { margin-top: 8px; }
dialog.flash .notice { padding: 14px 16px; background: var(--panel-alt); border: 1px solid var(--cream); border-left-width: 4px; border-radius: 6px; font-size: 14px; }
dialog.flash .notice.warn { border-color: var(--warn); }
dialog.flash .notice p { margin: 0 0 8px; }
dialog.flash .notice > :last-child { margin-bottom: 0; }
dialog.flash code { font: 13px ui-monospace, Consolas, monospace; }
dialog.flash ol { margin: 8px 0; padding-left: 1.4em; }
dialog.flash li { margin: .35em 0; }
dialog.flash li.done { color: var(--muted); }
dialog.flash li.done::marker { content: "✓ "; color: var(--ok); font-weight: 700; }
dialog.flash .flashgo { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; }
dialog.flash progress { flex: 1 1 160px; min-width: 120px; height: 10px; accent-color: var(--cream); }
dialog.flash .status { flex: 1 1 100%; color: var(--muted); font-size: 13.5px; }
dialog.flash .status:empty { display: none; }
dialog.flash .status.ok { color: var(--ok); font-weight: 700; }
dialog.flash .status.err { color: var(--warn); }

.no-match, .empty { margin: 0 0 24px; padding: 24px 20px; color: var(--soft); background: var(--panel); border-radius: 10px; }
.no-match p { margin: 0 0 12px; }
footer { margin-top: 40px; color: var(--muted); font-size: 13px; }

@media (max-width: 720px) {
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  table, tbody, tr, td { display: block; }
  tr { padding: 12px 0; border-bottom: 1px solid var(--border); }
  td { padding: 4px 0; border: 0; }
  td.name { min-width: 0; padding-bottom: 8px; }
  td[data-label]::before { content: attr(data-label); display: inline-block; min-width: 5.5rem; color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .05em; }
  td[data-label] .tags { display: inline-flex; vertical-align: middle; }
}`;

// ---------------------------------------------------------------------------
// Build. Runs last, so every constant above is initialised.

const { projects, collections, problems } = await loadAndCheckProjects(dir, { collectionsFile });
const errors = problems.filter((p) => p.severity === 'error');
if (errors.length) {
  for (const p of errors) console.error(`ERROR ${displayPath(p.file)}: ${p.message}`);
  console.error(`\nBuild aborted: ${errors.length} validation error(s). Run "npm run validate" for details.`);
  process.exit(1);
}

const entries = projects.map((p) => p.data);
const repoUrl = `https://github.com/${process.env.GITHUB_REPOSITORY || DEFAULT_REPOSITORY}`;
const scripts = [];
for (const name of ['page-filters.js', 'page-flash.js', 'page-multitouch.js']) {
  const text = (await readFile(path.join(ROOT, 'scripts', name), 'utf8')).trim();
  // These sequences change how browsers parse an inline script's content.
  if (/<\/?script|<!--/i.test(text)) throw new Error(`scripts/${name} must not contain "<script", "</script" or "<!--"`);
  scripts.push(text);
}
const script = scripts.join('\n\n');

await mkdir(outDir, { recursive: true });
await cp(path.join(ROOT, 'static'), outDir, { recursive: true });
await writeFile(path.join(outDir, 'index.html'), renderPage(entries, collections, repoUrl, script));
await writeFile(path.join(outDir, 'projects.json'), renderJson(entries, collections));
await writeFile(path.join(outDir, '.nojekyll'), '');
console.log(`Built ${entries.length} project(s) and ${collections.length} collection(s) into ${displayPath(outDir) || outDir}/`);
