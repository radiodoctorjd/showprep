#!/usr/bin/env node
/*
 * WVTK Show Prep — data fetcher
 *
 * Runs on GitHub Actions every 15 minutes (see .github/workflows/update-data.yml)
 * and writes one JSON file with every feed the page needs that a browser
 * can't fetch directly (RSS feeds, Google Trends, VT Lottery, National Today,
 * Merriam-Webster). Fetching here, server-side, means the page no longer
 * depends on free CORS proxies.
 *
 * Usage:  node scripts/fetch-data.mjs [output-path]   (default: data/feeds.json)
 * No dependencies — needs Node 20+.
 */
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const OUT = process.argv[2] || 'data/feeds.json';
const UA = 'Mozilla/5.0 (compatible; WVTK-ShowPrep/2.0; +https://radiodoctorjd.github.io/showprep/)';
const TZ = 'America/New_York';

/* ───────────── helpers ───────────── */

async function get(url, { timeout = 20000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': UA, 'Accept': '*/*', 'Accept-Language': 'en-US,en;q=0.9' },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', eacute: 'é', agrave: 'à', bull: '•' };
function decode(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => {
      const n = +d;
      // Windows-1252 bullets/quotes that some feeds emit as numeric refs
      const cp1252 = { 145: '‘', 146: '’', 147: '“', 148: '”', 149: '•', 150: '–', 151: '—' };
      return cp1252[n] || String.fromCodePoint(n);
    })
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
function text(html = '') {
  return decode(decode(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}
function tag(block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
  const m = block.match(re);
  return m ? m[1].trim() : '';
}
function tags(block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'gi');
  return [...block.matchAll(re)].map(m => m[1].trim());
}
function attr(block, tagName, attrName) {
  const m = block.match(new RegExp(`<${tagName}[^>]*\\s${attrName}="([^"]+)"`, 'i'));
  return m ? decode(m[1]) : '';
}
function parseRSS(xml) {
  return xml.split(/<item[\s>]/i).slice(1).map(raw => {
    const block = raw.split(/<\/item>/i)[0];
    return {
      block,
      title: text(tag(block, 'title')),
      link: decode(tag(block, 'link') || tag(block, 'guid')).trim(),
      pubDate: tag(block, 'pubDate'),
      description: tag(block, 'description'),
      source: text(tag(block, 'source')),
    };
  });
}
function iso(d) {
  const x = new Date(d);
  return isNaN(x) ? null : x.toISOString();
}
function clip(s, n) {
  if (!s || s.length <= n) return s;
  const cut = s.slice(0, n);
  return cut.slice(0, cut.lastIndexOf(' ')) + '…';
}
function firstImg(html = '') {
  const m = decode(html).match(/<img[^>]+src="([^"]+)"/i);
  return m ? m[1] : '';
}
/** Date parts in Eastern time, so "today" matches the studio, not the runner (UTC). */
function etParts(date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(date).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day };
}
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december'];

/* ───────────── LOCAL NEWS ───────────── */

async function localNews() {
  const feeds = [
    ['WCAX', 'https://www.wcax.com/arc/outboundfeeds/whiz-rss/category/news/?outputType=xml&sort=display_date:desc&size=30', 10],
    ['VTDigger', 'https://vtdigger.org/feed/', 10],
    ['Addison Independent', 'https://www.addisonindependent.com/feed/', 10],
    ['VermontBiz', 'https://vermontbiz.com/rss.xml', 6],
  ];
  const cutoff = Date.now() + 2 * 3600e3; // drop "future" stories (feed bugs)
  const out = [];
  const errors = [];
  await Promise.all(feeds.map(async ([source, url, limit]) => {
    try {
      const items = parseRSS(await get(url)).slice(0, limit);
      for (const i of items) {
        const published = iso(i.pubDate);
        if (!i.title || (published && Date.parse(published) > cutoff)) continue;
        out.push({ source, title: i.title, link: i.link, published, summary: clip(text(i.description), 220) });
      }
    } catch (e) { errors.push(`${source}: ${e.message}`); }
  }));
  out.sort((a, b) => (b.published || '').localeCompare(a.published || ''));
  if (!out.length) throw new Error(errors.join('; ') || 'no stories');
  return { items: out, errors };
}

/* ───────────── WATERCOOLER (kickers, feel-good, celebrity buzz, talk topics) ───────────── */

// Keeps light segments light: no crime, deaths, politics or adult content.
const NOT_FOR_KICKERS = /\b(kill(s|ed|ing)?|dead|death|deaths|die[sd]?|dying|shot|shoot(s|ing)?|murder\w*|suicide|homicide|stab\w*|porn\w*|sex\w*|rape\w*|abus\w*|assault\w*|overdose\w*|fentanyl|arrest\w*|charged|indict\w*|lawsuit|sued|trump|biden|vance|harris|congress|senate|senator|gop|democrats?|republicans?|election|ballot|voters?|approval rating|president\w*|politic\w*|campaign\w*|candidate\w*|aoc|ocasio|white house|governor\w*|labour|tory|tories|parliament|minister|governor|mayor|poll tax|tariffs?|gaza|israel|ukraine|russia|war|shooting|crash|fatal\w*|cancer|funeral|grief|grieving|obituary|terror\w*|gun\w*|weapon\w*|police|cops?|deputies)\b/i;

const NOT_A_STORY = /^(-|breaking|latest|home\b)|news, entertainment news|^[^ ]+ - /i;
const LATE_STAR = /\blate (actor|actress|singer|star|musician|rocker|comedian)\b/i;

const gnUrl = q => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;

/** One Google News search, limited to recent, radio-friendly stories. */
async function gnSearch(query, { maxDays = 3, label } = {}) {
  const cutoff = Date.now() - maxDays * 864e5;
  // Google News sometimes answers a burst of searches with "503 busy": wait and retry, up to 3 tries
  let xml;
  for (let attempt = 1; ; attempt++) {
    try { xml = await get(gnUrl(query)); break; } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise(r => setTimeout(r, attempt * 3000 + Math.random() * 1500));
    }
  }
  return googleNewsItems(xml, 40)
    .filter(i => i.published && Date.parse(i.published) >= cutoff && Date.parse(i.published) <= Date.now() + 36e5)
    .filter(i => i.title.length >= 25 && !NOT_A_STORY.test(i.title) && !LATE_STAR.test(i.title) && !/^(Facebook|YouTube|Instagram|TikTok|X)$/.test(i.source))
    .map(i => ({ ...i, source: label || i.source }));
}

async function upiOdd() {
  const xml = await get('https://rss.upi.com/news/odd_news.rss');
  return parseRSS(xml).slice(0, 15).map(i => ({
    title: i.title,
    link: i.link,
    published: iso(i.pubDate),
    summary: clip(text(i.description), 220),
    image: firstImg(i.description),
    source: 'UPI Odd News',
  }));
}

/** Round-robin across sources so one site can't take over a column, newest first within each. */
function blend(lists, limit) {
  const pools = lists.map(l => [...l].sort((a, b) => (b.published || '').localeCompare(a.published || '')));
  const out = [];
  const taken = [];
  // Same story from several outlets ("Pink files for divorce…" ×4) counts once:
  // two headlines sharing 3+ meaningful words are treated as the same story.
  const words = t => new Set(t.toLowerCase().replace(/[’']s\b/g, '').match(/[a-z0-9]{4,}/g) || []);
  const isDup = w => taken.some(t => [...w].filter(x => t.has(x)).length >= 3);
  while (out.length < limit && pools.some(p => p.length)) {
    for (const p of pools) {
      const item = p.shift();
      if (!item) continue;
      const w = words(item.title);
      if (isDup(w) || NOT_FOR_KICKERS.test(item.title + ' ' + (item.summary || ''))) continue;
      taken.push(w);
      out.push(item);
    }
  }
  return out.slice(0, limit);
}

async function watercooler() {
  const columns = {
    kickers: () => [
      upiOdd(),
      gnSearch('site:odditycentral.com when:7d', { maxDays: 7, label: 'Oddity Central' }),
      gnSearch('(bizarre OR "odd news" OR "world record" OR "Guinness World Record") -trump when:2d', { maxDays: 2 }),
    ],
    feelgood: () => [
      gnSearch('site:goodnewsnetwork.org when:4d', { maxDays: 4, label: 'Good News Network' }),
      gnSearch('site:sunnyskyz.com when:7d', { maxDays: 7, label: 'Sunny Skyz' }),
      gnSearch('site:upworthy.com when:4d', { maxDays: 4, label: 'Upworthy' }),
      gnSearch('(heartwarming OR "random act of kindness" OR "pay it forward") when:2d', { maxDays: 2 }),
    ],
    buzz: () => [
      gnSearch('site:people.com when:1d', { maxDays: 1.5, label: 'People' }),
      gnSearch('site:eonline.com when:1d', { maxDays: 1.5, label: 'E! News' }),
      gnSearch('site:ew.com when:2d', { maxDays: 2, label: 'Entertainment Weekly' }),
      gnSearch('site:tmz.com when:1d', { maxDays: 1.5, label: 'TMZ' }),
    ],
    talk: () => [
      gnSearch('("survey finds" OR "poll finds" OR "study finds" OR "new study" OR "new survey") (Americans OR people OR adults) when:3d', { maxDays: 3 }),
      gnSearch('("Americans say" OR "Americans admit" OR "according to a new survey" OR "new poll") -trump -congress -election when:4d', { maxDays: 4 }),
      gnSearch('site:mentalfloss.com when:5d', { maxDays: 5, label: 'Mental Floss' }),
    ],
  };
  const out = { errors: [] };
  for (const [key, makeJobs] of Object.entries(columns)) {
    const res = await Promise.allSettled(makeJobs());
    res.forEach(r => { if (r.status === 'rejected') out.errors.push(`${key}: ${r.reason.message}`); });
    out[key] = blend(res.filter(r => r.status === 'fulfilled').map(r => r.value), 18);
  }
  if (!['kickers', 'feelgood', 'buzz', 'talk'].some(k => out[k].length)) throw new Error(out.errors.join('; ') || 'nothing found');
  return out;
}

/* ───────────── MUSIC NEWS ───────────── */

function googleNewsItems(xml, limit) {
  return parseRSS(xml).slice(0, limit).map(i => ({
    // Google News appends " - Publisher" to every title
    title: i.source && i.title.endsWith(' - ' + i.source) ? i.title.slice(0, -(i.source.length + 3)) : i.title,
    link: i.link,
    published: iso(i.pubDate),
    source: i.source || 'Google News',
  }));
}

async function musicNews() {
  const [ucr, rock, tours] = await Promise.allSettled([
    get('https://ultimateclassicrock.com/feed/'),
    gnSearch('"classic rock" when:3d', { maxDays: 3 }),
    gnSearch('(tour OR "new album" OR reunion OR "hall of fame") (band OR singer OR rock) when:2d', { maxDays: 2 }),
  ]);
  const errors = [ucr, rock, tours].filter(r => r.status === 'rejected').map(r => r.reason.message);
  const items = [];
  if (ucr.status === 'fulfilled') {
    for (const i of parseRSS(ucr.value).slice(0, 10)) {
      items.push({ title: i.title, link: i.link, published: iso(i.pubDate), source: 'Ultimate Classic Rock',
        summary: clip(text(i.description), 200), image: firstImg(tag(i.block, 'content:encoded') || i.description) });
    }
  }
  if (rock.status === 'fulfilled') items.push(...rock.value.slice(0, 8));
  if (tours.status === 'fulfilled') items.push(...tours.value.slice(0, 8));
  const seen = new Set();
  const out = items.filter(i => {
    const k = i.title.toLowerCase().replace(/[^a-z0-9 ]/g, '').slice(0, 45);
    if (!i.title || seen.has(k)) return false;
    seen.add(k); return true;
  });
  out.sort((a, b) => (b.published || '').localeCompare(a.published || ''));
  if (!out.length) throw new Error(errors.join('; ') || 'no music news');
  return { items: out.slice(0, 24), errors };
}

/* ───────────── COMMUNITY CALENDAR (921wvtk.com) ───────────── */

async function events() {
  // The events RSS feed carries each event's start time in <pubDate>.
  // The REST API has venues but (on this site) blank dates, so we join the two by title.
  const [rss, rss2, rss3, rest] = await Promise.allSettled([
    get('https://www.921wvtk.com/events/feed/'),
    get('https://www.921wvtk.com/events/feed/?paged=2'),
    get('https://www.921wvtk.com/events/feed/?paged=3'),
    get('https://www.921wvtk.com/wp-json/tribe/events/v1/events?per_page=50'),
  ]);
  if (rss.status !== 'fulfilled') throw rss.reason;
  const venues = {};
  if (rest.status === 'fulfilled') {
    try {
      for (const e of JSON.parse(rest.value).events || []) {
        const v = e.venue && !Array.isArray(e.venue) ? e.venue.venue : '';
        const key = text(e.title).toLowerCase();
        if (v && !venues[key]) venues[key] = { venue: decode(v), city: e.venue.city || '' };
      }
    } catch { /* venues are a nice-to-have */ }
  }
  const items = [rss, rss2, rss3].flatMap(r => (r.status === 'fulfilled' ? parseRSS(r.value) : []));
  const seen = new Set();
  return items.filter(i => !seen.has(i.link + i.pubDate) && seen.add(i.link + i.pubDate)).map(i => {
    const v = venues[i.title.toLowerCase()] || {};
    return {
      title: i.title,
      link: i.link,
      start: iso(i.pubDate),
      venue: v.venue || '',
      city: v.city || '',
      summary: clip(text(i.description), 220),
    };
  }).filter(e => e.title).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
}

/* ───────────── VERMONT LOTTERY ───────────── */

const GAMES = [
  { slug: 'powerball', name: 'Powerball', main: 5, bonus: 'Powerball', bonusColor: '#D7263D', draws: 'Mon · Wed · Sat, 10:59 PM', big: true },
  { slug: 'mega-millions', name: 'Mega Millions', main: 5, bonus: 'Mega Ball', bonusColor: '#E0A100', draws: 'Tue · Fri, 11:00 PM', big: true },
  { slug: 'megabucks', name: 'Tri-State Megabucks', main: 5, bonus: 'Megaball', bonusColor: '#2E7D32', draws: 'Mon · Wed · Sat, 7:59 PM', big: true },
  { slug: 'millionaire-life', name: 'Millionaire for Life', main: 5, bonus: 'Millionaire Ball', bonusColor: '#6A1B9A', draws: 'Nightly, 11:15 PM' },
  { slug: 'gimme-5', name: 'Gimme 5', main: 5, bonus: null, draws: 'Mon – Fri, 7:30 PM' },
  { slug: 'pick-3', name: 'Pick 3', pick: 3, draws: 'Daily · Day & Evening' },
  { slug: 'pick-4', name: 'Pick 4', pick: 4, draws: 'Daily · Day & Evening' },
];

function parseLotteryPage(game, html) {
  const start = html.search(/<h1/i);
  const t = text(start >= 0 ? html.slice(start) : html);
  const end = t.search(/Check My Numbers|Number Generator/i);
  const head = end > 0 ? t.slice(0, end) : t.slice(0, 600);

  if (game.pick) {
    const digits = new RegExp(`(\\d{2}\\/\\d{2}\\/\\d{4})\\s*-\\s*(Day|Evening)\\s+((?:\\d\\s+){${game.pick - 1}}\\d)(?!\\d)`, 'g');
    const draws = [...head.matchAll(digits)]
      .slice(0, 4)
      .map(m => {
        const [mo, d, y] = m[1].split('/');
        return { date: `${y}-${mo}-${d}`, label: m[2], numbers: m[3].trim().split(/\s+/) };
      });
    if (!draws.length) throw new Error('no draws parsed');
    return { draws };
  }

  const m = head.match(/Winning Numbers\s+(?:Title\s+Winning Numbers\s+)?([A-Z][a-z]+day,\s+[A-Z][a-z]+\s+\d{1,2},\s+\d{4})\s+((?:\d{1,2}\s+)+\d{1,2})(?:\s+x(\d+))?/);
  if (!m) throw new Error('winning numbers not found');
  const nums = m[2].trim().split(/\s+/);
  const main = nums.slice(0, game.main);
  const bonus = game.bonus ? nums[game.main] || null : null;
  const next = head.match(/Next Drawing\s+([A-Z][a-z]{2}\s+\d{1,2},\s+\d{4})/);
  const jack = head.match(/Estimated Jackpot\s+(\$?[\d,]+)/);
  const top = head.match(/Top Prize\s+(\$[\d,]+(?:\/[A-Za-z]+)?(?:\s+for Life)?)/);
  const second = head.match(/Second Prize\s+(\$[\d,]+(?:\/[A-Za-z]+)?(?:\s+for Life)?)/);
  let jackpot = jack ? jack[1] : null;
  if (jackpot && !jackpot.startsWith('$')) jackpot = '$' + jackpot;
  const drawDate = new Date(m[1] + ' 12:00');
  const nextDate = next ? new Date(next[1] + ' 12:00') : null;
  return {
    drawDate: isNaN(drawDate) ? null : drawDate.toISOString().slice(0, 10),
    numbers: main,
    bonus,
    multiplier: m[3] ? +m[3] : null,
    nextDraw: nextDate && !isNaN(nextDate) ? nextDate.toISOString().slice(0, 10) : null,
    jackpot,
    jackpotValue: jackpot ? +jackpot.replace(/[^\d]/g, '') : null,
    topPrize: top ? top[1] : null,
    secondPrize: second ? second[1] : null,
  };
}

async function lottery() {
  const results = await Promise.all(GAMES.map(async g => {
    const url = `https://vtlottery.com/games/${g.slug}`;
    try {
      const parsed = parseLotteryPage(g, await get(url));
      const { slug, name, bonus, bonusColor, draws, big, pick } = g;
      return { slug, name, bonusName: bonus, bonusColor, schedule: draws, big: !!big, pick: pick || null, url, ...parsed };
    } catch (e) {
      return { slug: g.slug, name: g.name, url, error: e.message };
    }
  }));
  if (results.every(r => r.error)) throw new Error('VT Lottery: ' + results[0].error);
  return results;
}

/* ───────────── NATIONAL DAYS (nationaltoday.com) ───────────── */

function parseNationalToday(html, wantMonth, wantDay) {
  const mon = MONTHS[wantMonth - 1].slice(0, 3).toLowerCase();
  const cards = html.split('<div class="card-holiday">').slice(1);
  const out = [];
  for (const c of cards) {
    const dm = c.match(/ntdb-holiday-day">([^<]+)<\/span><span class="ntdb-holiday-date">(\d+)/);
    if (dm && (dm[1].trim().toLowerCase() !== mon || +dm[2] !== wantDay)) continue;
    const name = text(tag(c, 'h3'));
    if (!name) continue;
    const link = (c.match(/href="(https:\/\/nationaltoday\.com\/[^"]+)"\s+class="card-holiday-link"/) || [])[1] || '';
    const category = text((c.match(/card-holiday-categories">([\s\S]*?)<\/div>/) || [])[1] || '');
    const img = (c.match(/<img[^>]+src="([^"]+)"/) || [])[1] || '';
    out.push({ name, link, category, image: img });
  }
  // de-dupe (the page repeats cards in "popular" rails)
  const seen = new Set();
  return out.filter(d => !seen.has(d.name) && seen.add(d.name));
}

async function nationalDays() {
  const today = etParts();
  const tmr = etParts(new Date(Date.now() + 864e5));
  const page = p => `https://nationaltoday.com/${MONTHS[p.m - 1]}-${p.d}/`;
  const [a, b] = await Promise.allSettled([get(page(today)), get(page(tmr))]);
  const res = {
    today: a.status === 'fulfilled' ? parseNationalToday(a.value, today.m, today.d) : [],
    tomorrow: b.status === 'fulfilled' ? parseNationalToday(b.value, tmr.m, tmr.d) : [],
    date: `${today.y}-${String(today.m).padStart(2, '0')}-${String(today.d).padStart(2, '0')}`,
  };
  if (!res.today.length) throw new Error(a.status === 'rejected' ? a.reason.message : 'no days parsed');
  return res;
}

/* ───────────── WORD OF THE DAY (Merriam-Webster) ───────────── */

async function wordOfDay() {
  const items = parseRSS(await get('https://www.merriam-webster.com/wotd/feed/rss2'));
  const i = items[0];
  if (!i) throw new Error('empty feed');
  const d = decode(i.description);
  const head = d.match(/<strong>([^<]+)<\/strong>\s*[••]?\s*\\([^\\]+)\\[\s\S]*?<em>([^<]+)<\/em>/);
  const paras = [...d.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(m => text(m[1])).filter(Boolean);
  let definition = paras.find(p => !p.startsWith('//') && !/Word of the Day for/.test(p)) || '';
  // The first paragraph can swallow the "word • \pron\ • part-of-speech" heading
  if (head) {
    const pos = text(head[3]);
    const at = definition.indexOf(pos);
    if (at >= 0 && at < 80) definition = definition.slice(at + pos.length).trim();
  }
  const usage = paras.filter(p => p.startsWith('//')).map(p => p.replace(/^\/\/\s*/, ''));
  const exIdx = d.indexOf('Examples:');
  const dykIdx = d.indexOf('Did you know?');
  const example = exIdx > 0 ? text(d.slice(exIdx + 9, dykIdx > 0 ? dykIdx : undefined)).replace(/^\s*:?\s*/, '') : '';
  const didYouKnow = dykIdx > 0 ? text(d.slice(dykIdx + 13)) : '';
  return {
    word: head ? text(head[1]) : i.title,
    pronunciation: head ? text(head[2]) : '',
    partOfSpeech: head ? text(head[3]) : '',
    definition,
    usage: usage.slice(0, 2),
    example: clip(example, 320),
    didYouKnow: clip(didYouKnow, 600),
    link: i.link,
    audio: attr(i.block, 'enclosure', 'url'),
    date: iso(i.pubDate),
  };
}

/* ───────────── BIRTHDAY RANKING (backup for the browser) ───────────── */
// The page ranks birthdays itself with Wikipedia pageviews; this is the fallback
// if that call fails in the browser. Returns { date, views: { "Page title": views30d } }.
async function birthdayViews() {
  const p = etParts();
  const mm = String(p.m).padStart(2, '0'), dd = String(p.d).padStart(2, '0');
  const wikiUA = { 'Api-User-Agent': 'WVTK-ShowPrep/2.0 (https://radiodoctorjd.github.io/showprep/)' };
  const births = JSON.parse(await getWiki(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/births/${mm}/${dd}`, wikiUA)).births || [];
  const titles = [...new Set(births.map(b => b.pages?.[0]?.titles?.canonical).filter(Boolean).map(t => t.replace(/_/g, ' ')))];
  const views = {};
  for (let i = 0; i < titles.length; i += 50) {
    const url = 'https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&prop=pageviews&pvipdays=30&titles='
      + encodeURIComponent(titles.slice(i, i + 50).join('|'));
    const q = JSON.parse(await getWiki(url, wikiUA));
    const norm = Object.fromEntries((q.query?.normalized || []).map(n => [n.to, n.from]));
    for (const pg of q.query?.pages || []) {
      if (pg.pageviews) views[norm[pg.title] || pg.title] = Object.values(pg.pageviews).reduce((a, v) => a + (v || 0), 0);
    }
  }
  if (!Object.keys(views).length) throw new Error('no pageviews');
  return { date: `${p.y}-${mm}-${dd}`, views };
}
async function getWiki(url, headers) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers } });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url.slice(0, 60)}`);
  return r.text();
}

/* ───────────── main ───────────── */

const jobs = {
  news: localNews,
  watercooler,
  music: musicNews,
  events,
  lottery,
  nationalDays,
  word: wordOfDay,
  birthdayViews,
};

const data = { generated: new Date().toISOString(), errors: {} };
await Promise.all(Object.entries(jobs).map(async ([key, fn]) => {
  const t0 = Date.now();
  try {
    let v = await fn();
    if (key === 'news' || key === 'music') { if (v.errors.length) data.errors[key] = v.errors.join('; '); v = v.items; }
    if (key === 'watercooler' && v.errors.length) data.errors.watercooler = v.errors.join('; ');
    data[key] = v;
    console.log(`✓ ${key.padEnd(13)} ${Array.isArray(v) ? v.length + ' items' : 'ok'}  (${Date.now() - t0} ms)`);
  } catch (e) {
    data[key] = null;
    data.errors[key] = e.message;
    console.log(`✗ ${key.padEnd(13)} ${e.message}`);
  }
}));

await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(data, null, 1));
console.log(`Wrote ${OUT}`);
// Fail the run only if nothing at all worked, so one flaky source never blocks the rest.
if (Object.keys(jobs).every(k => data[k] == null)) process.exit(1);
