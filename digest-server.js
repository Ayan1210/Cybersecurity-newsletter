// digest-server.js (dashboard redesign)
// Same routes and data as before: /, /latest, /archive, /archive/:date, /rss.xml, /build, /about.
// Works as a standalone server (npm start) and as a Vercel Node handler (module.exports).

const http = require('http');
const db = require('./db');
const { buildDigest } = require('./build-digest');

const PORT = process.env.PORT || 3000;
const SITE = process.env.SITE_URL || 'https://cybersecurity-newsletter.onrender.com';
const BUILD_SECRET = process.env.BUILD_SECRET;
const BUILD_HOUR_UTC = 12;

const HTML = 'text/html; charset=utf-8';
const todayUTC = () => new Date().toISOString().slice(0, 10);

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );

// Keyword rules for the sidebar categories. Items are labelled from their own text,
// so a category only shows items that actually match it.
const CATEGORY_RULES = {
  vulnerabilities: /vulnerab|cve-\d|patch|zero-day|exploit|remote code/i,
  breaches: /breach|leak|exposed|stolen data|data theft|hacked/i,
  malware: /malware|ransomware|trojan|botnet|backdoor|stealer|worm\b/i,
  forensics: /forensic|incident response|investigat|dfir/i,
};
const categoriesFor = (item) => {
  const text = `${item.title} ${item.summary || ''}`;
  return Object.keys(CATEGORY_RULES).filter((k) => CATEGORY_RULES[k].test(text));
};

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const severityOf = (s) => (SEVERITIES.includes(s) ? s : 'info');

const fmtDate = (value, fallback) => {
  const d = new Date(value || fallback);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
};

// Statistics are computed from stored issues, never placeholders.
function computeStats(issues) {
  const items = issues.flatMap((d) => d.items);
  return {
    total: items.length,
    critical: items.filter((i) => severityOf(i.severity) === 'critical').length,
    high: items.filter((i) => severityOf(i.severity) === 'high').length,
    sources: new Set(items.map((i) => i.source)).size,
  };
}

function renderCard(item, issueDate) {
  const sev = severityOf(item.severity);
  const cats = categoriesFor(item).join(' ');
  const search = `${item.title} ${item.summary || ''} ${item.source}`.toLowerCase();
  return `<article class="card" data-severity="${esc(sev)}" data-categories="${esc(cats)}" data-search="${esc(search)}">
  <div class="card-top">
    <span class="badge badge-${esc(sev)}">${esc(sev)}</span>
    <time datetime="${esc(item.published || issueDate)}">${esc(fmtDate(item.published, issueDate))}</time>
  </div>
  <h3>${esc(item.title)}</h3>
  <p class="summary">${esc(item.summary)}</p>
  <div class="card-foot">
    <span class="source">${esc(item.source)}</span>
    <a class="btn" href="${esc(item.link)}" target="_blank" rel="noopener noreferrer">Read full article<span class="sr-only"> about ${esc(item.title)}</span></a>
  </div>
</article>`;
}

function renderFeed(issue) {
  if (!issue) {
    return `<div class="empty-block">
  <h3>No intelligence yet</h3>
  <p>The first issue appears after the daily build runs.</p>
</div>`;
  }
  const cards = issue.items.map((i) => renderCard(i, issue.date)).join('\n');
  return `<div class="feed" id="feed">${cards}</div>
<div class="empty-block" id="empty" hidden>
  <h3>No reports match these filters</h3>
  <p>Try another severity, category, or search term.</p>
</div>`;
}

function statCards(stats) {
  const items = [
    { label: 'Total reports', value: stats.total, tone: 'accent' },
    { label: 'Critical alerts', value: stats.critical, tone: 'critical' },
    { label: 'High severity', value: stats.high, tone: 'high' },
    { label: 'Sources monitored', value: stats.sources, tone: 'accent' },
  ];
  return `<section class="stats" aria-label="Summary statistics">
${items
  .map(
    (s) => `  <div class="stat stat-${s.tone}">
    <span class="stat-label">${esc(s.label)}</span>
    <span class="stat-value">${s.value}</span>
  </div>`
  )
  .join('\n')}
</section>`;
}

const NAV = [
  { id: 'dashboard', label: 'Dashboard', href: '/', icon: 'grid' },
  { id: 'latest', label: 'Latest Intelligence', href: '/latest', icon: 'pulse' },
  { id: 'vulnerabilities', label: 'Vulnerabilities', href: '/?category=vulnerabilities', icon: 'bug' },
  { id: 'breaches', label: 'Data Breaches', href: '/?category=breaches', icon: 'lock' },
  { id: 'malware', label: 'Malware Reports', href: '/?category=malware', icon: 'shield' },
  { id: 'forensics', label: 'Digital Forensics', href: '/?category=forensics', icon: 'search' },
  { id: 'archive', label: 'Archive', href: '/archive', icon: 'archive' },
  { id: 'rss', label: 'RSS Feed', href: '/rss.xml', icon: 'rss' },
  { id: 'about', label: 'About', href: '/about', icon: 'info' },
];

const ICONS = {
  grid: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  pulse: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  bug: '<path d="M8 8h8v8a4 4 0 0 1-8 0zM4 12h4M16 12h4M9 4l2 3M15 4l-2 3"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4-4"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/>',
  rss: '<path d="M5 5a14 14 0 0 1 14 14M5 11a8 8 0 0 1 8 8"/><circle cx="6" cy="18" r="1.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;

function sidebar(active) {
  return `<aside class="sidebar" aria-label="Main navigation">
  <div class="brand"><span class="logo" aria-hidden="true">CS</span><span class="brand-name">Cyber Intel</span></div>
  <nav>
    <ul>
${NAV.map(
  (n) => `      <li><a href="${esc(n.href)}" class="nav-link${active === n.id ? ' is-active' : ''}" ${
    active === n.id ? 'aria-current="page"' : ''
  }>${icon(n.icon)}<span>${esc(n.label)}</span></a></li>`
).join('\n')}
    </ul>
  </nav>
</aside>`;
}

function topbar() {
  const today = new Date().toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
  return `<header class="topbar">
  <div class="mobile-brand"><span class="logo" aria-hidden="true">CS</span></div>
  <label class="search">
    <span class="sr-only">Search reports</span>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4-4"/></svg>
    <input id="search" type="search" placeholder="Search headlines, summaries, sources" autocomplete="off">
  </label>
  <div class="top-actions">
    <time class="today">${esc(today)}</time>
    <button id="theme-toggle" class="icon-btn" type="button" aria-label="Switch theme" aria-pressed="false">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z"/></svg>
    </button>
  </div>
</header>`;
}

const STYLE = `
:root {
  --bg: #080D17; --sidebar: #0D1422; --card: #111C2D; --border: #1f2c40;
  --text: #E6EDF7; --muted: #8A9AB5; --accent: #00D4AA; --accent-ink: #04211b;
  --critical: #ef4444; --high: #f97316; --medium: #eab308; --low: #60a5fa; --info: #94a3b8;
  --shadow: 0 1px 2px rgba(0,0,0,.35), 0 8px 24px rgba(0,0,0,.25);
  color-scheme: dark;
}
[data-theme="light"] {
  --bg: #F3F6FB; --sidebar: #FFFFFF; --card: #FFFFFF; --border: #DCE3EE;
  --text: #0F1B2D; --muted: #5B6B82; --shadow: 0 1px 2px rgba(15,27,45,.06), 0 6px 18px rgba(15,27,45,.06);
  color-scheme: light;
}
* { box-sizing: border-box; }
html, body { margin: 0; }
body {
  font-family: Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  background: var(--bg); color: var(--text); line-height: 1.55; -webkit-font-smoothing: antialiased;
}
a { color: var(--accent); text-decoration: none; }
a:focus-visible, button:focus-visible, input:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.app { display: grid; grid-template-columns: 248px 1fr; min-height: 100vh; }

/* Sidebar */
.sidebar {
  background: var(--sidebar); border-right: 1px solid var(--border);
  padding: 22px 14px; position: sticky; top: 0; height: 100vh; overflow-y: auto;
}
.brand { display: flex; align-items: center; gap: 10px; padding: 4px 10px 22px; }
.logo {
  display: inline-grid; place-items: center; width: 34px; height: 34px; border-radius: 9px;
  background: linear-gradient(135deg, var(--accent), #0aa98a); color: var(--accent-ink);
  font-weight: 800; font-size: 13px; letter-spacing: .04em; box-shadow: 0 0 0 1px rgba(0,212,170,.25);
}
.brand-name { font-weight: 700; letter-spacing: .01em; }
.sidebar ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.nav-link {
  display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 10px;
  color: var(--muted); font-size: 14px; font-weight: 500;
  transition: background .18s ease, color .18s ease, transform .18s ease;
}
.nav-link svg {
  width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8;
  stroke-linecap: round; stroke-linejoin: round; flex: none;
}
.nav-link:hover { background: rgba(0,212,170,.08); color: var(--text); transform: translateX(2px); }
.nav-link.is-active { background: rgba(0,212,170,.14); color: var(--accent); }

/* Main */
main { min-width: 0; padding: 0 28px 48px; }
.topbar {
  display: flex; align-items: center; gap: 16px; padding: 18px 0; position: sticky; top: 0;
  background: color-mix(in srgb, var(--bg) 88%, transparent); backdrop-filter: blur(8px);
  z-index: 5; border-bottom: 1px solid var(--border); margin-bottom: 24px;
}
.mobile-brand { display: none; }
.search {
  flex: 1; max-width: 560px; display: flex; align-items: center; gap: 10px;
  background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 0 14px;
  transition: border-color .18s ease, box-shadow .18s ease;
}
.search:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(0,212,170,.15); }
.search svg { width: 18px; height: 18px; fill: none; stroke: var(--muted); stroke-width: 1.8; flex: none; }
.search input {
  flex: 1; background: transparent; border: 0; color: var(--text); font: inherit; font-size: 14px;
  padding: 11px 0; min-width: 0;
}
.search input::placeholder { color: var(--muted); }
.top-actions { display: flex; align-items: center; gap: 12px; margin-left: auto; }
.today { color: var(--muted); font-size: 13px; white-space: nowrap; }
.icon-btn {
  width: 40px; height: 40px; border-radius: 10px; border: 1px solid var(--border);
  background: var(--card); color: var(--text); cursor: pointer; display: grid; place-items: center;
  transition: transform .18s ease, border-color .18s ease;
}
.icon-btn:hover { transform: translateY(-1px); border-color: var(--accent); }
.icon-btn svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; }

/* Headings */
.page-head { margin: 0 0 20px; }
.page-head h1 { margin: 0 0 4px; font-size: 26px; letter-spacing: -.01em; }
.page-head p { margin: 0; color: var(--muted); font-size: 14px; }

/* Stats */
.stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin-bottom: 24px; }
.stat {
  background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 18px 20px;
  box-shadow: var(--shadow); position: relative; overflow: hidden;
  transition: transform .2s ease, border-color .2s ease;
}
.stat::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--accent); }
.stat-critical::before { background: var(--critical); }
.stat-high::before { background: var(--high); }
.stat:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); }
.stat-label { display: block; color: var(--muted); font-size: 13px; margin-bottom: 8px; }
.stat-value { display: block; font-size: 30px; font-weight: 700; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.stat-critical .stat-value { color: var(--critical); }
.stat-high .stat-value { color: var(--high); }

/* Filters */
.toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip {
  border: 1px solid var(--border); background: var(--card); color: var(--muted); font: inherit; font-size: 13px;
  font-weight: 600; padding: 7px 14px; border-radius: 999px; cursor: pointer;
  transition: all .18s ease;
}
.chip:hover { color: var(--text); border-color: var(--accent); }
.chip[aria-pressed="true"] { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
.result-count { color: var(--muted); font-size: 13px; }

/* Feed */
.feed { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
.card {
  background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 20px;
  box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 10px;
  transition: transform .2s ease, border-color .2s ease, box-shadow .2s ease;
  animation: rise .4s ease both;
}
.card:hover { transform: translateY(-3px); border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); }
.card[hidden] { display: none; }
.card-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.card time { color: var(--muted); font-size: 12px; white-space: nowrap; }
.card h3 { margin: 0; font-size: 16px; line-height: 1.35; font-weight: 650; }
.summary { margin: 0; color: var(--muted); font-size: 14px; flex: 1; }
.card-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 6px; padding-top: 12px; border-top: 1px solid var(--border); }
.source { color: var(--muted); font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; }
.btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 9px;
  background: rgba(0,212,170,.12); color: var(--accent); font-size: 13px; font-weight: 650;
  transition: background .18s ease, color .18s ease;
}
.btn:hover { background: var(--accent); color: var(--accent-ink); }

.badge {
  display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700;
  text-transform: uppercase; letter-spacing: .06em; border: 1px solid currentColor;
}
.badge-critical { color: var(--critical); background: rgba(239,68,68,.12); }
.badge-high { color: var(--high); background: rgba(249,115,22,.12); }
.badge-medium { color: var(--medium); background: rgba(234,179,8,.12); }
.badge-low { color: var(--low); background: rgba(96,165,250,.12); }
.badge-info { color: var(--info); background: rgba(148,163,184,.12); }

/* Skeleton + empty */
.skeleton { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
.skeleton div {
  height: 180px; border-radius: 14px; border: 1px solid var(--border);
  background: linear-gradient(90deg, var(--card) 25%, color-mix(in srgb, var(--card) 70%, var(--border)) 50%, var(--card) 75%);
  background-size: 200% 100%; animation: shimmer 1.4s linear infinite;
}
.empty-block {
  text-align: center; padding: 56px 20px; border: 1px dashed var(--border); border-radius: 14px;
  color: var(--muted); background: var(--card);
}
.empty-block h3 { margin: 0 0 6px; color: var(--text); }
.empty-block p { margin: 0; }

/* Archive / About */
.list-card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 8px; box-shadow: var(--shadow); }
.list-card ul { list-style: none; margin: 0; padding: 0; }
.list-card li { display: flex; justify-content: space-between; padding: 14px 14px; border-radius: 10px; transition: background .18s ease; }
.list-card li:hover { background: rgba(0,212,170,.06); }
.prose { max-width: 720px; color: var(--muted); }
.prose h2 { color: var(--text); font-size: 18px; margin-top: 28px; }

@keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

/* Responsive */
.menu-btn { display: none; }
@media (max-width: 1100px) { .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 860px) {
  .app { grid-template-columns: 1fr; }
  .sidebar {
    position: fixed; left: 0; top: 0; bottom: 0; width: 260px; height: auto; z-index: 20;
    transform: translateX(-100%); transition: transform .25s ease; box-shadow: var(--shadow);
  }
  .sidebar.is-open { transform: none; }
  .mobile-brand { display: block; }
  main { padding: 0 16px 40px; }
  .topbar { flex-wrap: wrap; gap: 10px; }
  .search { order: 3; max-width: none; flex-basis: 100%; }
  .today { display: none; }
  .menu-btn { display: grid; }
}
@media (max-width: 560px) {
  .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .stat-value { font-size: 24px; }
  .feed, .skeleton { grid-template-columns: 1fr; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
`;

const SCRIPT = `
(function () {
  var root = document.documentElement;
  var params = new URLSearchParams(location.search);
  var severity = 'all', category = params.get('category') || 'all', query = '';
  var cards = Array.prototype.slice.call(document.querySelectorAll('.card'));
  var empty = document.getElementById('empty');
  var count = document.getElementById('count');
  var skeleton = document.getElementById('skeleton');
  if (skeleton) skeleton.hidden = true;

  function apply() {
    var shown = 0;
    cards.forEach(function (c) {
      var ok = (severity === 'all' || c.dataset.severity === severity)
        && (category === 'all' || c.dataset.categories.split(' ').indexOf(category) !== -1)
        && (!query || c.dataset.search.indexOf(query) !== -1);
      c.hidden = !ok;
      if (ok) shown++;
    });
    if (empty) empty.hidden = shown > 0 || cards.length === 0;
    if (count) count.textContent = shown + ' of ' + cards.length + ' reports';
    document.querySelectorAll('[data-sev]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.sev === severity));
    });
    document.querySelectorAll('[data-cat-link]').forEach(function (a) {
      a.classList.toggle('is-active', a.dataset.catLink === category);
    });
  }

  document.querySelectorAll('[data-sev]').forEach(function (b) {
    b.addEventListener('click', function () { severity = b.dataset.sev; apply(); });
  });
  var search = document.getElementById('search');
  if (search) search.addEventListener('input', function () { query = search.value.trim().toLowerCase(); apply(); });

  var theme = document.getElementById('theme-toggle');
  function setTheme(t) {
    root.setAttribute('data-theme', t);
    theme.setAttribute('aria-pressed', String(t === 'light'));
    try { localStorage.setItem('cyber-theme', t); } catch (e) {}
  }
  var saved = null;
  try { saved = localStorage.getItem('cyber-theme'); } catch (e) {}
  if (saved) setTheme(saved);
  if (theme) theme.addEventListener('click', function () {
    setTheme(root.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
  });

  var menu = document.getElementById('menu-btn');
  var side = document.querySelector('.sidebar');
  if (menu && side) menu.addEventListener('click', function () {
    var open = side.classList.toggle('is-open');
    menu.setAttribute('aria-expanded', String(open));
  });

  apply();
})();
`;

function layout({ active, title, body, description }) {
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(description || 'Daily cybersecurity intelligence briefing.')}">
<title>${esc(title)} · Cyber Intel</title>
<style>${STYLE}</style>
</head>
<body>
<a class="sr-only" href="#main">Skip to content</a>
<div class="app">
${sidebar(active)}
<main id="main">
${topbar()}
<button id="menu-btn" class="icon-btn menu-btn" type="button" aria-label="Open navigation" aria-expanded="false" style="margin-bottom:16px">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
</button>
${body}
</main>
</div>
<script>${SCRIPT}</script>
</body>
</html>`;
}

function filtersBlock(count) {
  const sevs = [
    ['all', 'All'], ['critical', 'Critical'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low'],
  ];
  return `<div class="toolbar">
  <div class="chips" role="group" aria-label="Filter by severity">
${sevs
  .map(([v, l]) => `    <button class="chip" type="button" data-sev="${v}" aria-pressed="${v === 'all'}">${l}</button>`)
  .join('\n')}
  </div>
  <span class="result-count" id="count" aria-live="polite">${count}</span>
</div>`;
}

function issueBody(issue, { heading, subtitle, showStats = true, stats }) {
  const date = issue ? issue.date : todayUTC();
  return `<div class="page-head">
  <h1>${esc(heading)}</h1>
  <p>${esc(subtitle || `Issue of ${date}`)}</p>
</div>
${showStats ? statCards(stats) : ''}
${issue ? filtersBlock(`${issue.items.length} of ${issue.items.length} reports`) : ''}
<div class="skeleton" id="skeleton" hidden><div></div><div></div><div></div></div>
${renderFeed(issue)}`;
}

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type });
  res.end(body);
}

function rss(digests) {
  const entries = digests
    .slice(0, 30)
    .map((d) => {
      const url = `${SITE}/archive/${d.date}`;
      const summary = d.items.map((i) => i.title).join(' | ');
      return `<item>
  <title>Cybersecurity Daily ${esc(d.date)}</title>
  <link>${esc(url)}</link>
  <guid>${esc(url)}</guid>
  <pubDate>${new Date(d.date).toUTCString()}</pubDate>
  <description>${esc(summary)}</description>
</item>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>Cybersecurity Daily</title>
  <link>${esc(SITE)}</link>
  <description>A daily cybersecurity briefing</description>
${entries}
</channel>
</rss>`;
}

// Builds today's issue once, guarding against overlapping runs.
let building = false;
async function runBuild() {
  if (building) return { status: 'busy' };
  building = true;
  try {
    const date = await buildDigest();
    return { status: 'ok', date };
  } catch (err) {
    console.error('build failed:', err.message);
    return { status: 'error', message: err.message };
  } finally {
    building = false;
  }
}

async function ensureTodaysDigest() {
  if (new Date().getUTCHours() < BUILD_HOUR_UTC) return;
  if (await db.hasDigest(todayUTC())) return;
  await runBuild();
}

let ready;
const init = () => (ready ||= db.init());

async function handle(req, res) {
  await init();
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;

  if (pathname === '/build') {
    if (!BUILD_SECRET || url.searchParams.get('secret') !== BUILD_SECRET) {
      return send(res, 403, 'application/json', JSON.stringify({ error: 'forbidden' }));
    }
    const result = await runBuild();
    return send(res, result.status === 'error' ? 500 : 200, 'application/json', JSON.stringify(result));
  }

  if (pathname === '/rss.xml') {
    const digests = await db.listDigests(30);
    return send(res, 200, 'application/rss+xml; charset=utf-8', rss(digests));
  }

  if (pathname === '/' || pathname === '/latest') {
    const digests = await db.listDigests(365);
    const latest = digests[0] || null;
    const category = url.searchParams.get('category');
    const body = issueBody(latest, {
      heading: pathname === '/latest' ? 'Latest Intelligence' : 'Security Dashboard',
      subtitle: latest ? `Latest issue · ${latest.date}` : 'Waiting for the first issue',
      stats: computeStats(digests),
    });
    const active = pathname === '/latest' ? 'latest' : category || 'dashboard';
    return send(res, 200, HTML, layout({ active, title: 'Dashboard', body }));
  }

  if (pathname === '/archive') {
    const digests = await db.listDigests(365);
    const list = digests.length
      ? digests
          .map((d) => `<li><a href="/archive/${esc(d.date)}">${esc(d.date)}</a><span class="result-count">${d.items.length} reports</span></li>`)
          .join('')
      : '<li><span class="result-count">No issues yet.</span></li>';
    const body = `<div class="page-head"><h1>Archive</h1><p>Every stored issue, newest first.</p></div>
<div class="list-card"><ul>${list}</ul></div>`;
    return send(res, 200, HTML, layout({ active: 'archive', title: 'Archive', body }));
  }

  const match = pathname.match(/^\/archive\/(\d{4}-\d{2}-\d{2})$/);
  if (match) {
    const issue = await db.getDigest(match[1]);
    if (issue) {
      const body = issueBody(issue, {
        heading: `Issue ${issue.date}`,
        subtitle: `${issue.items.length} reports`,
        stats: computeStats([issue]),
      });
      return send(res, 200, HTML, layout({ active: 'archive', title: `Issue ${issue.date}`, body }));
    }
  }

  if (pathname === '/about') {
    const body = `<div class="page-head"><h1>About</h1><p>What this dashboard is and how it works.</p></div>
<div class="prose">
  <p>Cyber Intel collects public cybersecurity news from trusted feeds, including CISA advisories, The Hacker News, BleepingComputer, and Krebs on Security. Each day an AI model selects the most important items and writes a short summary of each one.</p>
  <h2>Sources</h2>
  <p>Every item links to its original article. Summaries are generated from the headline and feed text, so always read the source before acting on an item.</p>
  <h2>Severity</h2>
  <p>Severity labels are assigned by the summarizer based on the report text, not by a formal scoring system such as CVSS.</p>
</div>`;
    return send(res, 200, HTML, layout({ active: 'about', title: 'About', body }));
  }

  send(res, 404, HTML, layout({ active: '', title: 'Not found', body: '<div class="page-head"><h1>Page not found</h1></div><p><a href="/">Back to dashboard</a></p>' }));
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(err);
    send(res, 500, HTML, '<p>Something went wrong.</p>');
  });
});

// Vercel imports this module and calls it as a request handler.
module.exports = (req, res) => handle(req, res).catch((err) => {
  console.error(err);
  send(res, 500, HTML, '<p>Something went wrong.</p>');
});

// Standalone (Render): listen on a port and run the backup daily check.
if (require.main === module) {
  init()
    .then(() => {
      server.listen(PORT, () => console.log(`listening on ${PORT}`));
      const check = () => ensureTodaysDigest().catch((err) => console.error('backup check failed:', err.message));
      check();
      setInterval(check, 30 * 60 * 1000);
    })
    .catch((err) => {
      console.error('database init failed:', err.message);
      process.exit(1);
    });
}
