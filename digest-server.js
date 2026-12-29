// digest-server.js
// Serves the daily cybersecurity digest from Postgres.
// Builds the issue when cron-job.org calls /build?secret=... once a day.

const http = require('http');
const db = require('./db');
const { buildDigest } = require('./build-digest');

const PORT = process.env.PORT || 3000;
const SITE = process.env.SITE_URL || 'https://cybersecurity-newsletter.onrender.com';
const BUILD_SECRET = process.env.BUILD_SECRET;
const BUILD_HOUR_UTC = 12; // a backup check; the external cron is the main trigger

const HTML = 'text/html; charset=utf-8';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );

const todayUTC = () => new Date().toISOString().slice(0, 10);

// Only one build at a time, so a cron call and the backup check can't collide.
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

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;

  if (pathname === '/build') {
    if (!BUILD_SECRET || url.searchParams.get('secret') !== BUILD_SECRET) {
      return send(res, 403, 'application/json', JSON.stringify({ error: 'forbidden' }));
    }
    const result = await runBuild();
    const status = result.status === 'error' ? 500 : 200;
    return send(res, status, 'application/json', JSON.stringify(result));
  }

  if (pathname === '/rss.xml') {
    const digests = await db.listDigests(30);
    return send(res, 200, 'application/rss+xml; charset=utf-8', rss(digests));
  }

  if (pathname === '/') {
    const [latest] = await db.listDigests(1);
    const body = latest
      ? renderIssue(latest)
      : "<p>No issue yet. The next one will appear after today's build.</p>";
    return send(res, 200, HTML, layout('Cybersecurity Daily', body));
  }

  if (pathname === '/archive') {
    const digests = await db.listDigests(365);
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
    const issue = await db.getDigest(match[1]);
    if (issue) {
      return send(res, 200, HTML, layout(`Cybersecurity Daily ${issue.date}`, renderIssue(issue)));
    }
  }

  send(res, 404, HTML, layout('Not found', '<p>Page not found.</p>'));
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(err);
    send(res, 500, HTML, layout('Error', '<p>Something went wrong.</p>'));
  });
});

db.init()
  .then(() => {
    server.listen(PORT, () => console.log(`listening on ${PORT}`));
    ensureTodaysDigest().catch((err) => console.error('backup check failed:', err.message));
    setInterval(() => {
      ensureTodaysDigest().catch((err) => console.error('backup check failed:', err.message));
    }, 30 * 60 * 1000);
  })
  .catch((err) => {
    console.error('database init failed:', err.message);
    process.exit(1);
  });
