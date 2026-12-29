// digest-server.js (editorial redesign)
// Same routes and data as before: /, /latest, /archive, /archive/:date, /rss.xml, /build, /about.
// Works standalone (npm start on Render) and as a Vercel Node handler (module.exports).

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

// Escapes text, then sets CVE identifiers in the monospace face.
const withCVE = (s) => esc(s).replace(/CVE-\d{4}-\d{4,}/g, (m) => `<span class="mono">${m}</span>`);

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const severityOf = (s) => (SEVERITIES.includes(s) ? s : 'info');

const dateLong = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const dateShort = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

function article(item, issueDate) {
  const sev = severityOf(item.severity);
  const when = dateShort(item.published || issueDate);
  return `<article class="story">
  <p class="meta">
    <span class="sev sev-${sev}">${esc(sev)}</span>
    <span class="dot" aria-hidden="true">·</span>
    <span>${esc(item.source)}</span>
    <span class="dot" aria-hidden="true">·</span>
    <time datetime="${esc(item.published || issueDate)}">${esc(when)}</time>
  </p>
  <h2 class="headline"><a href="${esc(item.link)}" target="_blank" rel="noopener noreferrer">${withCVE(item.title)}</a></h2>
  <p class="summary">${withCVE(item.summary)}</p>
  <p class="read"><a href="${esc(item.link)}" target="_blank" rel="noopener noreferrer">Read full article<span class="sr-only"> about ${esc(item.title)}</span></a></p>
</article>`;
}

// Severity filter as plain text links. Shown only when an issue has items.
function severityNav(current, basePath) {
  const levels = [['all', 'All'], ['critical', 'Critical'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']];
  return `<nav class="filters" aria-label="Filter by severity">
${levels
  .map(
    ([v, l]) =>
      `<a href="${basePath}${v === 'all' ? '' : `?severity=${v}`}"${v === current ? ' aria-current="true"' : ''}>${l}</a>`
  )
  .join('\n')}
</nav>`;
}

function articles(issue, severityFilter) {
  if (!issue || issue.items.length === 0) {
    return `<p class="empty">No stories in this issue yet.</p>`;
  }
  const items = severityFilter && severityFilter !== 'all'
    ? issue.items.filter((i) => severityOf(i.severity) === severityFilter)
    : issue.items;
  if (items.length === 0) return `<p class="empty">No ${esc(severityFilter)} stories in this issue.</p>`;
  return `<div class="list">\n${items.map((i) => article(i, issue.date)).join('\n')}\n</div>`;
}

const HEADER_LINKS = [
  { id: 'latest', label: 'Latest', href: '/latest' },
  { id: 'archive', label: 'Archive', href: '/archive' },
  { id: 'about', label: 'About', href: '/about' },
];

function header(active) {
  return `<header class="site-header">
  <div class="wrap bar">
    <a class="wordmark" href="/">Cybersecurity Daily</a>
    <nav class="links" aria-label="Primary">
${HEADER_LINKS.map(
  (l) => `      <a href="${l.href}"${active === l.id ? ' aria-current="page"' : ''}>${l.label}</a>`
).join('\n')}
      <a href="/rss.xml">RSS</a>
    </nav>
    <button id="theme-toggle" class="theme" type="button" aria-pressed="false">Dark</button>
  </div>
</header>`;
}

function footer() {
  return `<footer class="site-footer">
  <div class="wrap">
    <p>Summaries are generated from public feeds. Read the original article before acting on any item.</p>
  </div>
</footer>`;
}

const STYLE = `
:root {
  --bg: #FAFAF9; --surface: #FFFFFF; --text: #171717; --muted: #737373; --border: #E5E5E5;
  --accent: #2563EB; --critical: #B42318; --high: #B54708;
  color-scheme: light;
}
:root[data-theme="dark"] {
  --bg: #111111; --surface: #191919; --text: #F5F5F5; --muted: #A3A3A3; --border: #292929;
  --accent: #2563EB; --critical: #F97066; --high: #FDB022;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0; background: var(--bg); color: var(--text);
  font-family: Inter, "Geist", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 16px; line-height: 1.6; -webkit-font-smoothing: antialiased;
  transition: background-color .25s ease, color .25s ease;
  overflow-x: hidden; overflow-wrap: anywhere;
}
a { color: inherit; text-decoration: none; }
a:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 2px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.mono, code { font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .92em; letter-spacing: -.01em; }
.wrap { max-width: 720px; margin: 0 auto; padding: 0 24px; }

/* Header */
.site-header { border-bottom: 1px solid var(--border); background: var(--bg); position: sticky; top: 0; z-index: 10; }
.bar { display: flex; align-items: center; gap: 24px; min-height: 60px; }
.wordmark { font-weight: 600; font-size: 15px; letter-spacing: -.01em; margin-right: auto; }
.links { display: flex; gap: 20px; font-size: 14px; color: var(--muted); }
.links a { transition: color .15s ease; }
.links a:hover, .links a[aria-current="page"] { color: var(--text); }
.theme {
  font: inherit; font-size: 13px; color: var(--muted); background: none; border: 1px solid var(--border);
  border-radius: 6px; padding: 4px 10px; cursor: pointer; transition: color .15s ease, border-color .15s ease;
}
.theme:hover { color: var(--text); border-color: var(--muted); }

/* Hero */
.hero { padding: 88px 0 56px; }
.hero .date { margin: 0 0 20px; font-size: 13px; color: var(--muted); letter-spacing: .01em; }
.hero h1 {
  margin: 0 0 18px; font-size: clamp(34px, 6vw, 52px); line-height: 1.08; font-weight: 600; letter-spacing: -.03em;
}
.hero p.lede { margin: 0; max-width: 560px; font-size: 18px; color: var(--muted); }

/* Page heading (non-home pages) */
.page { padding-top: 64px; padding-bottom: 40px; }
.page h1 { margin: 0 0 10px; font-size: 32px; font-weight: 600; letter-spacing: -.02em; line-height: 1.15; }
.page .sub { margin: 0; color: var(--muted); font-size: 15px; }

/* Filters */
.filters { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 14px; color: var(--muted); margin: 0 0 8px; }
.filters a { padding: 4px 0; transition: color .15s ease; }
.filters a:hover { color: var(--text); }
.filters a[aria-current="true"] { color: var(--text); text-decoration: underline; text-underline-offset: 6px; text-decoration-color: var(--accent); }

/* Article list */
.section-head { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding-bottom: 14px; border-bottom: 1px solid var(--border); margin-bottom: 0; }
.section-head h2 { margin: 0; font-size: 13px; font-weight: 500; color: var(--muted); text-transform: uppercase; letter-spacing: .08em; }
.list { display: flex; flex-direction: column; }
.story { padding: 32px 0; border-bottom: 1px solid var(--border); }
.story:first-child { padding-top: 28px; }
.meta { margin: 0 0 10px; font-size: 13px; color: var(--muted); display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; }
.dot { opacity: .6; }
.sev { font-size: 12px; font-weight: 500; letter-spacing: .02em; text-transform: uppercase; }
.sev-critical { color: var(--critical); }
.sev-high { color: var(--high); }
.sev-medium, .sev-low, .sev-info { color: var(--muted); }
.headline { margin: 0 0 10px; font-size: 22px; line-height: 1.3; font-weight: 600; letter-spacing: -.015em; }
.headline a { transition: color .15s ease; }
.headline a:hover { color: var(--accent); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 5px; }
.summary { margin: 0 0 14px; color: var(--muted); font-size: 16px; }
.read { margin: 0; font-size: 14px; }
.read a { color: var(--text); border-bottom: 1px solid var(--border); padding-bottom: 1px; transition: border-color .15s ease, color .15s ease; }
.read a:hover { border-color: var(--accent); color: var(--accent); }
.empty { padding: 48px 0; color: var(--muted); border-top: 1px solid var(--border); margin: 0; }

/* Archive list */
.archive { list-style: none; margin: 0; padding: 0; }
.archive li { border-bottom: 1px solid var(--border); }
.archive a { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding: 18px 0; transition: color .15s ease; }
.archive a:hover { color: var(--accent); }
.archive span { font-size: 14px; color: var(--muted); white-space: nowrap; }
.archive .date { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 15px; color: inherit; }

/* About */
.prose { max-width: 640px; }
.prose p { margin: 0 0 18px; color: var(--muted); }
.prose h2 { font-size: 18px; font-weight: 600; margin: 36px 0 10px; color: var(--text); letter-spacing: -.01em; }

/* Footer */
.site-footer { border-top: 1px solid var(--border); margin-top: 64px; padding: 28px 0 40px; font-size: 13px; color: var(--muted); }
.site-footer p { margin: 0; }

/* Responsive */
@media (max-width: 640px) {
  .wrap { padding: 0 20px; }
  .bar { flex-wrap: wrap; gap: 12px 20px; padding: 14px 0; }
  .wordmark { width: 100%; margin-right: 0; }
  .links { gap: 16px; }
  .hero { padding: 56px 0 40px; }
  .hero p.lede { font-size: 17px; }
  .page { padding-top: 40px; padding-bottom: 28px; }
  .headline { font-size: 19px; }
  .story { padding: 26px 0; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition: none !important; }
}
`;

const SCRIPT = `
(function () {
  var root = document.documentElement;
  var btn = document.getElementById('theme-toggle');
  function paint(t) {
    root.setAttribute('data-theme', t);
    btn.textContent = t === 'dark' ? 'Light' : 'Dark';
    btn.setAttribute('aria-pressed', String(t === 'dark'));
  }
  var saved = null;
  try { saved = localStorage.getItem('cd-theme'); } catch (e) {}
  paint(saved === 'dark' ? 'dark' : 'light');
  btn.addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    paint(next);
    try { localStorage.setItem('cd-theme', next); } catch (e) {}
  });
})();
`;

function layout({ active, title, description, body }) {
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(description || 'A daily briefing on cybersecurity, vulnerabilities and digital threats.')}">
<title>${esc(title)} · Cybersecurity Daily</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>${STYLE}</style>
</head>
<body>
<a class="sr-only" href="#main">Skip to content</a>
${header(active)}
<main id="main">
${body}
</main>
${footer()}
<script>${SCRIPT}</script>
</body>
</html>`;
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
  const severity = url.searchParams.get('severity');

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

  if (pathname === '/') {
    const [latest] = await db.listDigests(1);
    const body = `<section class="hero">
  <div class="wrap">
    <p class="date">${esc(dateLong(latest ? latest.date : todayUTC()))}</p>
    <h1>Security, without the noise.</h1>
    <p class="lede">A daily briefing on cybersecurity, vulnerabilities and digital threats.</p>
  </div>
</section>
<section class="wrap" aria-labelledby="today">
  <div class="section-head">
    <h2 id="today">Today’s stories</h2>
  </div>
  ${latest ? severityNav(severity || 'all', '/') : ''}
  ${articles(latest, severity)}
</section>`;
    return send(res, 200, HTML, layout({ active: 'latest', title: 'Cybersecurity Daily', body }));
  }

  if (pathname === '/latest') {
    const [latest] = await db.listDigests(1);
    const body = `<section class="wrap page">
  <h1>Latest</h1>
  <p class="sub">${latest ? esc(dateLong(latest.date)) : 'Nothing published yet.'}</p>
</section>
<section class="wrap">
  ${latest ? severityNav(severity || 'all', '/latest') : ''}
  ${articles(latest, severity)}
</section>`;
    return send(res, 200, HTML, layout({ active: 'latest', title: 'Latest', body }));
  }

  if (pathname === '/archive') {
    const digests = await db.listDigests(365);
    const list = digests.length
      ? digests
          .map((d) => `<li><a href="/archive/${esc(d.date)}"><span class="date">${esc(d.date)}</span><span>${d.items.length} stories</span></a></li>`)
          .join('\n')
      : '<li><p class="empty">No issues yet.</p></li>';
    const body = `<section class="wrap page">
  <h1>Archive</h1>
  <p class="sub">Every issue, newest first.</p>
</section>
<section class="wrap">
  <ul class="archive">
${list}
  </ul>
</section>`;
    return send(res, 200, HTML, layout({ active: 'archive', title: 'Archive', body }));
  }

  const match = pathname.match(/^\/archive\/(\d{4}-\d{2}-\d{2})$/);
  if (match) {
    const issue = await db.getDigest(match[1]);
    if (issue) {
      const body = `<section class="wrap page">
  <h1>${esc(dateLong(issue.date))}</h1>
  <p class="sub">${issue.items.length} stories</p>
</section>
<section class="wrap">
  ${severityNav(severity || 'all', `/archive/${issue.date}`)}
  ${articles(issue, severity)}
</section>`;
      return send(res, 200, HTML, layout({ active: 'archive', title: dateLong(issue.date), body }));
    }
  }

  if (pathname === '/about') {
    const body = `<section class="wrap page">
  <h1>About</h1>
  <p class="sub">What this publication is and how it is made.</p>
</section>
<section class="wrap prose">
  <p>Cybersecurity Daily collects public reporting from trusted sources, including CISA advisories, The Hacker News, BleepingComputer and Krebs on Security. Each day an automated process selects the most significant items and writes a short summary of each.</p>
  <h2>Sources</h2>
  <p>Every story links to its original article. Summaries are based on the headline and feed text, so read the source before acting on anything here.</p>
  <h2>Severity</h2>
  <p>Severity labels are assigned from the report text. They are not formal scores such as CVSS.</p>
</section>`;
    return send(res, 200, HTML, layout({ active: 'about', title: 'About', body }));
  }

  send(res, 404, HTML, layout({
    active: '',
    title: 'Not found',
    body: `<section class="wrap page"><h1>Page not found</h1><p class="sub"><a href="/">Back to the front page</a></p></section>`,
  }));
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
