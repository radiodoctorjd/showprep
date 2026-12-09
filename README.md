# 92.1 WVTK — Show Prep Dashboard

Live at **https://radiodoctorjd.github.io/showprep/**

## How it works

| Section | Where the data comes from | How it's fetched |
|---|---|---|
| Weather, on-air forecast, sunrise/sunset | Open-Meteo + National Weather Service alerts | Live in the browser |
| Sports (your teams) | ESPN | Live in the browser (every 5 min, every minute during live games) |
| Birthdays | Wikipedia "born on this day", ranked by 30-day Wikipedia pageviews | Live in the browser |
| Today in History | Wikipedia | Live in the browser |
| Random facts | uselessfacts.jsph.pl | Live in the browser |
| Dad jokes & one-liners (4 + 4 a day, same set on every computer) | icanhazdadjoke.com | Live in the browser |
| Watercooler & Kickers (oddities, feel-good, celebrity buzz, studies & surveys) | UPI Odd News, plus Google News searches of Oddity Central, Good News Network, Sunny Skyz, Upworthy, People, E! News, EW, TMZ, Mental Floss | `feeds.json` |
| Local news | WCAX, VTDigger, Addison Independent, VermontBiz | `feeds.json` |
| Community calendar | 921wvtk.com events | `feeds.json` |
| Lottery jackpots & winning numbers | vtlottery.com | `feeds.json` |
| Music news | Ultimate Classic Rock, Google News | `feeds.json` |
| National days | nationaltoday.com | `feeds.json` |
| Word of the day | Merriam-Webster | `feeds.json` |

Sites that don't allow browsers to read them directly are fetched by
`scripts/fetch-data.mjs`, which the **Update show prep data** GitHub Action runs every
15 minutes. It publishes `feeds.json` to the `data` branch (kept as a single commit, so
history doesn't pile up), and the page reads it from `raw.githubusercontent.com`.
No CORS proxies or API keys are involved.

GitHub's timer is unreliable (it can skip hours at a time), so the page can also start the
updater itself. Click the **Feeds updated…** pill in the top bar and save a GitHub key once
(a fine-grained token limited to this repo: Actions read & write, Contents read-only). After
that, **Refresh all** updates stale feeds by itself, and while the page is open it keeps them
fresh automatically. The key is stored only in that computer's browser, never in the site.
Without a key, the pill's **Update feeds now** button opens GitHub's **Run workflow** page.

## Changing things

- **Favorite teams:** `CFG.favs` near the top of `assets/app.js`
- **Location:** `CFG.lat`, `CFG.lon`, `CFG.place` in `assets/app.js`
- **News feeds / lottery games / sources:** `scripts/fetch-data.mjs`
- **Watercooler sources and the "keep it light" word filter:** `watercooler()` and `NOT_FOR_KICKERS` in `scripts/fetch-data.mjs`

## Testing locally

```bash
node scripts/fetch-data.mjs data/feeds.json   # Node 20+
python3 -m http.server 8000                    # then open http://localhost:8000
```
