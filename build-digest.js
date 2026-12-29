// build-digest.js
// Collects cybersecurity news from RSS feeds, asks Claude to pick and summarize
// the important items, and writes one JSON file per day to DATA_DIR/digests.
// Run manually with: npm run digest

const fs = require('fs');
const path = require('path');
const Parser = require('rss-parser');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const API_KEY = const API_KEY = process.env.OPENROUTER_API_KEY;
const MODEL = process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
const WINDOW_HOURS = 36; // a little overlap so nothing falls between runs
const MAX_ITEMS_TO_MODEL = 60;

const FEEDS = [
  { name: 'CISA', url: 'https://www.cisa.gov/cybersecurity-advisories/all.xml' },
  { name: 'The Hacker News', url: 'https://feeds.feedburner.com/TheHackersNews' },
  { name: 'BleepingComputer', url: 'https://www.bleepingcomputer.com/feed/' },
  { name: 'Krebs on Security', url: 'https://krebsonsecurity.com/feed/' },
];

const parser = new Parser({ timeout: 15000 });

function normalizeTitle(t) {
  return t.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

async function collect() {
  const cutoff = Date.now() - WINDOW_HOURS * 3600 * 1000;
  const seenLinks = new Set();
  const seenTitles = new Set();
  const items = [];

  for (const feed of FEEDS) {
    try {
      const parsed = await parser.parseURL(feed.url);
      for (const entry of parsed.items) {
        const link = entry.link;
        const title = (entry.title || '').trim();
        const dateStr = entry.isoDate || entry.pubDate;
        const time = dateStr ? new Date(dateStr).getTime() : NaN;

        if (!link || !title) continue;
        if (!Number.isNaN(time) && time < cutoff) continue;

        const titleKey = normalizeTitle(title);
        if (seenLinks.has(link) || seenTitles.has(titleKey)) continue;
        seenLinks.add(link);
        seenTitles.add(titleKey);

        items.push({
          source: feed.name,
          title,
          link,
          snippet: (entry.contentSnippet || '').slice(0, 500),
          published: dateStr || null,
        });
      }
    } catch (err) {
      // One broken feed should not stop the whole issue.
      console.error(`feed failed (${feed.name}): ${err.message}`);
    }
  }

  return items.slice(0, MAX_ITEMS_TO_MODEL);
}

async function summarize(items) {
  const numbered = items
    .map((it, i) => `${i}. [${it.source}] ${it.title}\n${it.snippet}`)
    .join('\n\n');

  const prompt =
    'You are writing a daily cybersecurity briefing for a technical audience. ' +
    'From the items below, select the 8 to 12 most important (prioritize actively ' +
    'exploited vulnerabilities, major breaches, and urgent patches). For each selected ' +
    'item return an object with: "index" (the item number), "summary" (two plain-language ' +
    'sentences based only on the title and snippet, no speculation), and "severity" ' +
    '("critical", "high", "medium", or "info"). Respond with a JSON array only, ' +
    'with no preamble and no markdown fences.\n\nItems:\n' + numbered;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': API_KEY,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
    }
  );

  if (!res.ok) {
    throw new Error(`Gemini API ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || [])
    .map((part) => part.text || '')
    .join('');

  let picks;
  try {
    picks = JSON.parse(text.replace(/```json|```/g, '').trim());
  } catch {
    throw new Error('model did not return valid JSON');
  }
  if (!Array.isArray(picks)) throw new Error('model response is not an array');

  return picks
    .filter((p) => Number.isInteger(p.index) && items[p.index])
    .map((p) => ({
      ...items[p.index],
      summary: String(p.summary || '').trim(),
      severity: ['critical', 'high', 'medium', 'info'].includes(p.severity) ? p.severity : 'info',
    }));
}

async function buildDigest() {
  if (!API_KEY) throw new Error('GEMINI_API_KEY is not set');

  const items = await collect();
  if (items.length === 0) throw new Error('no items collected; skipping today');

  const picks = await summarize(items);
  if (picks.length === 0) throw new Error('model returned no usable items');

  const date = new Date().toISOString().slice(0, 10);
  const dir = path.join(DATA_DIR, 'digests');
  fs.mkdirSync(dir, { recursive: true });

  const file = path.join(dir, `${date}.json`);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(
    tmp,
    JSON.stringify({ date, generatedAt: new Date().toISOString(), items: picks }, null, 2)
  );
  fs.renameSync(tmp, file); // atomic, so the site never reads a half-written issue

  console.log(`wrote ${file} (${picks.length} items)`);
  return file;
}

module.exports = { buildDigest };

if (require.main === module) {
  buildDigest().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
