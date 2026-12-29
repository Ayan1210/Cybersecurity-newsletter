// digest-server.js
// Serves the daily cybersecurity digest and builds today's issue once a day.
// Uses only Node built-ins for serving, so it stays easy to host.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { buildDigest } = require('./build-digest');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DIGEST_DIR = path.join(DATA_DIR, 'digests');
const PORT = process.env.PORT || 3000;
const SITE = process.env.SITE_URL || 'https://techloop.qzz.io';
const BUILD_HOUR_UTC = 12; // build after noon UTC so the day's news has settled

const HTML = 'text/html; charset=utf-8';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );

function loadDigests() {
  if (!fs.existsSync(DIGEST_DIR)) return [];
  return fs
    .readdirSync(DIGEST_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort()
    .reverse()
    .map((f) => JSON.parse(fs.readFileSync(path.join(DIGEST_DIR, f), 'utf8')));
}

// Scheduler: once a day, after BUILD_HOUR_UTC, build today's issue if it's missing.
// Checks every 30 minutes, so a failed build is retried without any manual step.
let building = false;
async function ensureTodaysDigest() {
  if (building) return;
  const today = new Date().toISOString().slice(0, 10);
  const exists = fs.existsSync(path.join(DIGEST_DIR, `${today}.json`));
  if (exists || new Date().getUTCHours() < BUILD_HOUR_UTC) return;

  building = true;
  try {
    await buildDigest();
  } catch (err) {
    console.error('daily build failed:', err.message);
  } finally {
    building = false;
  }
}

const STYLE = `
  body { font-family: system-ui, sans-serif; max-width: 760px; margin: 2rem auto;
         padding: 0 1rem; background: #1c1a17; color: #eee8df; line-height: 1.5; }
  a { color: #e8b86d; }
  nav { margin-bottom: 1.5rem; font-size: 0.9rem; }
  .item { border-top: 1px solid #3a3530; padding: 1rem 0; }
  .meta { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: #c9a27a; }
  h3 { margin: 0.25rem 0; font-size: 1.05rem; }
`;

function layout(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<nav><a href="/">Latest</a> · <a href="/archive">Archive</a> · <a href="/rss.xml">RSS</a></nav>
${body}
</body>
</html>`;
}

function renderIssue(d) {
  const items = d.items
    .map(
      (i) => `<div class="item">
  <div class="meta">${esc(i.severity)} · ${esc(i.source)}</div>
  <h3><a href="${esc(i.link)}" rel="noopener nofollow" target="_blank">${esc(i.title)}</a></h3>
  <p>${esc(i.summary)}</p>
</div>`
    )
    .join('\n');
  return `<h1>Cybersecurity Daily, ${esc(d.date)}</h1>\n${items}`;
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

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const digests = loadDigests();

  if (pathname === '/rss.xml') {
    return send(res, 200, 'application/rss+xml; charset=utf-8', rss(digests));
  }

  if (pathname === '/') {
    const body = digests.length
      ? renderIssue(digests[0])
      : '<p>The first issue will appear after today\'s build.</p>';
    return send(res, 200, HTML, layout('Cybersecurity Daily', body));
  }

  if (pathname === '/archive') {
    const list = digests
      .map((d) => `<li><a href="/archive/${esc(d.date)}">${esc(d.date)}</a>, ${d.items.length} items</li>`)
      .join('');
    return send(
      res,
      200,
      HTML,
      layout('Archive', `<h1>Archive</h1><ul>${list || '<li>No issues yet.</li>'}</ul>`)
    );
  }

  const match = pathname.match(/^\/archive\/(\d{4}-\d{2}-\d{2})$/);
  if (match) {
    const issue = digests.find((d) => d.date === match[1]);
    if (issue) return send(res, 200, HTML, layout(`Cybersecurity Daily ${issue.date}`, renderIssue(issue)));
  }

  send(res, 404, HTML, layout('Not found', '<p>Page not found.</p>'));
});

server.listen(PORT, () => console.log(`listening on ${PORT}`));
ensureTodaysDigest();
setInterval(ensureTodaysDigest, 30 * 60 * 1000);
