# Wet-Bulb Calculator

**Wet-bulb temperature** from air temperature and relative humidity, or live by ZIP, city or GPS. Pressure-corrected, with dew point, relative humidity from a psychrometer reading, shade WBGT, a cooling-tower approach reference, and a 24-hour trend with the next-24-hour peak. Works offline.

[![CI](https://github.com/jamesccupps/Wetbulb/actions/workflows/ci.yml/badge.svg)](https://github.com/jamesccupps/Wetbulb/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-informational.svg)](LICENSE)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)
[![Live demo](https://img.shields.io/badge/demo-GitHub%20Pages-38bdf8.svg)](https://jamesccupps.github.io/Wetbulb/)

**▶ Live demo: https://jamesccupps.github.io/Wetbulb/**

> Built for HVAC / facilities work: the wet-bulb temperature is the floor a cooling tower or evaporative process can chase, and it drives worker heat-stress screening. This tool computes it the way a psychrometer would, corrected for the actual station pressure — not a sea-level approximation.

![Wet-Bulb Calculator showing live conditions for Portland, Maine: a 63.6 °F wet-bulb reading with dry-bulb, dew point, humidity, depression and pressure metrics, a shade-WBGT note, a next-24h forecast peak, a 24-hour trend chart, and the cooling-tower approach reference.](assets/screenshot.png)

## Features

- **Live conditions** by US ZIP, city (worldwide), or one-tap GPS. A city takes an optional qualifier after a comma — a US state code or name (`Portland, ME`, `Portland, Maine`), a country code or name (`London, GB`, `London, UK`, `Toronto, Canada`), or a 3+ letter prefix of either (`Toronto, Ont`). Two-letter codes are read as a US state first, then as a country. A qualifier that matches nothing is reported as an error rather than guessed.
- **Pressure-corrected psychrometric wet-bulb** — solved iteratively, not a fixed-pressure fit, and cross-checked against the Stull (2011) approximation.
- **Cooling-tower reference** — theoretical minimum cold-water temperature (= ambient wet-bulb), achievable leaving-water temperature at your design *approach*, and margin-vs-**site design wet-bulb** (persisted per location).
- **Shade-WBGT estimate** with an honest note that it is *not* a measured WBGT (see [Accuracy & limitations](#accuracy--limitations)).
- **24-hour trend + next-24h outlook** — wet-bulb, dry-bulb and dew-point plotted from archived + forecast hourly data, with a forecast-peak callout to stage tower capacity ahead of the afternoon peak.
- **Multiple saved sites** — pin the buildings you manage and glance between them.
- **Barometric trend** (rising / falling over 3 h) and a WB-depression readout.
- **Offline calculator, first on the page** — enter air temp, RH and pressure to get wet-bulb, dew point, WB depression and cold-water temp with no network at all; it opens on a worked example (90 °F, 50 %, sea level). Pressure follows the unit toggle (inHg under °F, hPa under °C) and is range-checked, so a mixed-up unit is caught rather than silently returning wet-bulb ≈ dry-bulb. A returning visitor with a saved place gets the live reading on top instead.
- **Relative humidity from a psychrometer reading** — enter dry bulb, wet bulb and pressure for RH and dew point; the same psychrometric equation run in reverse, so the two calculators agree exactly.
- **Quick-reference table** of wet bulb by air temperature and RH, computed on load by the same code, plus a short explanation of the method, wet bulb vs dew point vs WBGT, and cooling-tower approach.
- **Share & export** — copy a shareable deep link, copy a one-line summary for a work order/ticket, or download the 24 h series as CSV.
- **°F / °C toggle**, light / dark / auto theme, auto-refresh, installable PWA with offline shell caching.
- **Zero dependencies, no build step.** Plain HTML/CSS/vanilla JS.

## How the wet-bulb is computed

The wet-bulb temperature `Tw` is the root of the psychrometric equation

```
e(T, RH) = es(Tw) − γ · (T − Tw)
```

where

- `es(·)` is the saturation vapor pressure over water, using the **Alduchov & Eskridge (1996)** coefficients: `es(T) = 6.1094 · exp(17.625·T / (243.04 + T))` hPa;
- `e` is the actual vapor pressure: `es(Td)` from the reported dew point when there is one, otherwise `es(T) · RH/100`. Open-Meteo reports dew point to 0.1 °C but RH only to a whole percent (both computed server-side with the same Magnus coefficients as here), so solving from the dew point cuts the rounding error in the wet bulb from ≈ 0.16 °C to ≈ 0.04 °C and keeps it from landing below the displayed dew point near saturation. The manual calculator uses the RH you type;
- `γ = 6.65 × 10⁻⁴ · P` (hPa/°C) is the psychrometer constant at the **actual station pressure `P`** — this is the pressure correction, equivalent to the standard `0.665 × 10⁻³ · P[kPa]`.

Because `Tw` always lies between the dew point and the dry-bulb temperature, the root is bracketed and solved by bisection (60 iterations → sub-millidegree convergence). Dew point uses the exact Magnus inverse of the same `es` coefficients, so `esat`, dew point and the wet-bulb solve are all on one water phase (correct for a supercooled-wick wet-bulb below 0 °C, and consistent with Open-Meteo's over-water dew point).

The **Stull (2011)** empirical formula is shown as an independent cross-check. It is a sea-level fit valid for RH 5–99 % and T −20…50 °C; outside that envelope the app labels the cross-check as not applicable rather than reporting a misleading Δ.

## Accuracy & limitations

- The psychrometric solve was validated against an independent **ASHRAE thermodynamic wet-bulb** (adiabatic-saturation, ASHRAE Fundamentals ch. 1 with Hyland–Wexler saturation) over T −10…45 °C × RH 10–99 % × P {1013, 850} hPa. With both sides on the **water phase** — the convention this app uses, see above — the **worst deviation is 0.27 °C (45 °C / 10 % / 850 hPa), mean ≈ 0.09 °C**, and the bias is positive (to within 0.002 °C), as expected for a psychrometric rather than thermodynamic wet-bulb. ASHRAE's own definition switches to **ice** (a frost bulb) once the wet bulb is below 0 °C; against that, the gap reaches **0.76 °C** just under freezing (9 °C / 10 % / 850 hPa, wet bulb ≈ −0.6 °C) and can go negative. Both comparisons are pinned by the test suite.
- Psychrometric and Stull results agree to **≈ 0.3 °C** typical and **≤ 0.85 °C** over ordinary conditions (T 0–45 °C, RH 20–95 %). They diverge much further in **cold, dry air**: at the −20 °C / 5 % RH corner of Stull's *own published envelope* the gap reaches **≈ 3.95 °C (7.1 °F)**. That is a limitation of the Stull fit, not of the value the app reports — when the Δ exceeds 1 °C the method note says so explicitly. Both bounds are pinned by the test suite.
- Results are the **ambient (shade) wet-bulb** from a modeled 2 m observation — not a substitute for a sling/aspirated psychrometer reading at the equipment, nor for an **ASHRAE 0.4 % / 1 % / 2 % design wet-bulb** when sizing a tower. Enter your site's design wet-bulb in the tower card to compare today's reading against it.
- **The heat-stress badge and the "shade WBGT" figure are wet-bulb-based estimates, not a measured WBGT.** OSHA/ACGIH heat-stress limits are stated in **WBGT**, which adds a globe-temperature (solar) load and runs several degrees higher in direct sun. Treat the shade WBGT (`0.7·Tw + 0.3·Tdb`) as an indoor/no-solar screening estimate only; use a measured WBGT meter for compliance decisions.
- **The shade-WBGT estimate is biased low, which is the unsafe direction.** The WBGT definition uses the *natural* wet bulb `Tnwb` (an unaspirated wick in ambient air); this substitutes the *psychrometric* wet bulb, which is what a well-aspirated sling reads. In still air `Tnwb` runs **above** `Tpwb`, so in a low-air-movement space — a mechanical room, an attic, an unventilated penthouse — the real WBGT is higher than the figure shown. It also substitutes dry-bulb for globe temperature, which holds only with no radiant load. Do not use it to clear someone for work near hot equipment.
- The heat-stress band edges (26 / 29 / 31 °C wet-bulb) are a **screening convention, not a published standard.** Only the 35 °C survivability figure is sourced (Sherwood & Huber 2010).
- Weather values are model output (Open-Meteo), not direct station observations, and update on the provider's cadence.

## Data sources & attribution

- Weather (current + hourly archive/forecast) © [**Open-Meteo**](https://open-meteo.com) — free, no API key.
- City geocoding via the [**Open-Meteo Geocoding API**](https://open-meteo.com/en/docs/geocoding-api).
- US ZIP geocoding via [**Zippopotam.us**](https://www.zippopotam.us) — free, no API key.

- Visit counts and page-load timing via [**Cloudflare Web Analytics**](https://www.cloudflare.com/web-analytics/): no cookies, and Cloudflare states it collects no personal data and does not fingerprint visitors. The beacon loads from `static.cloudflareinsights.com` and reports to `cloudflareinsights.com`; blocking it changes nothing on the page.

No API keys are used or committed; all requests are client-side over HTTPS.

## Running locally

Just open `index.html` in a browser — everything except the installable service worker works from `file://`, including the live API lookups and the offline manual calculator.

To exercise the PWA / service worker (which requires an `http(s)` origin), serve the folder:

```bash
python -m http.server 8000
# then visit http://localhost:8000
```

## Tests & CI

The psychrometric core (`js/psychro.js`), the geocoder result selector (`js/geo.js`) and the request/saved-reading logic (`js/live.js`) are UMD modules: the same files power the browser **and** are imported by Node's built-in test runner — no bundler, no dev dependencies. The geocoder tests run against real Open-Meteo and Zippopotam responses in `test/fixtures/`, including the malformed replies a lookup has to survive.

```bash
node --test          # or: npm test
```

After editing any script or `css/styles.css`, refresh the content stamps before committing:

```bash
node tools/stamp.js
```

The page loads each script and the stylesheet as `file?v=<stamp>` (the first 8 hex digits of its SHA-256), and the service worker caches exactly those URLs under a cache name derived from the whole shell. A changed file is therefore a new URL, so the page can never run with a previous deploy's scripts, and the offline cache rolls over by itself. A test fails while any stamp is stale, so CI catches a forgotten run.

CI runs the suite on Node 22/24 via GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

## Deploy to GitHub Pages

1. Push to `main`.
2. **Settings → Pages → Source: Deploy from a branch → `main` / root.**
3. The site is served at `https://jamesccupps.github.io/Wetbulb/`.

For rich link unfurls, upload `assets/social-card.svg` (or a PNG export of it) as the repo's social preview under **Settings → General → Social preview**.

## Project structure

```
index.html               markup only
css/styles.css           styles + light/dark theming
js/psychro.js            pure psychrometric core (browser + Node, UMD)
js/geo.js                geocoder result selection, "City, ST" qualifiers (browser + Node, UMD)
js/live.js               hedged API fetch + saved last reading (browser + Node, UMD)
js/app.js                UI: fetch, render, chart, persistence, events
test/psychro.test.js     node:test suite for the core
test/geo.test.js         node:test suite for geocoder selection and reply checks
test/live.test.js        node:test suite for the fetch hedge and saved reading
test/sw.test.js          SHELL list matches the repo and the page (offline install)
test/fixtures/           real geocoder responses used by the tests
sw.js                    service worker (offline shell; APIs stay network-only)
tools/stamp.js           content stamps for the shell assets (run after editing js/ or css/)
manifest.webmanifest     PWA manifest
assets/                  icon + social card
.github/workflows/ci.yml CI
```

## Changelog

**1.4.1** — Code-scanning fixes.

- **A Locate position is rounded to 2 decimals (~1.1 km) as soon as it arrives.** It used to be stored at full precision in the browser (last place, pinned sites, the saved reading) and sent to Open-Meteo the same way; every site on `jamesccupps.github.io` shares that storage. Now storage, the weather request, the address bar and *Copy link* all carry the same coarse position, matching what the share link already did, and fixes saved by an older version are rewritten once at startup. Flagged by CodeQL (`js/clear-text-storage-of-sensitive-data`); the remaining flows it reports start at geocoder results (ZIP/city centroids, not your position) and were dismissed as false positives. Tradeoff: the weather model adjusts for terrain height at the requested point, so in hilly ground a shift of up to ~0.5 km can move that slightly.
- A regex escape in the stamp test now covers every metacharacter (CodeQL `js/incomplete-sanitization`; it only ever saw fixed file names).

**1.4.0** — Fixes from a pre-release check, a first visit that waits to be asked, and a page that can no longer run with an older deploy's scripts.

*Fixes*
- **Contrast in the light theme.** The saved reading shown while a fresh one loads was dimmed with transparency and measured 2.11:1 (large text needs 3:1); it now uses the muted text color (5.99:1). Links used the accent blue, 3.64–4.1:1 against the 4.5:1 body text needs; they now use a darker blue (at least 5.27:1). Dark theme was already fine.
- **A failed search for a new place no longer leaves the old reading looking like the answer.** The reading still on screen is grayed out and the error names it: "No match for … Still showing Portland, ME." A failed refresh of the *same* place is not marked.
- **Auto-refresh no longer cancels a search or Locate in progress;** a tick that finds one running waits for the next.
- Offline and error messages no longer say the calculator is "below" (since 1.3.0 a first visit shows it above).

*Behavior*
- **A first visit opens on the empty prompt.** It no longer looks up Portland, ME as a demo, so someone elsewhere doesn't land on Maine's weather and nothing is fetched until you ask. The calculator still shows its worked example.
- **The page reloads when the connection comes back** (including a remembered place an offline start couldn't load), **and when you return to the tab or the installed app** if auto-refresh is on and the reading is older than its interval.

*Build*
- **Content stamps.** Scripts and the stylesheet load as `file?v=<hash of the file>`, and the offline cache is named after the whole shell, both written by `node tools/stamp.js` and checked by a test. The first load after a deploy can no longer run the previous deploy's scripts, and the hand-bumped cache version is gone.
- CI runs on Node 22 and 24 (Node 20 is end-of-life); `engines` → `>=22`.

**1.3.0** — Faster on a phone, and a page that answers the search: calculator first, the reverse calculation, and an explanation.

*Speed*
- **A return visit shows the last reading at once,** then replaces it. It is dimmed and labeled "saved 10:42 AM" until the fresh one arrives, and a failed update says it is still showing the saved reading. Readings older than 6 hours are not shown. Reloading the page reuses the stored place without a second lookup.
- **A stalled request is hedged after 4 s:** a second attempt runs alongside the first and the first good answer wins, so a dead connection is bypassed without cutting off a link that is merely slow. A network error or 5xx retries at once; a 4xx never does. Lookup and weather share one 12 s budget (it was 12 s each, so up to ~24 s).
- **Locate reuses a position fix up to 10 minutes old** instead of 1 minute.
- **API connections are opened early:** `preconnect` hints in the page, plus a fresh warm-up when Locate is tapped or the search box is focused. No extra requests are sent.

*Search*
- **The calculator comes first** for a first visit (which is also what a search crawler sees), with a worked example (90 °F, 50 %, sea level) already computed. A visitor with a saved place, or arriving on a link to one, still gets the live reading first.
- **New: relative humidity and dew point from dry bulb and wet bulb** (`Psychro.rhFromWetBulb`), the exact inverse of the wet-bulb solve.
- **An explanation under the tools** — what wet bulb is, how the calculator works and where Stull's fit stops applying, wet bulb vs dew point vs WBGT, wet bulb for cooling towers — and a quick-reference table computed on load by the same code as the calculators.
- Title, description, social tags and structured data now say what the page does: *Wet Bulb Calculator: Temperature & Humidity, or Live by ZIP*.

*Visibility*
- The status line names the step in progress and counts its seconds ("Getting your location… 6 s"). Add `?debug=1` to the address to keep a per-step timing breakdown on screen, useful on a phone with no developer tools.

*Code*
- New `js/live.js` (UMD, tested): the hedged JSON fetch and the saved-reading checks. Service-worker cache → `wetbulb-v7`.

**1.2.1** — Fixes from an outside review (2026-11-15). None change a reading; they cover how the page copes with bad input.

*Robustness*
- **Stored values are shape-checked when loaded.** A non-array `wb_recent` stopped the page at startup; a stored place with a non-string name broke the saved-site buttons and the CSV download; a non-object `wb_designwb` made every keystroke in the design wet-bulb field throw. Every site on `jamesccupps.github.io` shares this origin's storage, so these values are read defensively.
- **Geocoder replies are checked before use.** The HTTP status is read before the body, so a rate-limited city lookup (429) no longer reports a real city as "No match", and a ZIP lookup that fails (e.g. 503) no longer says "not found". A reply without a usable place gives a clear message instead of a raw JavaScript error, and no weather request goes out with `latitude=NaN`.
- **City and ZIP lookups time out after 12 s,** like the weather request. A geocoder that accepted the connection and never answered left "Looking up…" spinning indefinitely.

*Tests & build*
- `test/sw.test.js` checks that the service worker's `SHELL` list and the repo agree in both directions; a missing file silently fails the offline install.
- CI runs with a read-only token (`permissions: contents: read`) and does not persist credentials.
- Service-worker cache → `wetbulb-v5` (`app.js` now depends on new `geo.js` exports).

**1.2.0** — Review fixes.

*Correctness*
- **City qualifiers resolve to the place you typed.** The qualifier after the comma was substring-matched against the state/province and country name, so a two-letter state code hit whatever happened to contain those letters — or nothing, and the API's first result was used. `Scarborough, ME` (the input's own placeholder example) resolved to Scarborough, **St Kitts & Nevis** ("Saint James Windward" contains "ME"; "Maine" does not), reporting a 76 °F wet-bulb for a 50 °F day. `Portland, ME` went to Oregon, `Augusta, GA` to Michigan, `Kansas City, KS` to Missouri. Qualifiers now match whole-field in tiers: US state code → country code (plus `UK`, `USA`) → full state/province/country name → 3+ letter prefix.
- **Breaking (input):** a qualifier that matches none of the candidates is now an error instead of a silent fallback to the first result. Non-US regional abbreviations such as `Sydney, NSW`, which 1.1.0 only "got right" because the fallback happened to land there, now need `Sydney, Australia` or `Sydney, AU`.
- **The 3 h pressure trend is in a pressure unit.** It was passed through the °C→°F *temperature*-delta conversion, so in the default °F mode it printed hPa × 1.8 with no unit, right after "inHg": a 2.5 hPa fall read as "▼ 4.5/3h" — apparently 4.5 inHg. It now follows the unit toggle like the manual calculator (`▼ 0.07 inHg/3h` / `▼ 2.5 hPa/3h`), and the pressure cell spans two grid columns from 320 px so the explicit unit still fits on one line on phones.
- **The live wet-bulb is solved from the dew point, not the whole-percent RH.** Open-Meteo reports RH as an integer but dew point to 0.1 °C (same Magnus coefficients as `psychro.js`). Over T −10…40 °C × RH 20–100 %, the rounding error drops from ≤ 0.16 °C to ≤ 0.04 °C, and the reading can no longer land 0.1 °F below the dew point shown beside it (0.14 % of states, all near saturation). New `Psychro.rhFromDew()`; the Stull cross-check uses the same input.

*Privacy*
- **Pinned GPS sites keep their 2 dp rounding.** Clicking a pinned GPS chip dropped its `gps` flag, so the link went back to 4 dp (~11 m) and `wb_last` persisted the fix as an ordinary place — undoing the 1.1.0 rounding on every later load. A fix already demoted that way stays at 4 dp until it is pinned again via Locate.

*Layout*
- The search row no longer scrolls the page sideways on phones: the field could not shrink below the text input's intrinsic width, holding the document at 376 px (16 px of horizontal scroll on a 360 px Android).

*Docs & tests*
- The ASHRAE accuracy claim now states its phase convention and the numbers it pins: worst 0.27 °C water-phase on both sides, 0.76 °C against ASHRAE's ice-phase definition just below freezing. The reference solver lives in the test suite.
- The shade-WBGT note no longer calls the value "thermodynamic" wet-bulb; it is psychrometric.
- Geocoder result selection moved out of `app.js` into `js/geo.js` (UMD, like the core) with a `node:test` suite over real Open-Meteo responses.

*Build*
- CI matrix Node 18/20/22 → 20/22/24 (18 and 20 are end-of-life), `actions/checkout` and `actions/setup-node` v4 → v7, `engines` → `>=20`.
- Service-worker cache → `wetbulb-v4`: new shell file, and `app.js` now depends on `Psychro.rhFromDew`, so a mixed old/new shell must not be served.

**1.1.0** — Audit fixes.

*Correctness*
- A corrupted or stale `wb_last` in `localStorage` no longer dead-ends the app. `isFinite()` coerces strings, so a stringified latitude passed the old guard and then threw in `placeKey()`; boot now validates lat/lon as real, in-range numbers and falls through to the default instead of stranding the user on a raw `TypeError` with no recovery path. Saved-site entries are filtered the same way.
- Clearing the **site design wet-bulb** now actually clears it. There was no delete path, so the next `computeAndRender` — i.e. within one auto-refresh — restored the old value and its margin callout.
- Manual-calculator pressure follows the unit toggle (inHg / hPa) and is range-checked against a plausible station-pressure envelope. Typing `1010` into the inHg field previously produced a wet bulb ≈ dry bulb with no warning.
- `hourlyNowIndex` scans the full hourly array instead of breaking on the first later stamp; local wall-clock stamps are not strictly increasing across the DST fall-back hour.
- Chart summary no longer prints `Infinity–-Infinity` when no observed hours are in range.

*Accessibility*
- **Heat-stress badge is legible in light theme.** `heatStress()` hardcoded two hex colors that were never theme-aware; "Caution" measured **1.29:1** and "Extreme" **1.93:1** against the badge background, and the three theme-aware bands only reached ~4.2:1. All five bands in both themes now measure **≥ 4.7:1** (WCAG AA).
- The location field's label used `display:none`, which drops it from the accessibility tree and leaves the field named by its placeholder. Replaced with a clip-based `.sr-only`.

*API*
- **Breaking:** `heatStress()` returns `{ t, level }` instead of `{ t, c }`. The core no longer emits CSS colors — callers map the `level` slug to a theme-aware custom property, which is what fixes the contrast bug at its root.
- **Breaking:** removed `windChillF()`; it was exported and tested but never used by the app.

*Service worker*
- `respondWith()` always settles with a real `Response`. A cold cache plus offline previously resolved it with `undefined`, surfacing as an opaque network error.
- The stale-while-revalidate refresh is registered with `waitUntil()` while the event is still active, so the worker is not killed before a redeploy self-heals.
- Cache version bumped to `wetbulb-v2` — this release changes the `psychro.js` API and the CSS tokens together, so a mixed old/new shell must not be served.

*Privacy*
- A GPS fix is written to the URL at 2 dp (~1.1 km) instead of 4 dp (~11 m). That URL lands in the address bar, in browser history, and in whatever "Copy link" is pasted into; 2 dp is coarser than Open-Meteo's own grid, so the reading is unchanged.

*Docs & tests*
- Corrected the Stull accuracy claim. The documented "≈ 0.85 °C at the corners of Stull's valid range" was the maximum over the *test* grid (T 0–45 °C, RH 20–95 %), not over the envelope `stullValid()` actually admits — at −20 °C / 5 % RH the gap is **≈ 3.95 °C**. Added tests that pin both the ordinary-conditions bound and the envelope-wide maximum, and the method note now flags a Δ over 1 °C in the UI.
- Documented that the shade-WBGT estimate is biased **low** (psychrometric wet bulb substituted for natural wet bulb), and that the heat-stress band edges below 35 °C are a screening convention rather than a published standard.
- Added the ASHRAE thermodynamic-wet-bulb validation result (worst deviation 0.24 °C).
- CSV export carries `timezone`, `tz_abbr` and `utc_offset_seconds` alongside the local timestamp.

**1.0.0** — First public release. Extracted a testable psychrometric core with a CI'd `node:test` suite; added multi-site pins, next-24h forecast peak, shareable links, copy/CSV export, dew-point chart series, barometric trend, shade-WBGT clarification, light/dark theming, PWA offline, and accessibility fixes (aria-live status, accessible unit toggle & chart, focus-visible, reduced-motion). Fixed a status-bar XSS, added null-field validation, and corrected approach-input reconversion across unit changes.

## License

[MIT](LICENSE) © 2026 James Cupps
