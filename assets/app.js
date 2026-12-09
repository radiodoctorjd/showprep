/* ═══════════════════════════════════════════════════════════
   92.1 WVTK — Show Prep Dashboard
   Live in the browser: weather, sports, birthdays, history,
   Wikipedia most-read, random facts, dad jokes (APIs that allow it).
   From feeds.json (built every 15 min by GitHub Actions):
   news, watercooler/kickers, music, calendar, lottery,
   national days, word of the day.
   ═══════════════════════════════════════════════════════════ */
'use strict';

const CFG = {
  lat: 44.0153, lon: -73.1673, place: 'Middlebury',
  tz: 'America/New_York',
  // Newest of these wins. The first is written by the GitHub Action; the second is for local testing.
  dataUrls: [
    'https://raw.githubusercontent.com/radiodoctorjd/showprep/data/feeds.json',
    'data/feeds.json',
  ],
  favs: {
    MLB: ['BOS', 'NYY', 'NYM'],
    NBA: ['BOS', 'NY', 'NYK', 'BKN'],
    NFL: ['NE', 'NYG', 'NYJ', 'BUF'],
    NHL: ['BOS', 'MTL', 'NYR', 'NYI'],
  },
  wikiHeaders: { 'Api-User-Agent': 'WVTK-ShowPrep/2.0 (https://radiodoctorjd.github.io/showprep/)' },
};

/* ───────────── helpers ───────────── */
const $ = id => document.getElementById(id);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);
const pad = n => String(n).padStart(2, '0');

function loading(id) {
  $(id).innerHTML = '<div class="loading"><div class="spinner"></div>Loading…</div>';
}
function fail(id, msg, link) {
  $(id).innerHTML = `<div class="err">⚠ ${esc(msg)}${link ? ` — <a href="${esc(link)}" target="_blank" rel="noopener">open source</a>` : ''}</div>`;
}
function stamp(cardId, when, prefix = 'Updated') {
  const el = document.querySelector(`#${cardId} .stamp`);
  if (el) el.textContent = `${prefix} ${fmtTime(when ? new Date(when) : new Date())}`;
}
function fmtTime(d) {
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: CFG.tz });
}
/** Today's date parts in Eastern time. */
function etNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: CFG.tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hour12: false, weekday: 'short',
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, wd: p.weekday };
}
function etDateKey(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: CFG.tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const todayKey = () => etDateKey(new Date());
const tomorrowKey = () => etDateKey(new Date(Date.now() + 864e5));
function ago(iso) {
  if (!iso) return '';
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
function compact(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return Math.round(n / 1e3) + 'K';
  return String(n);
}
function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
function link(href, label) {
  return href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${label}</a>` : label;
}
function copyBtn(text, title = 'Copy for air') {
  return `<button class="copy" data-copy="${esc(text)}" title="${esc(title)}" aria-label="${esc(title)}">⧉</button>`;
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 1600);
}
function setHit(id, value, sub) {
  const el = $(id);
  if (!el) return;
  el.querySelector('.hit-value').textContent = value || '—';
  el.querySelector('.hit-sub').textContent = sub || ' ';
  el.querySelector('.hit-value').title = value || '';
}
/** Chip filter bar: chips = [{key,label,count}] */
function chipBar(group, chips, active) {
  return `<div class="chips" data-group="${group}">${chips.map(c =>
    `<button class="chip${c.key === active ? ' on' : ''}" data-chip="${esc(c.key)}">${esc(c.label)}${c.count != null ? `<span class="n">${c.count}</span>` : ''}</button>`).join('')}</div>`;
}
async function getJSON(url, opts = {}) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`${new URL(url).hostname} returned ${r.status}`);
  return r.json();
}

// Global click handling: copy buttons, chips, "more" buttons
const chipHandlers = {};
document.addEventListener('click', e => {
  const c = e.target.closest('[data-copy]');
  if (c) {
    navigator.clipboard.writeText(c.dataset.copy).then(() => toast('Copied — ready to read on air'), () => toast('Copy failed'));
    return;
  }
  const chip = e.target.closest('[data-chip]');
  if (chip) {
    const group = chip.parentElement.dataset.group;
    chipHandlers[group]?.(chip.dataset.chip);
    return;
  }
  const r = e.target.closest('[data-reload]');
  if (r) { reload(r.dataset.reload, r); }
});

/* ───────────── clock & theme ───────────── */
function tick() {
  const n = new Date();
  $('clock').textContent = n.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: CFG.tz });
  $('date-display').textContent = n.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: CFG.tz });
}
setInterval(tick, 1000); tick();
$('theme-btn').textContent = document.documentElement.dataset.theme === 'dark' ? '☀' : '☾';
$('theme-btn').addEventListener('click', () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  $('theme-btn').textContent = t === 'dark' ? '☀' : '☾';
  localStorage.setItem('showprep-theme', t);
});

/* ═════════════ SERVER FEEDS (feeds.json) ═════════════ */
let FEEDS = null;
let feedsPromise = null;

async function fetchFeeds() {
  const results = await Promise.allSettled(CFG.dataUrls.map(u =>
    fetch(u + (u.startsWith('http') ? `?t=${Math.floor(Date.now() / 60000)}` : ''), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(r.status))))));
  const ok = results.filter(r => r.status === 'fulfilled' && r.value && r.value.generated).map(r => r.value);
  if (!ok.length) throw new Error('Feed file not available yet');
  ok.sort((a, b) => b.generated.localeCompare(a.generated));
  return ok[0];
}
function feeds(force = false) {
  if (!feedsPromise || force) {
    feedsPromise = fetchFeeds().then(d => { FEEDS = d; updateFeedStatus(d); return d; })
      .catch(e => { updateFeedStatus(null); throw e; });
  }
  return feedsPromise;
}
function updateFeedStatus(d) {
  const el = $('feed-status');
  el.classList.remove('ok', 'stale', 'down');
  if (!d) { el.classList.add('down'); el.querySelector('.label').textContent = 'Feeds unavailable'; return; }
  const mins = (Date.now() - Date.parse(d.generated)) / 60000;
  el.classList.add(mins < 45 ? 'ok' : mins < 180 ? 'stale' : 'down');
  el.querySelector('.label').textContent = `Feeds updated ${ago(d.generated)}`;
  const errs = Object.entries(d.errors || {});
  el.title = (errs.length ? 'Some sources had trouble:\n' + errs.map(([k, v]) => `• ${k}: ${v}`).join('\n') : 'All server feeds OK')
    + '\nClick for feed update settings';
}
/* ═════════════ ON-DEMAND FEED UPDATES ═════════════
   GitHub's own timer is unreliable, so the page can ask GitHub to run the
   updater itself. That needs a GitHub key saved once in this browser (never in
   the site's code): a fine-grained token limited to this repo's Actions. */
const GH = { repo: 'radiodoctorjd/showprep', workflow: 'update-data.yml' };
const GH_RUN_PAGE = `https://github.com/${GH.repo}/actions/workflows/${GH.workflow}`;
const STALE_MIN = 20;
const ghKey = {
  get: () => localStorage.getItem('showprep-gh-key') || '',
  set: v => localStorage.setItem('showprep-gh-key', v.trim()),
  clear: () => localStorage.removeItem('showprep-gh-key'),
};
const feedAgeMin = () => (FEEDS ? (Date.now() - Date.parse(FEEDS.generated)) / 60000 : Infinity);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let updating = null;

function ghApi(path, opts = {}) {
  const key = ghKey.get();
  return fetch(`https://api.github.com/repos/${GH.repo}${path}`, {
    cache: 'no-store',
    ...opts,
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...opts.headers },
  });
}
/** Read feeds.json straight from GitHub's API — the public file server caches it for up to 5 minutes. */
async function fetchFeedsFresh() {
  const r = await ghApi('/contents/feeds.json?ref=data', { headers: { Accept: 'application/vnd.github.raw+json' } });
  if (!r.ok) throw new Error(`GitHub returned ${r.status}`);
  return r.json();
}
function setFeedBusy(label) {
  const el = $('feed-status');
  el.classList.remove('ok', 'stale', 'down');
  el.classList.add('busy');
  el.querySelector('.label').textContent = label;
}
/**
 * Ask GitHub to run the feed updater, wait for the new feeds.json, then redraw the feed cards.
 * quiet: no dialog or error toasts (used for automatic background updates).
 */
function requestUpdate({ quiet = false } = {}) {
  if (updating) return updating;
  if (!ghKey.get()) { if (!quiet) openUpdateDialog(); return Promise.resolve(false); }
  updating = (async () => {
    const lastDispatch = +localStorage.getItem('showprep-last-dispatch') || 0;
    let since = lastDispatch;
    try {
      setFeedBusy('Updating feeds…');
      // Don't start a second run if one was started in the last 4 minutes (another tab, or a double click)
      if (Date.now() - lastDispatch > 4 * 60e3) {
        const r = await ghApi(`/actions/workflows/${GH.workflow}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
        if ([401, 403, 404].includes(r.status)) throw Object.assign(new Error('GitHub refused the saved key'), { badKey: true });
        if (!r.ok) throw new Error(`GitHub returned ${r.status}`);
        since = Date.now();
        localStorage.setItem('showprep-last-dispatch', String(since));
      }
      // A run takes about a minute. Watch for a feeds.json newer than the request.
      const deadline = Date.now() + 4 * 60e3;
      await sleep(25e3);
      while (Date.now() < deadline) {
        try {
          const d = await fetchFeedsFresh();
          if (Date.parse(d.generated) >= since - 30e3) {
            FEEDS = d;
            feedsPromise = Promise.resolve(d);
            updateFeedStatus(d);
            await feedCards();
            if (!quiet) toast('Feeds updated');
            return true;
          }
        } catch { /* keep waiting */ }
        await sleep(8e3);
      }
      if (!quiet) toast('GitHub is slow right now — the new feeds will appear on the next refresh');
      return false;
    } catch (e) {
      if (!quiet) {
        toast(e.badKey ? 'GitHub refused the saved key — check it in Feed settings' : `Couldn't start the update: ${e.message}`);
        if (e.badKey) openUpdateDialog();
      }
      return false;
    } finally {
      updating = null;
      $('feed-status').classList.remove('busy');
      updateFeedStatus(FEEDS);
    }
  })();
  return updating;
}
/** Update automatically when this page is open and the feeds are stale (needs a saved key). */
function autoUpdateIfStale() {
  if (ghKey.get() && feedAgeMin() > STALE_MIN) requestUpdate({ quiet: true });
}

function openUpdateDialog() {
  const dlg = $('update-dialog');
  const age = FEEDS ? `The news, kickers, lottery and calendar feeds were last updated <b>${ago(FEEDS.generated)}</b>.` : 'The feeds could not be loaded.';
  $('dlg-age').innerHTML = age;
  $('dlg-key').value = '';
  $('dlg-key').placeholder = ghKey.get() ? 'A key is saved on this computer ✓' : 'github_pat_…';
  $('dlg-forget').hidden = !ghKey.get();
  $('dlg-msg').textContent = '';
  if (!dlg.open) dlg.showModal();
}
$('feed-status').addEventListener('click', e => { e.preventDefault(); openUpdateDialog(); });
$('dlg-update').addEventListener('click', () => {
  if (ghKey.get()) { $('update-dialog').close(); requestUpdate(); }
  else window.open(GH_RUN_PAGE, '_blank', 'noopener');
});
$('dlg-save').addEventListener('click', async () => {
  const v = $('dlg-key').value.trim();
  const msg = $('dlg-msg');
  if (!v) { msg.textContent = 'Paste the key first.'; return; }
  msg.textContent = 'Checking the key with GitHub…';
  const prev = ghKey.get();
  ghKey.set(v);
  try {
    const r = await ghApi(`/actions/workflows/${GH.workflow}`);
    if (!r.ok) throw new Error(r.status);
    msg.textContent = '✓ Saved. Updating the feeds now…';
    localStorage.removeItem('showprep-last-dispatch');
    setTimeout(() => $('update-dialog').close(), 900);
    requestUpdate();
  } catch (e) {
    if (prev) ghKey.set(prev); else ghKey.clear();
    msg.textContent = `GitHub didn't accept that key (${e.message}). Check that it's for the showprep repository with Actions: Read and write.`;
  }
});
$('dlg-forget').addEventListener('click', () => {
  ghKey.clear();
  $('dlg-forget').hidden = true;
  $('dlg-key').placeholder = 'github_pat_…';
  $('dlg-msg').textContent = 'Key removed from this computer.';
});

/** Render a feed-backed card, handling the "feed missing" and "this source failed" cases. */
async function fromFeed(bodyId, cardId, key, render, sourceLink) {
  try {
    const d = await feeds();
    if (d[key] == null) return fail(bodyId, `Source unavailable (${d.errors?.[key] || 'no data'})`, sourceLink);
    render(d[key], d);
    stamp(cardId, d.generated, 'As of');
  } catch (e) {
    fail(bodyId, `${e.message}. Click “Feeds” in the top bar to update them.`, sourceLink);
  }
}

/* ═════════════ WEATHER ═════════════ */
const WMO = {
  0: ['☀️', 'Sunny', '🌙', 'Clear'], 1: ['🌤️', 'Mostly sunny', '🌙', 'Mostly clear'], 2: ['⛅', 'Partly cloudy', '☁️', 'Partly cloudy'],
  3: ['☁️', 'Cloudy'], 45: ['🌫️', 'Fog'], 48: ['🌫️', 'Freezing fog'],
  51: ['🌦️', 'Light drizzle'], 53: ['🌦️', 'Drizzle'], 55: ['🌧️', 'Heavy drizzle'], 56: ['🌧️', 'Freezing drizzle'], 57: ['🌧️', 'Freezing drizzle'],
  61: ['🌧️', 'Light rain'], 63: ['🌧️', 'Rain'], 65: ['🌧️', 'Heavy rain'], 66: ['🌧️', 'Freezing rain'], 67: ['🌧️', 'Heavy freezing rain'],
  71: ['🌨️', 'Light snow'], 73: ['🌨️', 'Snow'], 75: ['❄️', 'Heavy snow'], 77: ['🌨️', 'Snow grains'],
  80: ['🌦️', 'Showers'], 81: ['🌧️', 'Rain showers'], 82: ['⛈️', 'Heavy showers'], 85: ['🌨️', 'Snow showers'], 86: ['❄️', 'Heavy snow showers'],
  95: ['⛈️', 'Thunderstorms'], 96: ['⛈️', 'Storms with hail'], 99: ['⛈️', 'Severe storms with hail'],
};
function wx(code, night = false) {
  const w = WMO[code] || ['🌡️', 'Unknown'];
  return night && w[2] ? { icon: w[2], text: w[3] } : { icon: w[0], text: w[1] };
}
const SNOWY = c => [71, 73, 75, 77, 85, 86].includes(c);
const WET = c => c >= 51;
const compass = deg => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
function clock12(localIso) { // "2026-12-08T07:11" → "7:11 AM"
  const [h, m] = localIso.slice(11, 16).split(':').map(Number);
  return `${(h % 12) || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}
function dominant(codes) {
  // the most "significant" weather wins ties, so a snowy hour isn't hidden by cloudy ones
  const f = {};
  codes.forEach(c => { f[c] = (f[c] || 0) + 1; });
  return +Object.keys(f).sort((a, b) => (f[b] - f[a]) || (b - a))[0];
}
function precipWord(code, temp) {
  if (SNOWY(code) || temp <= 33) return 'snow';
  if ([56, 57, 66, 67].includes(code)) return 'freezing rain';
  return 'rain';
}

async function loadWeather() {
  loading('body-weather');
  try {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + CFG.lat + '&longitude=' + CFG.lon
      + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,is_day'
      + '&hourly=temperature_2m,weather_code,precipitation_probability,wind_gusts_10m'
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,snowfall_sum,rain_sum,sunrise,sunset,daylight_duration,wind_gusts_10m_max'
      + '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York&forecast_days=7&past_days=1';
    const [w, alerts] = await Promise.all([
      getJSON(url),
      getJSON(`https://api.weather.gov/alerts/active?point=${CFG.lat},${CFG.lon}`, { headers: { Accept: 'application/geo+json' } }).catch(() => null),
    ]);
    const c = w.current, D = w.daily, H = w.hourly;
    const today = todayKey();
    const ti = D.time.indexOf(today); // index of today in daily (yesterday is ti-1 because past_days=1)
    const nowHourKey = c.time.slice(0, 13);

    // Hourly slices for the on-air script
    const hourly = H.time.map((t, i) => ({ t, temp: H.temperature_2m[i], code: H.weather_code[i], pp: H.precipitation_probability[i] ?? 0, gust: H.wind_gusts_10m[i] ?? 0 }));
    const between = (fromKey, toKey) => hourly.filter(h => h.t >= fromKey && h.t < toKey);
    const tmr = D.time[ti + 1];
    const day2 = D.time[ti + 2];
    const segs = {
      rest: between(nowHourKey, `${today}T18`),
      tonight: between(nowHourKey > `${today}T18` ? nowHourKey : `${today}T18`, `${tmr}T07`),
      tomorrow: between(`${tmr}T07`, `${tmr}T18`),
      tomorrowNight: between(`${tmr}T18`, `${day2}T07`),
      day2: between(`${day2}T07`, `${day2}T18`),
    };
    const summarize = (hrs, kind, dIdx) => {
      if (!hrs.length) return null;
      const code = dominant(hrs.map(h => h.code));
      const night = kind === 'low';
      const temp = kind === 'high'
        ? Math.round(dIdx != null ? D.temperature_2m_max[dIdx] : Math.max(...hrs.map(h => h.temp)))
        : Math.round(Math.min(...hrs.map(h => h.temp)));
      const pp = Math.max(...hrs.map(h => h.pp));
      const gust = Math.max(...hrs.map(h => h.gust));
      const word = precipWord(code, temp);
      let s = `${wx(code, night).text}, ${kind} ${temp}°.`;
      if (pp >= 70) s += ` ${word[0].toUpperCase() + word.slice(1)} likely (${pp}%).`;
      else if (pp >= 25) s += ` ${pp}% chance of ${word}.`;
      if (dIdx != null && D.snowfall_sum[dIdx] >= 0.5) s += ` ${D.snowfall_sum[dIdx] >= 1 ? 'Around ' + Math.round(D.snowfall_sum[dIdx]) : 'Under an'} inch${D.snowfall_sum[dIdx] >= 1.5 ? 'es' : ''} of snow possible.`;
      if (gust >= 30) s += ` Gusts to ${Math.round(gust)} mph.`;
      return s;
    };
    const hourNow = etNow().h;
    const script = [];
    if (hourNow < 15 && segs.rest.length) script.push(['Today', summarize(segs.rest, 'high', ti)]);
    script.push(['Tonight', summarize(segs.tonight, 'low')]);
    script.push([new Date(tmr + 'T12:00').toLocaleDateString('en-US', { weekday: 'long' }), summarize(segs.tomorrow, 'high', ti + 1)]);
    if (hourNow >= 15) script.push([new Date(tmr + 'T12:00').toLocaleDateString('en-US', { weekday: 'long' }) + ' night', summarize(segs.tomorrowNight, 'low')]);
    const scriptLines = script.filter(s => s[1]);
    const scriptText = `${CFG.place} forecast — ` + scriptLines.map(([k, v]) => `${k}: ${v}`).join(' ') + ` Right now it's ${Math.round(c.temperature_2m)}°.`;

    // Sun
    const rise = D.sunrise[ti], set = D.sunset[ti];
    const dl = D.daylight_duration[ti], dlY = D.daylight_duration[ti - 1];
    const dlDiff = Math.round((dl - dlY) / 60 * 10) / 10;
    const dlText = `${Math.floor(dl / 3600)}h ${Math.round((dl % 3600) / 60)}m of daylight`;
    const dlDelta = isFinite(dlDiff) ? `${dlDiff >= 0 ? '+' : '−'}${Math.abs(dlDiff) < 1 ? Math.round(Math.abs(dlDiff) * 60) + 's' : Math.abs(dlDiff).toFixed(0) + 'm'} vs. yesterday` : '';

    // Alerts
    const active = (alerts?.features || []).map(f => f.properties).filter(p => p && p.status === 'Actual');
    const alertHTML = active.slice(0, 3).map(p =>
      `<div class="alert">⚠ <strong>${esc(p.event)}</strong> — ${esc((p.headline || '').replace(/ by NWS.*$/, ''))}</div>`).join('');

    const now = wx(c.weather_code, !c.is_day);
    const days = D.time.slice(ti, ti + 7).map((t, k) => {
      const i = ti + k;
      const d = new Date(t + 'T12:00');
      const snow = D.snowfall_sum[i];
      return `<div class="wx-day${k === 0 ? ' today' : ''}">
        <div class="dn">${k === 0 ? 'Today' : d.toLocaleDateString('en-US', { weekday: 'short' })}</div>
        <div class="dd">${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div>
        <div class="di">${wx(D.weather_code[i]).icon}</div>
        <div class="hi">${Math.round(D.temperature_2m_max[i])}°</div>
        <div class="lo">${Math.round(D.temperature_2m_min[i])}°</div>
        <div class="dc">${esc(wx(D.weather_code[i]).text)}</div>
        <div class="pp">${D.precipitation_probability_max[i] >= 20 ? `💧 ${D.precipitation_probability_max[i]}%` : ''}${snow >= 0.5 ? ` · ${snow >= 1 ? Math.round(snow) : '<1'}″` : ''}</div>
      </div>`;
    }).join('');

    $('body-weather').innerHTML = alertHTML + `<div class="wx">
      <div class="wx-now">
        <div class="icon">${now.icon}</div>
        <div>
          <div class="big">${Math.round(c.temperature_2m)}°</div>
          <div class="cond">${esc(now.text)}</div>
          <div class="meta">Feels like ${Math.round(c.apparent_temperature)}° · Humidity ${c.relative_humidity_2m}%<br>
            Wind ${compass(c.wind_direction_10m)} ${Math.round(c.wind_speed_10m)} mph${c.wind_gusts_10m >= 15 ? `, gusts ${Math.round(c.wind_gusts_10m)}` : ''}</div>
        </div>
      </div>
      <div class="wx-script">
        <div class="liner"><div class="txt"><span class="lbl">On-air forecast</span>${scriptLines.map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`).join('<br>')}</div>${copyBtn(scriptText)}</div>
        <div class="wx-sun">
          <span>🌅 Sunrise <b>${clock12(rise)}</b></span><span>🌇 Sunset <b>${clock12(set)}</b></span>
          <span>${dlText}${dlDelta ? ` (${dlDelta})` : ''}</span>
        </div>
      </div>
      <div class="wx-days">${days}</div>
    </div>`;
    stamp('card-weather');
    setHit('hit-weather', `${Math.round(c.temperature_2m)}° ${now.text}`, `Feels ${Math.round(c.apparent_temperature)}° · H ${Math.round(D.temperature_2m_max[ti])}° L ${Math.round(D.temperature_2m_min[ti])}°`);
    setHit('hit-sun', `${clock12(rise).replace(' AM', 'a')} · ${clock12(set).replace(' PM', 'p')}`, `${dlText}${dlDelta ? ` (${dlDelta.replace(' vs. yesterday', '')})` : ''}`);
  } catch (e) { fail('body-weather', e.message); }
}

/* ═════════════ WATERCOOLER & KICKERS ═════════════ */
const WC_COLS = [
  { key: 'kickers', title: 'Kickers & oddities', ico: '🤪', color: '#E11D48' },
  { key: 'feelgood', title: 'Feel-good', ico: '💛', color: '#16A34A' },
  { key: 'buzz', title: 'Celebrity & TV buzz', ico: '⭐', color: '#9333EA' },
  { key: 'talk', title: 'Studies, surveys & talk topics', ico: '💬', color: '#2563EB' },
];
let wcShown = 10;

function renderWatercooler(wc) {
  const col = c => {
    const items = wc[c.key] || [];
    const rows = items.slice(0, wcShown).map(s => `<div class="row">
      ${s.image ? `<img class="thumb" src="${esc(s.image)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
      <div class="main">
        <div class="t">${link(s.link, esc(s.title))}</div>
        ${s.summary ? `<div class="d clamp2">${esc(s.summary)}</div>` : ''}
        <div class="m"><span>${esc(s.source)}</span><span>· ${ago(s.published)}</span></div>
      </div>
      ${copyBtn(s.title + (s.summary ? ' — ' + s.summary : ''), 'Copy story')}
    </div>`).join('');
    return `<div class="wc-col" style="--wc:${c.color}">
      <div class="wc-h"><span class="wc-ico">${c.ico}</span>${esc(c.title)}<span class="n">${items.length}</span></div>
      <div class="scroll" style="max-height:640px">${rows || '<div class="empty">Nothing fresh right now.</div>'}</div>
    </div>`;
  };
  const longest = Math.max(...WC_COLS.map(c => (wc[c.key] || []).length));
  $('body-watercooler').innerHTML = `<div class="wc-cols">${WC_COLS.map(col).join('')}</div>`
    + (longest > wcShown ? `<button class="more-btn" id="wc-more">Show more stories</button>` : '')
    + '<div class="src" style="margin-top:8px">Screened to leave out crime, deaths and politics · Sources: UPI Odd News, Oddity Central, Good News Network, Sunny Skyz, Upworthy, People, E! News, Entertainment Weekly, TMZ, Mental Floss and others via Google News</div>';
  $('wc-more')?.addEventListener('click', () => { wcShown += 8; renderWatercooler(wc); });
  const top = wc.kickers?.[0] || wc.feelgood?.[0];
  if (top) setHit('hit-kicker', top.title, `${top.source} · ${ago(top.published)}`);
}
const loadWatercooler = () => fromFeed('body-watercooler', 'card-watercooler', 'watercooler', renderWatercooler);

/* ═════════════ BIRTHDAYS ═════════════ */
const BDAY_CATS = [
  { key: 'music', label: 'Music', re: /\b(singer|musician|rapper|guitarist|drummer|bassist|songwriter|composer|band|DJ|pianist|keyboardist|vocalist|record producer|violinist|saxophonist|trumpeter|frontman|lyricist|conductor)\b/i },
  { key: 'screen', label: 'Film & TV', re: /\b(actor|actress|comedian|director|filmmaker|television|presenter|host|screenwriter|model|broadcaster|personality|producer|voice)\b/i },
  { key: 'sports', label: 'Sports', re: /\b(player|athlete|footballer|wrestler|boxer|racing|driver|golfer|tennis|skater|coach|pitcher|quarterback|swimmer|olympic|cyclist|skier|fighter|basketball|baseball|hockey|football|soccer|sprinter|jockey|gymnast|manager|outfielder|infielder|linebacker|catcher)\b/i },
];
let BDAYS = [];
let bdayFilter = 'all';
let bdayShown = 12;

function bdayCategory(p) {
  const s = p.desc;
  for (const c of BDAY_CATS) if (c.re.test(s)) return c.key;
  return 'other';
}
function knownFor(extract = '') {
  const clean = extract.replace(/\s*\([^()]*(\([^()]*\)[^()]*)*\)/g, '').replace(/\s+/g, ' ').trim();
  const sentences = (clean.match(/[^.!?]+(?:[.!?](?!\w)|$)/g) || [clean]).map(x => x.trim()).filter(Boolean);
  // The first sentence usually just restates the description ("X is an American actress.") — skip it if there's more
  if (sentences.length > 1 && /\b(is|was) (an?|the)\b/.test(sentences[0]) && sentences[0].length < 140) sentences.shift();
  let out = sentences[0] || '';
  if (out.length < 90 && sentences[1]) out += ' ' + sentences[1];
  if (out.length > 230) out = out.slice(0, out.lastIndexOf(' ', 228)) + '…';
  return out.trim();
}

async function loadBirthdays() {
  loading('body-birthdays');
  try {
    const { y, m, d } = etNow();
    const data = await getJSON(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/births/${pad(m)}/${pad(d)}`, { headers: CFG.wikiHeaders });
    const people = [];
    const seen = new Set();
    for (const b of data.births || []) {
      const p = b.pages?.[0];
      if (!p || !b.year || seen.has(p.titles.canonical)) continue;
      const desc = p.description || '';
      // living people only: skip "(1920–2001)" style descriptions and the very old
      if (/\b\d{3,4}\s*[–-]\s*\d{2,4}\b/.test(desc) || /\bdied\b/i.test(desc) || y - b.year > 105 || y - b.year < 14) continue;
      seen.add(p.titles.canonical);
      people.push({
        name: p.titles.normalized.replace(/\s*\(.*\)$/, ''),
        title: p.titles.canonical.replace(/_/g, ' '),
        desc: desc.replace(/\s*\((born )?\d{4}\)\s*$/, ''),
        extract: p.extract || '',
        thumb: p.thumbnail?.source || '',
        url: p.content_urls?.desktop?.page || '',
        age: y - b.year,
        year: b.year,
        views: 0,
      });
    }
    if (!people.length) throw new Error('No birthdays returned');

    // Rank by how much people are reading about them (last 30 days of Wikipedia pageviews)
    const chunks = [];
    for (let i = 0; i < people.length; i += 50) chunks.push(people.slice(i, i + 50));
    const byTitle = Object.fromEntries(people.map(p => [p.title, p]));
    await Promise.all(chunks.map(async ch => {
      try {
        const q = await getJSON('https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*&prop=pageviews&pvipdays=30&titles='
          + encodeURIComponent(ch.map(p => p.title).join('|')), { headers: CFG.wikiHeaders });
        const norm = Object.fromEntries((q.query.normalized || []).map(n => [n.to, n.from]));
        for (const pg of q.query.pages || []) {
          const person = byTitle[pg.title] || byTitle[norm[pg.title]];
          if (person && pg.pageviews) person.views = Object.values(pg.pageviews).reduce((a, v) => a + (v || 0), 0);
        }
      } catch { /* ranking is best-effort; keep Wikipedia's order */ }
    }));
    // If the browser couldn't get pageviews, use the ones the feed updater collected
    if (!people.some(p => p.views)) {
      const fv = await feeds().then(f => (f.birthdayViews?.date === todayKey() ? f.birthdayViews.views : null)).catch(() => null);
      if (fv) people.forEach(p => { p.views = fv[p.title] || 0; });
    }
    // Last resort: favor people with a photo and a longer article
    if (!people.some(p => p.views)) {
      people.forEach(p => {
        p.views = p.extract.length + (p.thumb ? 400 : 0) + (/\b(American|Canadian|British|English)\b/.test(p.desc) ? 500 : 0)
          + (/\b(singer|musician|actor|actress|comedian|rapper|guitarist|songwriter|host)\b/i.test(p.desc) ? 600 : 0);
      });
    }
    people.sort((a, b) => b.views - a.views);
    people.forEach(p => { p.cat = bdayCategory(p); p.kf = knownFor(p.extract); });
    BDAYS = people;
    bdayShown = 12;
    renderBirthdays();
    stamp('card-birthdays');
    const top = people[0];
    setHit('hit-bday', `${top.name}, ${top.age}`, top.desc);
  } catch (e) {
    fail('body-birthdays', e.message, 'https://www.famousbirthdays.com/');
  }
}
chipHandlers.bday = key => { bdayFilter = key; bdayShown = 12; renderBirthdays(); };
function renderBirthdays() {
  const list = bdayFilter === 'all' ? BDAYS : BDAYS.filter(p => p.cat === bdayFilter);
  const count = k => (k === 'all' ? BDAYS.length : BDAYS.filter(p => p.cat === k).length);
  const chips = [{ key: 'all', label: 'All' }, ...BDAY_CATS, { key: 'other', label: 'Other' }]
    .map(c => ({ key: c.key, label: c.label, count: count(c.key) }));
  const rows = list.slice(0, bdayShown).map(p => {
    const liner = `Happy ${ordinal(p.age)} birthday to ${p.name}${p.desc ? `, ${p.desc.replace(/^(an?|the) /i, '')}` : ''}.`;
    return `<div class="bday">
      ${p.thumb ? `<img class="pic" src="${esc(p.thumb)}" alt="" loading="lazy">` : `<div class="pic ph">${esc(p.name[0])}</div>`}
      <div class="who">
        <div class="nm">${link(p.url, esc(p.name))}</div>
        <div class="desc">${esc(p.desc)}</div>
        ${p.kf ? `<div class="kf">${esc(p.kf)}</div>` : ''}
      </div>
      <div class="age"><div class="n">${p.age}</div><div class="l">today</div>${copyBtn(liner, 'Copy birthday liner')}</div>
    </div>`;
  }).join('');
  const { m, d } = etNow();
  const dateLabel = new Date(2000, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  $('body-birthdays').innerHTML = chipBar('bday', chips, bdayFilter)
    + `<div class="src" style="margin:-4px 0 6px">Born on ${dateLabel} · ranked by how often people are looking them up</div>`
    + `<div class="scroll" style="max-height:640px">${rows || '<div class="empty">Nobody in this category today.</div>'}</div>`
    + (list.length > bdayShown ? `<button class="more-btn" id="bday-more">Show ${Math.min(15, list.length - bdayShown)} more (${list.length - bdayShown} left)</button>` : '');
  $('bday-more')?.addEventListener('click', () => { bdayShown += 15; renderBirthdays(); });
}

/* ═════════════ LOCAL NEWS ═════════════ */
let newsFilter = 'all';
chipHandlers.news = k => { newsFilter = k; renderNews(FEEDS.news); };
function renderNews(items) {
  const sources = [...new Set(items.map(i => i.source))];
  const chips = [{ key: 'all', label: 'All', count: items.length }, ...sources.map(s => ({ key: s, label: s.replace('Addison Independent', 'Addy Indy'), count: items.filter(i => i.source === s).length }))];
  const list = newsFilter === 'all' ? items : items.filter(i => i.source === newsFilter);
  $('body-news').innerHTML = chipBar('news', chips, newsFilter) + `<div class="scroll">${list.slice(0, 30).map(n => `<div class="row"><div class="main">
      <div class="m" style="margin:0 0 3px"><span class="tag">${esc(n.source)}</span><span>${ago(n.published)}</span></div>
      <div class="t">${link(n.link, esc(n.title))}</div>
      ${n.summary ? `<div class="d clamp2">${esc(n.summary)}</div>` : ''}
    </div></div>`).join('')}</div>`;
}
const loadNews = () => fromFeed('body-news', 'card-news', 'news', renderNews);

/* ═════════════ LOTTERY ═════════════ */
function bigMoney(str, value) {
  const n = value || +String(str || '').replace(/[^\d]/g, '');
  if (!n) return { html: esc(str || '—'), words: str || '' };
  if (n >= 1e9) { const v = (n / 1e9).toFixed(2).replace(/\.?0+$/, ''); return { html: `$${v} <small>Billion</small>`, words: `$${v} billion` }; }
  if (n >= 1e6) { const v = (n / 1e6).toFixed(1).replace(/\.0$/, ''); return { html: `$${v} <small>Million</small>`, words: `$${v} million` }; }
  return { html: esc(str), words: str };
}
function drawWhen(dateKey, schedule) {
  if (!dateKey) return { text: '', tonight: false, spoken: '' };
  const time = (schedule.match(/\d{1,2}:\d{2}\s*[AP]M/i) || [''])[0];
  if (dateKey === todayKey()) return { text: `TONIGHT${time ? ' · ' + time : ''}`, tonight: true, spoken: 'tonight' };
  const d = new Date(dateKey + 'T12:00');
  const wd = d.toLocaleDateString('en-US', { weekday: 'long' });
  if (dateKey === tomorrowKey()) return { text: `Tomorrow · ${wd}`, tonight: false, spoken: `tomorrow` };
  return { text: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }), tonight: false, spoken: `${wd}` };
}
function balls(nums, cls = '') { return nums.map(n => `<span class="ball ${cls}">${esc(n)}</span>`).join(''); }
function shortDate(key) { return key ? new Date(key + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' }) : ''; }

function renderLottery(games) {
  const big = games.filter(g => g.big && !g.error);
  const tiles = big.map(g => {
    const when = drawWhen(g.nextDraw, g.schedule);
    const money = bigMoney(g.jackpot, g.jackpotValue);
    return `<div class="jp" style="--g:${g.bonusColor}">
      <div class="g">${esc(g.name.replace('Tri-State ', ''))}</div>
      <div class="amt">${money.html}</div>
      <div class="nx${when.tonight ? ' tonight' : ''}">${esc(when.text || 'Next draw TBA')}</div>
    </div>`;
  }).join('');

  // On-air liner, biggest jackpot first
  const sorted = [...big].filter(g => g.jackpotValue).sort((a, b) => b.jackpotValue - a.jackpotValue);
  const liner = sorted.map(g => {
    const w = drawWhen(g.nextDraw, g.schedule);
    return `${g.name.replace('Tri-State ', 'Tri-State ')} is at an estimated ${bigMoney(g.jackpot, g.jackpotValue).words}${w.spoken ? ` for ${w.spoken === 'tonight' ? "tonight's" : w.spoken === 'tomorrow' ? "tomorrow's" : w.spoken + "'s"} drawing` : ''}`;
  });
  const linerText = liner.length ? `Lottery jackpots: ${liner.join('; ')}.` : '';
  if (sorted[0]) {
    const w = drawWhen(sorted[0].nextDraw, sorted[0].schedule);
    setHit('hit-jackpot', `${sorted[0].name.replace('Tri-State ', '')} ${bigMoney(sorted[0].jackpot, sorted[0].jackpotValue).words}`, w.text ? `Next draw: ${w.text.replace('TONIGHT', 'Tonight')}` : '');
  }

  const rows = games.map(g => {
    if (g.error) return `<div class="draw"><div class="gn">${esc(g.name)}</div><div class="extra">${link(g.url, 'check vtlottery.com →')}</div></div>`;
    if (g.pick) {
      const eve = g.draws.find(x => x.label === 'Evening');
      const day = g.draws.find(x => x.label === 'Day');
      const part = x => x ? `<span><span class="pl">${x.label === 'Day' ? 'Midday' : 'Evening'} ${shortDate(x.date).replace(/^\w+, /, '')}</span>${balls(x.numbers, 'd')}</span>` : '';
      return `<div class="draw"><div class="gn">${link(g.url, esc(g.name))}</div><div class="gd">${esc(g.schedule)}</div>
        <div class="balls pick-pair">${part(day)}${part(eve)}</div></div>`;
    }
    const extra = g.multiplier ? `<span class="mult">x${g.multiplier}</span>` : '';
    const prize = !g.jackpot && g.topPrize ? `Top prize ${esc(g.topPrize)}` : '';
    return `<div class="draw">
      <div><span class="gn">${link(g.url, esc(g.name))}</span> <span class="gd">· ${esc(shortDate(g.drawDate))}</span></div>
      <div class="extra">${prize}</div>
      <div class="balls">${balls(g.numbers)}${g.bonus ? `<span class="ball b" style="background:${g.bonusColor}" title="${esc(g.bonusName)}">${esc(g.bonus)}</span>` : ''}${extra}</div>
    </div>`;
  }).join('');

  $('body-lottery').innerHTML = `<div class="jackpots">${tiles}</div>`
    + (linerText ? `<div class="liner"><div class="txt"><span class="lbl">Jackpot read</span>${esc(linerText)}</div>${copyBtn(linerText)}</div>` : '')
    + `<div class="sub-h" style="margin-top:14px">Latest winning numbers</div><div class="draws" style="margin-top:0">${rows}</div>
    <div class="src" style="margin-top:8px">Source: <a href="https://vtlottery.com/" target="_blank" rel="noopener">Vermont Lottery</a> · Colored ball = Powerball / Mega Ball / Megaball / Millionaire Ball</div>`;
}
const loadLottery = () => fromFeed('body-lottery', 'card-lottery', 'lottery', renderLottery, 'https://vtlottery.com/');

/* ═════════════ SPORTS (ESPN) ═════════════ */
const LEAGUES = [
  { name: 'NFL', path: 'football/nfl' },
  { name: 'NBA', path: 'basketball/nba' },
  { name: 'NHL', path: 'hockey/nhl' },
  { name: 'MLB', path: 'baseball/mlb' },
];
function espnDate(d) { return etDateKey(d).replace(/-/g, ''); }

async function loadSports(quiet = false) {
  if (!quiet) loading('body-sports');
  try {
    const today = espnDate(new Date());
    const yest = espnDate(new Date(Date.now() - 864e5));
    const reqs = LEAGUES.flatMap(l => [yest, today].map(day =>
      getJSON(`https://site.api.espn.com/apis/site/v2/sports/${l.path}/scoreboard?dates=${day}&limit=100`)
        .then(d => ({ l, day, events: d.events || [] }))));
    const res = await Promise.allSettled(reqs);
    if (res.every(r => r.status === 'rejected')) throw new Error('ESPN scores unavailable right now');
    let html = '';
    let liveCount = 0;
    for (const l of LEAGUES) {
      const favs = CFG.favs[l.name];
      const games = res.filter(r => r.status === 'fulfilled' && r.value.l === l).flatMap(r => r.value.events.map(ev => ({ ev, day: r.value.day })))
        .filter(({ ev }) => (ev.competitions?.[0]?.competitors || []).some(t => favs.includes(t.team?.abbreviation)))
        .filter(({ ev, day }) => day === today || ev.status?.type?.state === 'post');
      const uniq = [...new Map(games.map(g => [g.ev.id, g])).values()];
      if (!uniq.length) continue;
      html += `<div class="league">${l.name}</div>`;
      for (const { ev, day } of uniq) {
        const comp = ev.competitions[0];
        const st = ev.status.type;
        if (st.state === 'in') liveCount++;
        const side = ha => {
          const t = comp.competitors.find(x => x.homeAway === ha) || comp.competitors[ha === 'home' ? 0 : 1];
          const cls = [ha, st.state === 'post' ? (t.winner ? 'win' : 'lose') : '', favs.includes(t.team.abbreviation) ? 'fav' : ''].join(' ');
          const rec = t.records?.[0]?.summary;
          return `<div class="team ${cls}">
            ${t.team.logo ? `<img src="${esc(t.team.logo)}" alt="" loading="lazy">` : ''}
            <div><div class="ab">${esc(t.team.abbreviation)}</div>${rec ? `<div class="rec">${esc(rec)}</div>` : ''}</div>
            ${st.state !== 'pre' ? `<div class="sc">${esc(t.score)}</div>` : ''}
          </div>`;
        };
        const tv = comp.broadcasts?.flatMap(b => b.names || [])[0] || comp.geoBroadcasts?.[0]?.media?.shortName || '';
        let status;
        if (st.state === 'pre') status = `<div class="gstat">${day === today ? 'Today' : ''} ${fmtTime(new Date(ev.date))}${tv ? `<span class="tv">${esc(tv)}</span>` : ''}</div>`;
        else if (st.state === 'in') status = `<div class="gstat live">● ${esc(st.shortDetail)}${tv ? `<span class="tv">${esc(tv)}</span>` : ''}</div>`;
        else status = `<div class="gstat">${esc(st.shortDetail || 'Final')}<span class="tv">${day === today ? 'Today' : 'Last night'}</span></div>`;
        html += `<div class="game">${side('away')}${status}${side('home')}</div>`;
      }
    }
    $('body-sports').innerHTML = html
      ? `<div class="scroll">${html}</div><div class="src" style="margin-top:8px">Your teams: ${Object.entries(CFG.favs).map(([k, v]) => `${k} ${[...new Set(v)].join('/')}`).join(' · ')} · Source: ESPN</div>`
      : '<div class="empty">No games for your teams last night or today.</div>';
    stamp('card-sports');
    // poll faster while games are live
    clearTimeout(loadSports._t);
    loadSports._t = setTimeout(() => loadSports(true), liveCount ? 60e3 : 5 * 60e3);
  } catch (e) { fail('body-sports', e.message); }
}

/* ═════════════ COMMUNITY CALENDAR ═════════════ */
let evShown = 14;
function renderEvents(items) {
  const startToday = todayKey();
  const upcoming = items.filter(e => e.start && etDateKey(new Date(e.start)) >= startToday);
  if (!upcoming.length) { $('body-events').innerHTML = '<div class="empty">No upcoming events listed.</div>' + calLinks(); return; }
  let html = '';
  let lastDay = '';
  upcoming.slice(0, evShown).forEach(e => {
    const d = new Date(e.start);
    const key = etDateKey(d);
    if (key !== lastDay) {
      lastDay = key;
      const label = key === startToday ? 'Today' : key === tomorrowKey() ? 'Tomorrow' : '';
      html += `<div class="ev-day">${label ? label + ' · ' : ''}${d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: CFG.tz })}</div>`;
    }
    html += `<div class="ev"><div class="tm">${fmtTime(d).replace(':00', '')}</div><div>
      <div class="t">${link(e.link, esc(e.title))}</div>
      ${e.venue ? `<div class="v">📍 ${esc(e.venue)}</div>` : ''}
    </div></div>`;
  });
  $('body-events').innerHTML = `<div class="scroll">${html}</div>`
    + (upcoming.length > evShown ? `<button class="more-btn" id="ev-more">Show more (${upcoming.length - evShown} left)</button>` : '')
    + calLinks();
  $('ev-more')?.addEventListener('click', () => { evShown += 14; renderEvents(items); });
}
function calLinks() {
  return `<div class="src" style="margin-top:10px">More: <a href="https://www.921wvtk.com/events/" target="_blank" rel="noopener">921wvtk.com calendar</a> · <a href="https://frontporchforum.com/middlebury/calendar?area_id=middlebury&neighbor_areas=true" target="_blank" rel="noopener">Front Porch Forum</a></div>`;
}
const loadEvents = () => fromFeed('body-events', 'card-events', 'events', renderEvents, 'https://www.921wvtk.com/events/');

/* ═════════════ MUSIC NEWS ═════════════ */
function renderMusic(items) {
  $('body-music').innerHTML = `<div class="scroll">${items.slice(0, 20).map(n => `<div class="row"><div class="main">
      <div class="t">${link(n.link, esc(n.title))}</div>
      ${n.summary ? `<div class="d clamp2">${esc(n.summary.replace(/\s*Continue reading…$/, ''))}</div>` : ''}
      <div class="m"><span>${esc(n.source)}</span><span>· ${ago(n.published)}</span></div>
    </div></div>`).join('')}</div>`;
}
const loadMusic = () => fromFeed('body-music', 'card-music', 'music', renderMusic, 'https://ultimateclassicrock.com/');

/* ═════════════ TODAY IN HISTORY ═════════════ */
const HIST = {
  boost: ['united states', 'american', 'u.s.', 'president', 'nasa', 'apollo', 'space', 'moon', 'world war', 'civil war', 'independence', 'constitution',
    'congress', 'supreme court', 'assassinat', 'invent', 'patent', 'first', 'record', 'vermont', 'new england', 'boston', 'new york'],
  pop: /\b(album|song|single|band|singer|beatles|elvis|rolling stones|concert|billboard|grammy|record(ed)?|music|film|movie|premiere|television|tv|broadcast|radio|oscar|emmy|hollywood|broadway|comic|disney|game show|sitcom|rock|pop|hit)\b/i,
  us: /\b(united states|american|u\.s\.|president|congress|senate|supreme court|new york|california|texas|vermont|washington, d\.c\.|nasa|white house)\b/i,
  penalty: ['cricket', 'formula one', 'bundesliga', 'premier league', 'rugby', 'serie a', 'la liga', 'prime minister of'],
};
let HISTORY = [];
let histFilter = 'top';
chipHandlers.hist = k => { histFilter = k; renderHistory(); };

async function loadHistory() {
  loading('body-history');
  try {
    const { m, d } = etNow();
    const data = await getJSON(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/${pad(m)}/${pad(d)}`, { headers: CFG.wikiHeaders });
    HISTORY = (data.events || []).map(e => {
      const t = (e.text || '').toLowerCase();
      let score = 0;
      HIST.boost.forEach(k => { if (t.includes(k)) score += 50; });
      HIST.penalty.forEach(k => { if (t.includes(k)) score -= 80; });
      if (HIST.pop.test(e.text)) score += 60;
      if (e.year >= 1950) score += 20;
      if (e.year >= 1970) score += 15;
      const page = e.pages?.[0];
      return { year: e.year, text: e.text, url: page?.content_urls?.desktop?.page, score, pop: HIST.pop.test(e.text), us: HIST.us.test(e.text) };
    });
    renderHistory();
    stamp('card-history');
  } catch (e) { fail('body-history', e.message); }
}
function renderHistory() {
  let list;
  if (histFilter === 'top') {
    // best-scoring event from each era, then fill with the next best
    const sorted = [...HISTORY].sort((a, b) => b.score - a.score);
    const eras = [[0, 1800], [1800, 1900], [1900, 1945], [1945, 1970], [1970, 1990], [1990, 2010], [2010, 3000]];
    const pick = new Set();
    eras.forEach(([lo, hi]) => { const e = sorted.find(x => x.year >= lo && x.year < hi && x.score > 0); if (e) pick.add(e); });
    for (const e of sorted) { if (pick.size >= 10) break; pick.add(e); }
    list = [...pick];
  } else if (histFilter === 'pop') list = HISTORY.filter(e => e.pop);
  else if (histFilter === 'us') list = HISTORY.filter(e => e.us);
  else list = HISTORY;
  list = [...list].sort((a, b) => a.year - b.year);
  const chips = [
    { key: 'top', label: 'Top picks' },
    { key: 'pop', label: 'Music & pop culture', count: HISTORY.filter(e => e.pop).length },
    { key: 'us', label: 'U.S.', count: HISTORY.filter(e => e.us).length },
    { key: 'all', label: 'All', count: HISTORY.length },
  ];
  const y = etNow().y;
  $('body-history').innerHTML = chipBar('hist', chips, histFilter) + `<div class="scroll">${list.map(e => `<div class="row">
      <div class="yr">${e.year}</div>
      <div class="main"><div class="d" style="color:var(--ink);font-size:14px;margin:0">${link(e.url, esc(e.text))}</div>
      <div class="m">${y - e.year} years ago</div></div>
    </div>`).join('') || '<div class="empty">Nothing in this category today.</div>'}</div>
    <div class="src" style="margin-top:8px">Source: Wikipedia “On this day”</div>`;
}

/* ═════════════ NATIONAL DAYS ═════════════ */
function renderDays(nd) {
  const row = x => `<div class="nd${/^national /i.test(x.name) ? ' us' : ''}">
    ${x.image ? `<img src="${esc(x.image)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : ''}
    <div><div class="t">${link(x.link, esc(x.name))}</div>${x.category ? `<div class="k">${esc(x.category)}</div>` : ''}</div>
  </div>`;
  const fun = nd.today.filter(x => /^national /i.test(x.name));
  const liner = fun.length ? `Today is ${fun.slice(0, 3).map(x => x.name).join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : '';
  $('body-days').innerHTML = (liner ? `<div class="liner" style="margin-bottom:10px"><div class="txt"><span class="lbl">Say it</span>${esc(liner)}</div>${copyBtn(liner)}</div>` : '')
    + `<div class="scroll" style="max-height:440px">${nd.today.map(row).join('')}</div>`
    + (nd.tomorrow?.length ? `<details style="margin-top:10px"><summary class="sub-h" style="cursor:pointer;margin:0">Coming up tomorrow (${nd.tomorrow.length})</summary>${nd.tomorrow.map(row).join('')}</details>` : '')
    + '<div class="src" style="margin-top:8px">Source: <a href="https://nationaltoday.com/today/" target="_blank" rel="noopener">National Today</a> · ★ = U.S. “National” days</div>';
  const first = fun[0] || nd.today[0];
  if (first) setHit('hit-day', first.name, nd.today.length > 1 ? `+${nd.today.length - 1} more observances` : '');
}
const loadDays = () => fromFeed('body-days', 'card-days', 'nationalDays', renderDays, 'https://nationaltoday.com/today/');

/* ═════════════ WORD & PHRASE ═════════════ */
const PHRASES = [
  ['Break the ice', 'To ease tension and get a conversation started.', 'Ships once broke ice to clear a path for others; by the 1600s it meant starting things off socially.'],
  ['Bite the bullet', 'To face something unpleasant and get it over with.', 'Often traced to soldiers biting on a bullet to endure surgery before anesthesia.'],
  ['Spill the beans', 'To give away a secret.', 'First recorded as American slang in the early 1900s.'],
  ['Under the weather', 'Feeling a little sick.', 'Nautical: seasick sailors were sent below deck, away from the weather.'],
  ['Hit the sack', 'To go to bed.', 'Mattresses were once sacks stuffed with straw; the slang caught on in the early 1900s.'],
  ['Burn the midnight oil', 'To work late into the night.', 'From the days when working after dark meant lighting an oil lamp — in print since the 1600s.'],
  ['The ball is in your court', "It's your move.", 'From tennis — once the ball crosses the net, it’s up to the other player.'],
  ["Rome wasn't built in a day", 'Big things take time.', 'A medieval proverb, recorded in English by John Heywood in 1546.'],
  ['Go cold turkey', 'To quit something all at once.', 'Early-20th-century American slang.'],
  ["Steal someone's thunder", 'To take credit or attention meant for someone else.', 'Playwright John Dennis invented a thunder sound effect in the 1700s — then heard a rival theater using it.'],
  ['Let the cat out of the bag', 'To reveal a secret.', 'Linked to an old market con: selling a “pig” in a bag that actually held a cat.'],
  ["Mind your P's and Q's", 'Be on your best behavior.', 'Origin debated — pints and quarts in pubs, or printers minding look-alike letters.'],
  ['Saved by the bell', 'Rescued at the last second.', 'Boxing: the bell ending a round saves a fighter in trouble.'],
  ['The whole nine yards', 'Everything; full effort.', 'Famously unexplained — first seen in an Indiana newspaper in 1907.'],
  ["It's raining cats and dogs", "It's pouring.", 'In use since at least the 1700s; Jonathan Swift used it in 1738. Nobody knows why.'],
  ['Barking up the wrong tree', 'Looking in the wrong place.', '1800s America: hunting dogs barking at the base of a tree the raccoon wasn’t in.'],
  ['Bring home the bacon', 'To earn a living.', 'Popularized in 1906 when boxer Joe Gans’ mother told him to bring home the bacon.'],
  ['Turn a blind eye', 'To ignore something on purpose.', 'Admiral Nelson reportedly held his telescope to his blind eye to ignore a signal in 1801.'],
  ['Hold your horses', 'Be patient.', 'Mid-1800s America, from reining in horses.'],
  ['Once in a blue moon', 'Very rarely.', 'A “blue moon” is an extra full moon — it happens about every two to three years.'],
  ['Pull out all the stops', 'To use every resource available.', 'Pipe organs: pulling out all the stops makes the organ play at full volume.'],
  ['Jump on the bandwagon', 'To join what’s popular.', '1800s political parades led by a wagon carrying a band.'],
  ['Face the music', 'To accept the consequences.', 'Origin debated — theater, or soldiers being drummed out of the ranks.'],
  ['Piece of cake', 'Very easy.', 'American slang from the 1930s.'],
  ['Cost an arm and a leg', 'Very expensive.', 'American, mid-20th century.'],
  ['Let off steam', 'To release pent-up energy or frustration.', 'Steam engines release excess pressure to avoid blowing up.'],
  ['Wear your heart on your sleeve', 'To show your feelings openly.', 'Shakespeare’s Othello (1604): Iago says he’ll wear his heart upon his sleeve.'],
  ['Rule of thumb', 'A rough, practical guide.', 'From using the width of a thumb as a rough measure — about an inch.'],
  ['Paint the town red', 'To go out and celebrate.', 'Often tied to a rowdy 1837 night by the Marquis of Waterford in Melton Mowbray, England.'],
  ['Green-eyed monster', 'Jealousy.', 'Also from Othello — Iago warns of jealousy, “the green-eyed monster.”'],
  ['Get the show on the road', 'To get started.', 'From traveling circuses and theater troupes packing up for the next town.'],
];
function sayIt(pron) {
  // MW style: "VEEZ-uh-VEE" — all-caps syllables are stressed
  return pron.split('-').map(s => (s === s.toUpperCase() && /[A-Z]/.test(s) ? `<span class="st">${esc(s)}</span>` : esc(s))).join('-');
}
function renderWord(w) {
  const now = new Date();
  const doy = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
  const [phrase, meaning, origin] = PHRASES[doy % PHRASES.length];
  const ex = w.usage?.[0] || w.example;
  $('body-word').innerHTML = `<div class="wotd">
      <div class="m" style="margin:0 0 4px"><span class="tag">Merriam-Webster · Word of the Day</span>${w.audio ? `<button class="audio-btn" id="wotd-play">▶ Listen</button>` : ''}</div>
      <div class="w">${link(w.link, esc(w.word))}</div>
      ${w.pronunciation ? `<div class="say"><span class="lbl">Say it</span><span class="p">${sayIt(w.pronunciation)}</span></div>` : ''}
      <div><span class="pos">${esc(w.partOfSpeech)}</span></div>
      <div class="defn">${esc(w.definition)}</div>
      ${ex ? `<div class="ex">“${esc(ex.replace(/^[“"]|[”"]$/g, ''))}”</div>` : ''}
      ${w.didYouKnow ? `<details class="dyk"><summary>Did you know?</summary><p>${esc(w.didYouKnow)}</p></details>` : ''}
    </div>
    <div class="phrase">
      <div class="sub-h">Phrase of the day</div>
      <div class="q">“${esc(phrase)}”</div>
      <div class="mn">${esc(meaning)}</div>
      <div class="or"><b>Where it comes from:</b> ${esc(origin)}</div>
    </div>`;
  $('wotd-play')?.addEventListener('click', ev => {
    const btn = ev.currentTarget;
    if (!renderWord.audio) renderWord.audio = new Audio(w.audio);
    const a = renderWord.audio;
    if (a.paused) { a.play(); btn.textContent = '■ Stop'; a.onended = () => { btn.textContent = '▶ Listen'; }; } else { a.pause(); a.currentTime = 0; btn.textContent = '▶ Listen'; }
  });
}
const loadWord = () => fromFeed('body-word', 'card-word', 'word', renderWord, 'https://www.merriam-webster.com/word-of-the-day');

/* ═════════════ RANDOM FACTS ═════════════ */
async function loadFacts() {
  loading('body-facts');
  try {
    const res = await Promise.allSettled(Array.from({ length: 6 }, () => getJSON('https://uselessfacts.jsph.pl/api/v2/facts/random?language=en')));
    const facts = [...new Set(res.filter(r => r.status === 'fulfilled').map(r => r.value.text.replace(/`/g, "'").trim()))];
    if (!facts.length) throw new Error('Facts service unavailable');
    $('body-facts').innerHTML = `<div class="facts-grid">${facts.map((f, i) => `<div class="fact"><div class="fn">${i + 1}</div><div>${esc(f)}</div>${copyBtn(f, 'Copy fact')}</div>`).join('')}</div>`
      + '<button class="more-btn" data-reload="facts">↻ Give me different facts</button>'
      + '<div class="src" style="margin-top:8px">Source: uselessfacts.jsph.pl — worth a quick double-check before air</div>';
    stamp('card-facts');
  } catch (e) { fail('body-facts', e.message); }
}

/* ═════════════ DAD JOKES & ONE-LINERS ═════════════ */
// The whole icanhazdadjoke.com list (~750 clean jokes) is loaded once a day and split into
// dad jokes (setup + punchline) and one-liners. Each list is walked in a fixed scrambled order,
// so every computer shows the same 4 + 4 all day, with no repeats for about 2½ months.
const JOKES = { dad: 4, one: 4, maxLen: 240, store: 'showprep-jokes' };
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

function splitJoke(text) {
  const t = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim();
  if (t.includes('\n')) return { kind: 'Dad joke', body: t };
  const qa = t.match(/^(.+?\?["”]?)\s+(.+)$/);
  return qa ? { kind: 'Dad joke', setup: qa[1], punch: qa[2], body: t } : { kind: 'One-liner', body: t };
}

async function jokePool() {
  const date = todayKey();
  try {
    const c = JSON.parse(localStorage.getItem(JOKES.store));
    if (c?.date === date && c.dad?.length && c.one?.length) return c;
  } catch { /* no saved list */ }
  const page = p => getJSON(`https://icanhazdadjoke.com/search?limit=30&page=${p}`, { headers: { Accept: 'application/json' } });
  const first = await page(1);
  const rest = await Promise.all(Array.from({ length: Math.max(0, (first.total_pages || 1) - 1) }, (_, i) => page(i + 2)));
  const byId = new Map();
  [first, ...rest].flatMap(p => p.results || []).forEach(j => { if (j.joke && j.joke.length <= JOKES.maxLen) byId.set(j.id, j.joke); });
  if (!byId.size) throw new Error('No jokes returned');
  const all = [...byId].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, joke]) => splitJoke(joke));
  const pool = { date, dad: all.filter(j => j.kind === 'Dad joke'), one: all.filter(j => j.kind === 'One-liner') };
  try { localStorage.setItem(JOKES.store, JSON.stringify(pool)); } catch { /* storage full or blocked */ }
  return pool;
}

/** n items from list for the day (or at random), stepping through it in a scrambled order. */
function pickJokes(list, n, dayNum, shuffle) {
  const L = list.length;
  if (!L) return [];
  let step = Math.round(L * 0.618) | 1;
  while (gcd(step, L) !== 1) step++;
  const start = shuffle ? Math.floor(Math.random() * L) : dayNum * n;
  return Array.from({ length: Math.min(n, L) }, (_, k) => list[((start + k) % L) * step % L]);
}

async function loadJokes(shuffle = false) {
  loading('body-jokes');
  try {
    const pool = await jokePool();
    const { y, m, d } = etNow();
    const dayNum = Math.floor(Date.UTC(y, m - 1, d) / 864e5);
    const dad = pickJokes(pool.dad, JOKES.dad, dayNum, shuffle);
    const one = pickJokes(pool.one, JOKES.one, dayNum, shuffle);
    const jokes = [];
    for (let i = 0; i < Math.max(dad.length, one.length); i++) { if (dad[i]) jokes.push(dad[i]); if (one[i]) jokes.push(one[i]); }

    const dateLabel = new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
    $('body-jokes').innerHTML = `<div class="src" style="margin:-4px 0 6px">${shuffle ? 'Bonus jokes, picked at random' : `Today's jokes · ${dateLabel} · the same set on every computer today`}</div>`
      + `<div class="jokes-grid">${jokes.map((j, i) => `<div class="joke"><div class="jn">${i + 1}</div><div class="jt">`
        + `<span class="kind">${j.kind}</span>${j.setup ? `<div>${esc(j.setup)}</div><div class="punch">${esc(j.punch)}</div>` : `<div class="jb">${esc(j.body)}</div>`}`
        + `</div>${copyBtn(j.body.replace(/\n/g, ' '), 'Copy joke')}</div>`).join('')}</div>`
      + `<div class="jokes-actions"><button class="more-btn" data-reload="jokes-new">↻ Give me different jokes</button>${shuffle ? '<button class="more-btn" data-reload="jokes">Back to today’s jokes</button>' : ''}</div>`
      + '<div class="src" style="margin-top:8px">Source: <a href="https://icanhazdadjoke.com/" target="_blank" rel="noopener">icanhazdadjoke.com</a> · worth a quick read before air</div>';
    stamp('card-jokes');
  } catch (e) { fail('body-jokes', e.message, 'https://icanhazdadjoke.com/'); }
}

/* ═════════════ orchestration ═════════════ */
function feedCards() {
  return Promise.allSettled([loadNews(), loadLottery(), loadEvents(), loadMusic(), loadDays(), loadWord(), loadWatercooler()]);
}
function reload(what, btn) {
  btn?.classList.add('spin');
  let p;
  switch (what) {
    case 'weather': p = loadWeather(); break;
    case 'birthdays': p = loadBirthdays(); break;
    case 'sports': p = loadSports(); break;
    case 'history': p = loadHistory(); break;
    case 'facts': p = loadFacts(); break;
    case 'jokes': p = loadJokes(); break;
    case 'jokes-new': p = loadJokes(true); break;
    case 'feeds': feeds(true); p = feedCards(); break;
    default: p = Promise.resolve();
  }
  Promise.resolve(p).finally(() => btn?.classList.remove('spin'));
}
async function refreshAll(manual = false) {
  const btn = $('refresh-all');
  btn.disabled = true; btn.textContent = '↻ Refreshing…';
  feeds(true);
  await Promise.allSettled([loadWeather(), loadBirthdays(), loadSports(), loadHistory(), loadFacts(), loadJokes(), feedCards()]);
  btn.disabled = false; btn.textContent = '↻ Refresh all';
  // Stale feeds? Ask GitHub for fresh ones. A manual click with no key saved opens the settings dialog.
  if (feedAgeMin() > STALE_MIN) {
    if (manual) requestUpdate(); else autoUpdateIfStale();
  }
}
$('refresh-all').addEventListener('click', () => refreshAll(true));

// Background refresh: feeds every 10 min, weather every 15. Reload everything when the date rolls over.
let currentDay = todayKey();
setInterval(() => { feeds(true).then(autoUpdateIfStale, autoUpdateIfStale); feedCards(); }, 10 * 60e3);
setInterval(loadWeather, 15 * 60e3);
setInterval(() => { if (todayKey() !== currentDay) { currentDay = todayKey(); refreshAll(); } }, 60e3);
setInterval(() => FEEDS && updateFeedStatus(FEEDS), 60e3);

refreshAll();
