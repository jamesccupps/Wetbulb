/* Wet-Bulb Calculator — UI layer.
   Pure psychrometrics live in psychro.js (window.Psychro); this file owns
   fetching, rendering, persistence and events. Zero dependencies. */
(function () {
'use strict';
var P = window.Psychro;
var G = window.Geo;
var L = window.Live;

/* ---------- element cache ---------- */
var IDS = ['locInput','goBtn','gpsBtn','unitSeg','themeSeg','refreshSel','chips','recentList',
  'status','result','locName','locMeta','wxDesc','obsTime','wbBig','wbAlt','stressBadge','wbgtLine','outlook',
  'mDp','mWb','mDb','lWb','lDp','lDb','mTemp','mDew','mRh','mDep','mPres','mFeels','mWind','mElev',
  'copyBtn','shareBtn','csvBtn','methNote','chartCard','chartBox','chartNote','chartLegend',
  'towerCard','twMin','approachIn','apprUnit','designWbIn','designWbUnit','twCold','towerHint','towerMargin',
  'mTempIn','mTempUnit','mRhIn','mPresIn','mPresUnit','manApproachIn','manApprUnit','manWb','manDew','manDep','manWbgt',
  'manMin','manCold','manBadge','manErr',
  'rDbIn','rDbUnit','rWbIn','rWbUnit','rPresIn','rPresUnit','rRh','rDew','rDep','rErr','refTable'];
var el = {};
IDS.forEach(function (id) { el[id] = document.getElementById(id); });

/* ---------- state ---------- */
var unit = 'F';
var current = null;      // last payload + computed values
var refreshTimer = null;
var inFlight = null;     // AbortController for the active request; null once it settles
var locating = false;    // waiting on a GPS fix (no request in flight yet)
var fetchedAt = 0;       // when the reading on screen was fetched (a saved one: when it was saved)
var pendingPlace = null; // a place an offline start couldn't load yet

/* ---------- helpers ---------- */
function finiteNum(v) { return typeof v === 'number' && isFinite(v); }
var validPlace = G.validPlace;   // shared with the geocoder reply checks
function dC(c) { return unit === 'F' ? P.cToF(c) : c; }            // Celsius value -> display
function dDelta(c) { return unit === 'F' ? P.deltaCToF(c) : c; }   // Celsius delta -> display
function t1(c) { return finiteNum(c) ? dC(c).toFixed(1) + '°' + unit : '—'; }
function tDelta(c) { return dDelta(c).toFixed(1) + '°' + unit; }
function placeKey(p) { return p.lat.toFixed(4) + ',' + p.lon.toFixed(4); }
function shortName(n) { return (n || '').split(',')[0]; }
function slug(s) { return (s || 'location').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase(); }
function escXml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

// Render a heat-stress badge. The color comes from the data-level attribute via
// CSS, not from an inline style, so the badge follows the active theme.
function setBadge(host, st, title) {
  host.textContent = '';
  var b = document.createElement('span');
  b.className = 'badge';
  b.setAttribute('data-level', st.level);
  if (title) b.title = title;
  var pip = document.createElement('span');
  pip.className = 'pip';
  pip.setAttribute('aria-hidden', 'true');
  b.appendChild(pip);
  b.appendChild(document.createTextNode(st.t));
  host.appendChild(b);
}

function compass(deg) {
  if (!finiteNum(deg)) return '';
  var dirs = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
  return dirs[Math.round(deg / 22.5) % 16];
}
// Hour label with day context. The forecast window is at most +24 h, so a peak
// can only land today or tomorrow — anything past midnight is labeled
// explicitly, since a bare "11 AM" otherwise reads as this morning.
function fmtHour(t, nowT) {
  var hh = parseInt(t.substr(11, 2), 10);
  if (isNaN(hh)) return '';
  var ap = hh < 12 ? 'AM' : 'PM', h12 = hh % 12; if (h12 === 0) h12 = 12;
  var label = h12 + ' ' + ap;
  if (nowT && t.substr(0, 10) !== nowT.substr(0, 10)) label += ' tomorrow';
  return label;
}
function hourLabelShort(t) {
  var hh = parseInt(t.substr(11, 2), 10);
  var ap = hh < 12 ? 'a' : 'p', h12 = hh % 12; if (h12 === 0) h12 = 12;
  return h12 + ap;
}
var WMO = {0:'Clear sky',1:'Mainly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Rime fog',
  51:'Light drizzle',53:'Drizzle',55:'Heavy drizzle',56:'Freezing drizzle',57:'Freezing drizzle',
  61:'Light rain',63:'Rain',65:'Heavy rain',66:'Freezing rain',67:'Freezing rain',
  71:'Light snow',73:'Snow',75:'Heavy snow',77:'Snow grains',
  80:'Rain showers',81:'Rain showers',82:'Violent showers',85:'Snow showers',86:'Snow showers',
  95:'Thunderstorm',96:'Thunderstorm w/ hail',99:'Thunderstorm w/ hail'};

/* ---------- status (XSS-safe: text only; spinner is a real node) ---------- */
// A step in progress names itself and, from 2 s on, counts its seconds
// ("Getting your location… 6 s"). A bare spinner hid which step was slow: a
// Locate on Android (GPS fix, then the weather fetch) took over 12 s with
// nothing to say where the time went. Each step's duration is recorded, and
// with ?debug=1 the breakdown stays on screen afterwards, since a phone has no
// DevTools to read it from.
var DEBUG = new URLSearchParams(window.location.search).get('debug') === '1';
var steps = [], tick = null;
function startSteps() { steps = []; }
function closeStep() {
  if (tick) { clearInterval(tick); tick = null; }
  var s = steps[steps.length - 1];
  if (s && s.end == null) s.end = Date.now();
}
function timingText() {
  if (!steps.length) return '';
  var parts = steps.map(function (s) { return s.kind + ' ' + ((s.end - s.start) / 1000).toFixed(1) + ' s'; });
  if (steps.length > 1) parts.push('total ' + ((steps[steps.length - 1].end - steps[0].start) / 1000).toFixed(1) + ' s');
  return 'Timing: ' + parts.join(' · ');
}
function setStatus(msg, isErr) {
  closeStep();
  if (DEBUG && isErr && steps.length) msg += ' (' + timingText() + ')';
  var s = el.status;
  s.classList.remove('hidden');
  s.className = 'status' + (isErr ? ' err' : '');
  s.setAttribute('aria-live', isErr ? 'assertive' : 'polite');
  s.textContent = msg;
}
function loading(msg, kind) {
  closeStep();
  if (kind) steps.push({ kind: kind, start: Date.now(), end: null });
  var s = el.status;
  s.classList.remove('hidden');
  s.className = 'status';
  s.setAttribute('aria-live', 'polite');
  s.textContent = '';
  var sp = document.createElement('span'); sp.className = 'spin';
  s.appendChild(sp);
  s.appendChild(document.createTextNode(msg));
  var secs = document.createElement('span'); secs.className = 'secs';
  s.appendChild(secs);
  var t0 = Date.now();
  tick = setInterval(function () {
    var n = Math.floor((Date.now() - t0) / 1000);
    if (n < 2) return;
    // The step's message has been announced by now; silence the region so a
    // screen reader is not read "3 s, 4 s, 5 s…". The next setStatus() or
    // loading() turns it back on before writing.
    s.setAttribute('aria-live', 'off');
    secs.textContent = ' ' + n + ' s';
  }, 1000);
}
function hideStatus() {
  closeStep();
  if (DEBUG && steps.length) { setStatus(timingText()); return; }
  el.status.classList.add('hidden');
}
// otherPlace: the failed request was for a different place than the reading
// on screen. That reading is then grayed out and named, so it isn't read as
// the answer to the search that just failed -- before, it simply stayed up
// under its own name with an error line above it.
function showError(e, otherPlace) {
  var msg = (!navigator.onLine)
    ? 'You appear to be offline. The calculators on this page still work without a connection.'
    : (e && e.message ? e.message : 'Something went wrong loading the data.');
  if (current && otherPlace) {
    current.other = true;
    msg += ' Still showing ' + current.place.name + (current.savedAt ? ', saved at ' + clock(current.savedAt) : '') + '.';
    render();
  } else if (current && current.savedAt) {
    // Never let a failed update leave a saved reading looking current.
    msg += ' Showing the reading saved at ' + clock(current.savedAt) + '.';
  }
  setStatus(msg, true);
}
function isOtherPlace(place) { return !!current && placeKey(current.place) !== placeKey(place); }
function clock(ms) { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }

/* ---------- requests ---------- */
// Every API call goes through Live.getJson: a second attempt alongside a
// stalled one after 4 s, an immediate retry after a network error or 5xx, and
// one deadline for a whole lookup + weather chain. The wrapper looks fetch up
// at call time.
function netFetch(u, o) { return fetch(u, o); }
function getJson(u, signal, deadline, what) {
  return L.getJson(netFetch, u, { signal: signal, deadline: deadline }).catch(function (e) {
    // A network failure surfaces as a bare TypeError ("Failed to fetch").
    if (e instanceof TypeError) throw new Error('Couldn’t reach ' + what + '. Check the connection and try again.');
    throw e;
  });
}
// Status first, then the body. Unchecked, a 429 with Open-Meteo's JSON error
// body read as 'No match for "Portland, ME"' (a real city made to look
// nonexistent), and an HTML error page surfaced as a raw JSON parse error.
function checkReply(res, what) {
  if (!res.ok) throw new Error(what + ' failed (HTTP ' + res.status + '). Try again in a minute.');
  if (res.json === undefined) throw new Error(what + ' sent an unreadable reply. Try again in a minute.');
  return res.json;
}

/* ---------- geocoding ---------- */
function geocodeZip(zip, signal, deadline) {
  return getJson(API.zip + '/us/' + zip, signal, deadline, 'the ZIP lookup').then(function (res) {
    if (res.status === 404) throw new Error('ZIP ' + zip + ' not found.');
    var place = G.placeFromZip(checkReply(res, 'ZIP lookup'), zip);
    if (!place) throw new Error('ZIP ' + zip + ' came back without a usable location.');
    return place;
  });
}
function geocodeCity(q, signal, deadline) {
  var pq = G.parseQuery(q);
  return getJson(API.city + '/v1/search?name=' + encodeURIComponent(pq.name) + '&count=10&language=en&format=json',
      signal, deadline, 'the city lookup')
    .then(function (res) { return checkReply(res, 'City lookup'); })
    .then(function (j) {
      if (!j || !Array.isArray(j.results) || !j.results.length) throw new Error('No match for "' + q + '".');
      var p = G.pickResult(j.results, pq.qualifier);
      if (!p) throw new Error('No "' + pq.name + '" found in "' + pq.qualifier + '". Try the full state or country name, or its 2-letter code.');
      var place = G.placeFromResult(p);
      if (!place) throw new Error('"' + q + '" came back without a usable location.');
      return place;
    });
}

/* ---------- connection warm-up ---------- */
var API = {
  weather: 'https://api.open-meteo.com',
  zip: 'https://api.zippopotam.us',
  city: 'https://geocoding-api.open-meteo.com'
};
// Open TCP+TLS to an API while the user waits on something else -- a GPS fix,
// or typing a place. A preconnect sends no request. Chrome drops an idle one
// after ~10 s, so the hints in index.html are usually gone by the time Locate
// is tapped; a fresh <link> starts a new one. At most one per origin per 8 s.
var warmedAt = {};
function warm(origins) {
  var now = Date.now();
  origins.forEach(function (o) {
    if (now - (warmedAt[o] || 0) < 8000) return;
    warmedAt[o] = now;
    var l = document.createElement('link');
    l.rel = 'preconnect'; l.href = o; l.crossOrigin = 'anonymous';
    document.head.appendChild(l);
    setTimeout(function () { l.remove(); }, 15000);
  });
}

/* ---------- weather ---------- */
function fetchWeather(lat, lon, signal, deadline) {
  var u = API.weather + '/v1/forecast?latitude=' + lat + '&longitude=' + lon +
    '&current=temperature_2m,relative_humidity_2m,dew_point_2m,apparent_temperature,surface_pressure,wind_speed_10m,wind_direction_10m,weather_code' +
    '&hourly=temperature_2m,relative_humidity_2m,dew_point_2m,surface_pressure' +
    '&past_days=1&forecast_days=2&wind_speed_unit=mph&timezone=auto';
  return getJson(u, signal, deadline, 'the weather service').then(function (res) {
    if (!res.ok) throw new Error('Weather service error (' + res.status + ').');
    if (res.json === undefined) throw new Error('The weather service sent an unreadable reply. Try again in a minute.');
    return res.json;
  });
}

// opts.chained: called as the second step of a lookup or a Locate, so the
// step timings keep the first step instead of starting over.
// opts.deadline: what is left of the lookup's budget; otherwise a fresh one.
function run(place, opts) {
  if (inFlight) inFlight.abort();
  var ctrl = new AbortController();
  inFlight = ctrl;
  var deadline = (opts && opts.deadline) || Date.now() + L.BUDGET_MS;
  if (!(opts && opts.chained)) startSteps();
  var showingSaved = current && current.savedAt && placeKey(current.place) === placeKey(place);
  loading(showingSaved
    ? 'Updating ' + place.name + ' (showing the reading saved at ' + clock(current.savedAt) + ')…'
    : 'Fetching current conditions for ' + place.name + '…', 'weather');
  return fetchWeather(place.lat, place.lon, ctrl.signal, deadline).then(function (w) {
    if (ctrl.signal.aborted) return;
    if (inFlight === ctrl) inFlight = null;
    computeAndRender(place, w);
  }).catch(function (e) {
    if (inFlight === ctrl) inFlight = null;
    if (e && e.name === 'AbortError') return;   // superseded by a newer request
    if (e && e.name === 'TimeoutError') e = new Error('Timed out contacting the weather service. Try again.');
    showError(e, isOtherPlace(place));
  });
}

/* ---------- derived series (Celsius) ---------- */
// Index of the most recent hourly sample at or before nowT. Scans the whole
// array rather than breaking on the first later stamp: with timezone=auto these
// are local wall-clock strings, which are not strictly increasing across the
// DST fall-back hour, and an early break would stop short there.
function hourlyNowIndex(h, nowT) {
  var idx = 0;
  for (var i = 0; i < h.time.length; i++) { if (h.time[i] <= nowT) idx = i; }
  return idx;
}
function buildSeries(w) {
  var h = w.hourly;
  if (!h || !h.time || !h.temperature_2m || !h.relative_humidity_2m) return [];
  var sp = h.surface_pressure || [], dp = h.dew_point_2m || [];
  var idx = hourlyNowIndex(h, w.current.time);
  var start = Math.max(0, idx - 23), end = Math.min(h.time.length - 1, idx + 24);
  var out = [];
  for (var i = start; i <= end; i++) {
    var tC = h.temperature_2m[i], rh = h.relative_humidity_2m[i];
    if (!finiteNum(tC) || !finiteNum(rh)) continue;
    rh = Math.max(0, Math.min(100, rh));
    var pr = finiteNum(sp[i]) ? sp[i] : 1013.25;
    var hasDp = finiteNum(dp[i]);
    var wbC = P.wetBulb(tC, hasDp ? P.rhFromDew(tC, dp[i]) : rh, pr, dp[i]);
    var tdC = hasDp ? dp[i] : P.dewpoint(tC, rh);
    out.push({ time: h.time[i], tC: tC, wbC: wbC, tdC: tdC, rh: rh, pr: pr, fc: i > idx, now: i === idx });
  }
  return out;
}
function forecastPeak(series) {
  var best = null;
  series.forEach(function (p) { if (p.fc && (!best || p.wbC > best.wbC)) best = p; });
  return best;
}
function pressureTrend(w) {
  var h = w.hourly; if (!h || !h.surface_pressure) return null;
  var idx = hourlyNowIndex(h, w.current.time);
  var now = h.surface_pressure[idx], past = h.surface_pressure[idx - 3];
  if (!finiteNum(now) || !finiteNum(past)) return null;
  return now - past;                 // hPa over ~3 h
}

/* ---------- compute + render ---------- */
// opts.savedAt: w is the saved reading from that time, shown while a fresh one
// loads. It is drawn but not re-saved, and the status stays on the update.
function computeAndRender(place, w, opts) {
  var savedAt = opts && opts.savedAt;
  var c = w.current;
  var Tc = c.temperature_2m, RH = c.relative_humidity_2m, Tdew = c.dew_point_2m, Pv = c.surface_pressure;
  if (!finiteNum(Tc) || !finiteNum(RH)) {
    showError(new Error('Weather service returned incomplete current conditions. The calculators on this page still work.'), isOtherPlace(place));
    return;
  }
  RH = Math.max(0, Math.min(100, RH));   // models can report slightly >100% at saturation
  // Solve from the 0.1 °C dew point, not the whole-percent RH (see rhFromDew).
  // Stull gets the same input so its Δ measures the method, not the rounding.
  var rhW = finiteNum(Tdew) ? P.rhFromDew(Tc, Tdew) : RH;
  var wbC = P.wetBulb(Tc, rhW, Pv, Tdew);
  var wbStull = P.stullValid(Tc, rhW) ? P.wetBulbStull(Tc, rhW) : NaN;
  current = {
    place: place, w: w, Tc: Tc, RH: RH, Tdew: Tdew, P: Pv, wbC: wbC, wbStull: wbStull,
    apparent: c.apparent_temperature, windSpd: c.wind_speed_10m, windDir: c.wind_direction_10m,
    wcode: c.weather_code, elevM: w.elevation,
    series: buildSeries(w), trend: pressureTrend(w), savedAt: savedAt || null
  };
  current.fcPeak = forecastPeak(current.series);
  fetchedAt = savedAt || Date.now();

  // populate the per-site design wet-bulb input for this location
  var dw = loadDesignWb(place);
  el.designWbIn.value = (dw != null) ? dC(dw).toFixed(1) : '';

  render();
  if (!savedAt) {
    hideStatus();
    saveLast(place);
    pushRecent(place);
    jset('wb_reading', L.packReading(placeKey(place), w, Date.now()));
    pendingPlace = null;
  }
  renderChips();
  updateURL();
}

function render() {
  if (!current) return;
  var c = current, w = c.w, cur = w.current;
  el.result.classList.remove('hidden');
  el.result.classList.toggle('saved', !!c.savedAt);
  el.result.classList.toggle('other', !!c.other);   // a failed search for another place (showError)
  el.towerCard.classList.remove('hidden');
  el.chartCard.classList.remove('hidden');

  el.locName.textContent = c.place.name;
  el.locMeta.textContent = (c.place.detail ? c.place.detail + ' · ' : '') + w.latitude.toFixed(3) + ', ' + w.longitude.toFixed(3);
  el.wxDesc.textContent = WMO[cur.weather_code] || '—';
  el.obsTime.textContent = 'Obs ' + (cur.time ? cur.time.replace('T', ' ') : '') + ' ' + (w.timezone_abbreviation || '') +
    (c.savedAt ? ' · saved ' + clock(c.savedAt) : '');

  // hero + alternate unit
  el.wbBig.textContent = t1(c.wbC);
  el.wbAlt.textContent = unit === 'F' ? c.wbC.toFixed(1) + '°C' : P.cToF(c.wbC).toFixed(1) + '°F';
  setBadge(el.stressBadge, P.heatStress(c.wbC), 'Ambient wet-bulb heat-stress screening');

  // metrics (each optional field guarded)
  el.mTemp.innerHTML = t1(c.Tc);
  el.mDew.innerHTML = t1(c.Tdew);
  el.mRh.innerHTML = Math.round(c.RH) + '<span class="u">%</span>';
  el.mDep.innerHTML = tDelta(c.Tc - c.wbC);
  if (finiteNum(c.P)) {
    var inHg = P.hpaToInHg(c.P).toFixed(2);
    var tr = trendText(c.trend);
    // nbsp keeps each value glued to its unit so the cell only wraps between pairs
    el.mPres.innerHTML = Math.round(c.P) + '<span class="u">&nbsp;hPa · ' + inHg + '&nbsp;inHg' + (tr ? ' · ' + tr.replace(/ /g, '&nbsp;') : '') + '</span>';
  } else { el.mPres.innerHTML = '—'; }
  el.mFeels.innerHTML = finiteNum(cur.apparent_temperature) ? t1(cur.apparent_temperature) : '—';
  el.mWind.innerHTML = finiteNum(cur.wind_speed_10m)
    ? Math.round(cur.wind_speed_10m) + '<span class="u"> mph' + (finiteNum(cur.wind_direction_10m) ? ' ' + compass(cur.wind_direction_10m) : '') + '</span>'
    : '—';
  el.mElev.innerHTML = finiteNum(w.elevation) ? Math.round(w.elevation * 3.28084) + '<span class="u"> ft</span>' : '—';

  // scale
  var lo = finiteNum(c.Tdew) ? c.Tdew : c.wbC, hi = c.Tc, span = hi - lo;
  var pWb = (span <= 0.001) ? 50 : Math.max(2, Math.min(98, (c.wbC - lo) / span * 100));
  el.mDp.style.left = '2%'; el.mDb.style.left = '98%'; el.mWb.style.left = pWb + '%';
  el.lDp.style.left = '6%'; el.lDb.style.left = '94%'; el.lWb.style.left = pWb + '%';
  el.lWb.textContent = 'wet bulb ' + dC(c.wbC).toFixed(1) + '°';

  // shade-WBGT clarification (honest: this is wet-bulb, not measured WBGT)
  var wbgtC = P.wbgtShade(c.wbC, c.Tc);
  el.wbgtLine.hidden = false;
  el.wbgtLine.innerHTML = 'Estimated <strong>shade WBGT ≈ ' + t1(wbgtC) + '</strong> (0.7·wet-bulb + 0.3·dry-bulb). ' +
    'This is computed from the psychrometric wet-bulb, <em>not</em> a measured WBGT — OSHA/ACGIH heat-stress limits use WBGT, which adds solar/globe load and runs several degrees higher in direct sun.';

  // next-24h outlook
  if (c.fcPeak) {
    el.outlook.hidden = false;
    el.outlook.innerHTML = 'Next-24h peak wet-bulb <strong>' + t1(c.fcPeak.wbC) + '</strong> around ' + fmtHour(c.fcPeak.time, cur.time) + ' — ' +
      (c.fcPeak.wbC > c.wbC + 0.3 ? 'rising from now; stage cooling-tower capacity ahead of the peak.'
        : (c.fcPeak.wbC < c.wbC - 0.3 ? 'lower than now; conditions easing.' : 'about the same as now.'));
  } else { el.outlook.hidden = true; }

  // method note
  var note = 'Computed from air temp ' + t1(c.Tc) + ', ' +
    (finiteNum(c.Tdew) ? 'dew point ' + t1(c.Tdew) : 'RH ' + Math.round(c.RH) + '%') + ', and station pressure ' +
    (finiteNum(c.P) ? Math.round(c.P) + ' hPa' : 'sea-level default') + '. ';
  if (finiteNum(c.wbStull)) {
    var dStull = Math.abs(c.wbC - c.wbStull);
    note += 'Stull cross-check: ' + t1(c.wbStull) + ' (Δ ' + tDelta(dStull) + ').';
    if (finiteNum(c.P) && Math.abs(c.P - 1013.25) > 40) note += ' Stull is a sea-level fit, so the Δ grows with elevation.';
    // Stull's fit degrades badly in cold, dry air — up to ~4 °C at the −20 °C /
    // 5 % RH corner of its own published envelope. Say so rather than letting a
    // large Δ read as doubt about the psychrometric value, which is the one
    // shown and is accurate to ~0.25 °C against ASHRAE across this whole range.
    if (dStull > 1) note += ' The Stull fit loses accuracy in cold, dry air; the psychrometric value above is the reliable one.';
  } else {
    note += 'Stull cross-check n/a (outside its RH 5–99% / −20…50°C validity range).';
  }
  el.methNote.innerHTML = note;

  // a11y summary for the chart
  var obs = c.series.filter(function (p) { return !p.fc; }).map(function (p) { return dC(p.wbC); });
  c.a11yDesc = 'Wet-bulb now ' + t1(c.wbC) + '. Observed 24-hour range ' +
    (obs.length ? Math.min.apply(null, obs).toFixed(1) + ' to ' + Math.max.apply(null, obs).toFixed(1) + '°' + unit : 'n/a') +
    (c.fcPeak ? '. Forecast peak ' + t1(c.fcPeak.wbC) + ' around ' + fmtHour(c.fcPeak.time, cur.time) + '.' : '.');

  updateTower();
  drawChart();
}
// d is a pressure change in hPa over ~3 h. It must not go through dDelta(),
// which is a temperature-delta conversion: that printed hPa x 1.8 right after
// "inHg", so a 2.5 hPa fall read as 4.5 inHg. Follows the unit toggle like
// the manual calculator, and names the unit since it sits after two others.
function trendText(d) {
  if (!finiteNum(d)) return '';
  var mag = presFromHpa(Math.abs(d)).toFixed(unit === 'F' ? 2 : 1) + ' ' + presUnit();
  if (d > 0.4) return '▲ ' + mag + '/3h';
  if (d < -0.4) return '▼ ' + mag + '/3h';
  return 'steady';
}

/* ---------- cooling tower ---------- */
function updateTower() {
  if (!current) return;
  el.apprUnit.textContent = '°' + unit;
  el.designWbUnit.textContent = '°' + unit;
  el.twMin.textContent = t1(current.wbC);
  var appr = parseFloat(el.approachIn.value); if (isNaN(appr)) appr = 0;
  var apprC = unit === 'F' ? P.deltaFToC(appr) : appr;
  var coldC = current.wbC + apprC;
  el.twCold.textContent = t1(coldC);
  el.towerHint.innerHTML = 'At a ' + appr + '°' + unit + ' approach, expected leaving (cold) water ≈ <strong>' + t1(coldC) + '</strong>.';

  var dwRaw = parseFloat(el.designWbIn.value);
  if (!isNaN(dwRaw)) {
    var dwC = unit === 'F' ? P.fToC(dwRaw) : dwRaw;
    var marginC = dwC - current.wbC;      // >0 => today is below design (margin)
    el.towerMargin.hidden = false;
    el.towerMargin.innerHTML = 'Today’s wet-bulb ' + t1(current.wbC) + ' is <strong>' + tDelta(Math.abs(marginC)) + ' ' +
      (marginC >= 0 ? 'below' : 'above') + '</strong> your ' + dwRaw.toFixed(1) + '°' + unit + ' design wet-bulb — ' +
      (marginC >= 0 ? 'the tower has approach margin to spare.' : 'less thermal margin than design; expect elevated cold-water temperatures.');
  } else {
    el.towerMargin.hidden = true;
  }
}

/* ---------- 24h + forecast chart ---------- */
function palette() {
  var cs = getComputedStyle(document.documentElement);
  function v(n) { return (cs.getPropertyValue(n) || '').trim() || '#888'; }
  return { accent: v('--accent'), warn: v('--warn'), muted: v('--muted'), grid: v('--grid-line'), text: v('--text') };
}
function drawChart() {
  if (!current || !current.series.length) return;
  var pts = current.series.map(function (p) {
    return { time: p.time, dry: dC(p.tC), wb: dC(p.wbC), dew: dC(p.tdC), fc: p.fc, now: p.now };
  });
  if (pts.length < 2) { el.chartBox.innerHTML = '<div class="note">Not enough hourly data to chart.</div>'; return; }
  el.chartBox.innerHTML = buildChartSVG(pts);
  var pal = palette();
  el.chartLegend.innerHTML =
    '<span aria-hidden="true" style="color:' + pal.accent + '">●</span> wet bulb ' +
    '<span aria-hidden="true" style="color:' + pal.warn + ';margin-left:10px">●</span> dry bulb ' +
    '<span aria-hidden="true" style="color:' + pal.muted + ';margin-left:10px">●</span> dew point';
  // Guard the empty case: Math.min.apply(null, []) is Infinity, which would
  // print "Observed 24h wet-bulb Infinity–-Infinity".
  var wbs = pts.filter(function (p) { return !p.fc; }).map(function (p) { return p.wb; });
  el.chartNote.textContent = (wbs.length
    ? 'Observed 24h wet-bulb ' + Math.min.apply(null, wbs).toFixed(1) + '–' +
      Math.max.apply(null, wbs).toFixed(1) + '°' + unit + '. '
    : 'No observed hours in range. ') + 'Solid = observed, dashed = forecast.';
}
function buildChartSVG(pts) {
  var pal = palette();
  var W = 720, H = 220, padL = 44, padR = 16, padT = 14, padB = 28;
  var x0 = padL, x1 = W - padR, y0 = padT, y1 = H - padB;
  var vals = []; pts.forEach(function (p) { vals.push(p.dry, p.wb, p.dew); });
  var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
  var range = mx - mn || 1; mn -= range * 0.12; mx += range * 0.12;
  var xF = function (i) { return x0 + (x1 - x0) * (pts.length <= 1 ? 0.5 : i / (pts.length - 1)); };
  var yF = function (v) { return y1 - (y1 - y0) * (v - mn) / (mx - mn); };
  var nowIdx = -1; pts.forEach(function (p, i) { if (p.now) nowIdx = i; });
  var polyOf = function (key, from, to) {
    var a = [];
    for (var i = from; i <= to; i++) a.push(xF(i).toFixed(1) + ',' + yF(pts[i][key]).toFixed(1));
    return a.join(' ');
  };
  var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-labelledby="chTitle chDesc">';
  s += '<title id="chTitle">Wet-bulb, dry-bulb and dew-point temperature, past and next 24 hours</title>';
  s += '<desc id="chDesc">' + escXml(current.a11yDesc || '') + '</desc>';
  var ticks = 4;
  for (var k = 0; k <= ticks; k++) {
    var vv = mn + (mx - mn) * k / ticks, y = yF(vv);
    s += '<line x1="' + x0 + '" y1="' + y.toFixed(1) + '" x2="' + x1 + '" y2="' + y.toFixed(1) + '" stroke="' + pal.grid + '" stroke-width="1"/>';
    s += '<text x="' + (x0 - 6) + '" y="' + (y + 3.5).toFixed(1) + '" fill="' + pal.muted + '" font-size="11" text-anchor="end">' + Math.round(vv) + '°</text>';
  }
  var step = Math.max(1, Math.round((pts.length - 1) / 5));
  for (var i2 = 0; i2 < pts.length - 1; i2 += step) {
    s += '<text x="' + xF(i2).toFixed(1) + '" y="' + (H - 8) + '" fill="' + pal.muted + '" font-size="11" text-anchor="middle">' + hourLabelShort(pts[i2].time) + '</text>';
  }
  // "now" divider
  if (nowIdx >= 0) {
    var nx = xF(nowIdx);
    s += '<line x1="' + nx.toFixed(1) + '" y1="' + y0 + '" x2="' + nx.toFixed(1) + '" y2="' + y1 + '" stroke="' + pal.muted + '" stroke-width="1" stroke-dasharray="2 3" opacity="0.6"/>';
    s += '<text x="' + nx.toFixed(1) + '" y="' + (H - 8) + '" fill="' + pal.text + '" font-size="11" text-anchor="middle">now</text>';
  }
  // dew point (muted, thin)
  s += '<polyline points="' + polyOf('dew', 0, pts.length - 1) + '" fill="none" stroke="' + pal.muted + '" stroke-width="1.2" stroke-opacity="0.7"/>';
  // dry bulb (amber)
  s += '<polyline points="' + polyOf('dry', 0, pts.length - 1) + '" fill="none" stroke="' + pal.warn + '" stroke-width="1.6" stroke-opacity="0.85"/>';
  // wet bulb: area under observed, solid observed, dashed forecast
  var obsEnd = nowIdx >= 0 ? nowIdx : pts.length - 1;
  var area = 'M ' + xF(0).toFixed(1) + ' ' + y1.toFixed(1);
  for (var a = 0; a <= obsEnd; a++) area += ' L ' + xF(a).toFixed(1) + ' ' + yF(pts[a].wb).toFixed(1);
  area += ' L ' + xF(obsEnd).toFixed(1) + ' ' + y1.toFixed(1) + ' Z';
  s += '<path d="' + area + '" fill="' + pal.accent + '" fill-opacity="0.10" stroke="none"/>';
  s += '<polyline points="' + polyOf('wb', 0, obsEnd) + '" fill="none" stroke="' + pal.accent + '" stroke-width="2.4"/>';
  if (nowIdx >= 0 && nowIdx < pts.length - 1) {
    s += '<polyline points="' + polyOf('wb', nowIdx, pts.length - 1) + '" fill="none" stroke="' + pal.accent + '" stroke-width="2.2" stroke-dasharray="5 4" stroke-opacity="0.9"/>';
  }
  // current-value marker
  var lx = xF(obsEnd), ly = yF(pts[obsEnd].wb);
  s += '<circle cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="4.5" fill="#fff" stroke="' + pal.accent + '" stroke-width="2"/>';
  s += '<text x="' + (lx - 8).toFixed(1) + '" y="' + (ly - 8).toFixed(1) + '" fill="' + pal.text + '" font-size="12" font-weight="600" text-anchor="end">' + pts[obsEnd].wb.toFixed(1) + '°' + unit + '</text>';
  s += '</svg>';
  return s;
}

/* ---------- manual calculator (offline) ---------- */
// Station pressure follows the unit toggle: inHg alongside °F, hPa alongside °C.
// Plausible station-pressure envelope, from roughly Dead Sea level to ~5000 m.
var PRES_MIN_HPA = 500, PRES_MAX_HPA = 1100;
function presUnit() { return unit === 'F' ? 'inHg' : 'hPa'; }
function presDefault() { return unit === 'F' ? 29.92 : 1013.25; }
function presToHpa(v) { return unit === 'F' ? P.inHgToHpa(v) : v; }
function presFromHpa(h) { return unit === 'F' ? P.hpaToInHg(h) : h; }
function presDecimals() { return unit === 'F' ? 2 : 0; }

function updateManual() {
  var tRaw = parseFloat(el.mTempIn.value);
  var rh = parseFloat(el.mRhIn.value);
  var prRaw = parseFloat(el.mPresIn.value);
  var pr = isNaN(prRaw) ? presToHpa(presDefault()) : presToHpa(prRaw);
  el.manErr.textContent = '';
  if (isNaN(tRaw) || isNaN(rh)) { clearManual(); el.manErr.textContent = 'Enter a temperature and humidity.'; return; }
  if (rh < 0 || rh > 100) { clearManual(); el.manErr.textContent = 'Humidity must be between 0 and 100%.'; return; }
  if (!isNaN(prRaw) && pressureError(pr)) { clearManual(); el.manErr.textContent = pressureError(pr); return; }
  var tC = unit === 'F' ? P.fToC(tRaw) : tRaw;
  var td = P.dewpoint(tC, rh);
  var wbC = P.wetBulb(tC, rh, pr, td);
  el.manWb.textContent = t1(wbC);
  el.manDew.textContent = t1(td);
  el.manDep.textContent = tDelta(tC - wbC);
  el.manWbgt.textContent = t1(P.wbgtShade(wbC, tC));
  el.manMin.textContent = t1(wbC);
  var appr = parseFloat(el.manApproachIn.value); if (isNaN(appr)) appr = 0;
  var apprC = unit === 'F' ? P.deltaFToC(appr) : appr;
  el.manCold.textContent = t1(wbC + apprC);
  setBadge(el.manBadge, P.heatStress(wbC), 'Ambient wet-bulb heat-stress screening');
}
function clearManual() {
  ['manWb','manDew','manDep','manWbgt','manMin','manCold'].forEach(function (id) { el[id].textContent = '—'; });
  el.manBadge.innerHTML = '';
}
// Catch the classic slip of typing hPa into an inHg field (and vice versa):
// silently accepting 1010 inHg would return a wet bulb ≈ dry bulb with no hint
// anything was wrong. '' when the pressure is plausible.
function pressureError(prHpa) {
  if (prHpa >= PRES_MIN_HPA && prHpa <= PRES_MAX_HPA) return '';
  return 'Pressure must be between ' + presFromHpa(PRES_MIN_HPA).toFixed(presDecimals()) + ' and ' +
    presFromHpa(PRES_MAX_HPA).toFixed(presDecimals()) + ' ' + presUnit() + '.';
}

/* ---------- quick reference table ---------- */
// Computed here by the same psychro.js as the calculators -- never typed into
// the page -- so it can't disagree with them. Sea level; follows the unit toggle.
var REF_RH = [20, 40, 60, 80, 100];
function renderRefTable() {
  var temps = unit === 'F' ? [70, 75, 80, 85, 90, 95, 100, 105, 110] : [20, 25, 30, 35, 40, 45];
  var head = '<tr><th scope="col">Air temp / RH</th>' +
    REF_RH.map(function (rh) { return '<th scope="col">' + rh + '%</th>'; }).join('') + '</tr>';
  var rows = temps.map(function (t) {
    var tC = unit === 'F' ? P.fToC(t) : t;
    return '<tr><th scope="row">' + t + '°' + unit + '</th>' + REF_RH.map(function (rh) {
      return '<td>' + dC(P.wetBulb(tC, rh, 1013.25, P.dewpoint(tC, rh))).toFixed(1) + '</td>';
    }).join('') + '</tr>';
  }).join('');
  el.refTable.innerHTML = '<thead>' + head + '</thead><tbody>' + rows + '</tbody>';
}

/* ---------- reverse calculator: RH and dew point from the two bulbs ---------- */
function updateReverse() {
  var dbRaw = parseFloat(el.rDbIn.value), wbRaw = parseFloat(el.rWbIn.value), prRaw = parseFloat(el.rPresIn.value);
  var pr = isNaN(prRaw) ? presToHpa(presDefault()) : presToHpa(prRaw);
  var msg = '', dbC, wbC, rh;
  if (isNaN(dbRaw) || isNaN(wbRaw)) msg = 'Enter a dry-bulb and a wet-bulb temperature.';
  else if (!isNaN(prRaw)) msg = pressureError(pr);
  if (!msg) {
    dbC = unit === 'F' ? P.fToC(dbRaw) : dbRaw;
    wbC = unit === 'F' ? P.fToC(wbRaw) : wbRaw;
    rh = P.rhFromWetBulb(dbC, wbC, pr);
    if (wbC > dbC) msg = 'The wet bulb can’t be above the dry bulb.';
    else if (!finiteNum(rh)) msg = 'That wet bulb is too far below the dry bulb for any moisture at this pressure.';
  }
  el.rErr.textContent = msg;
  if (msg) { ['rRh','rDew','rDep'].forEach(function (id) { el[id].textContent = '—'; }); return; }
  el.rRh.textContent = rh.toFixed(1) + '%';
  el.rDew.textContent = t1(P.dewpoint(dbC, rh));
  el.rDep.textContent = tDelta(dbC - wbC);
}

/* ---------- persistence ---------- */
function jget(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
function jset(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

// Stored values are used only after a shape check. Every site on
// jamesccupps.github.io shares this origin's localStorage, and a hand edit or a
// half-written value otherwise throws on every load: a non-array wb_recent
// killed boot() before any location was looked up, and a numeric name broke
// renderChips() and the CSV filename. Normalizing here covers every reader.
function storedPlace(p) {
  if (!validPlace(p)) return null;
  // A GPS fix saved by an older version is still full precision: coarsen it on the way in.
  var at = p.gps ? G.coarseFix(p.lat, p.lon) : p;
  return { lat: at.lat, lon: at.lon,
    name: typeof p.name === 'string' && p.name ? p.name : 'Saved location',
    detail: typeof p.detail === 'string' ? p.detail : '',
    query: typeof p.query === 'string' ? p.query : '',
    gps: !!p.gps };   // a doubtful flag errs toward the coarser 2 dp share link
}
function saveLast(p) { jset('wb_last', { lat: p.lat, lon: p.lon, name: p.name, detail: p.detail || '', query: p.query || '', gps: !!p.gps }); }
function loadLast() { return storedPlace(jget('wb_last', null)); }
function loadSites() { var a = jget('wb_sites', []); return Array.isArray(a) ? a.map(storedPlace).filter(Boolean) : []; }
function saveSites(a) { jset('wb_sites', a); }
function isSaved(p) { var k = placeKey(p); return loadSites().some(function (s) { return placeKey(s) === k; }); }
function addSite(p) {
  var a = loadSites();
  if (!a.some(function (s) { return placeKey(s) === placeKey(p); })) {
    a.push({ name: p.name, lat: p.lat, lon: p.lon, detail: p.detail || '', query: p.query || '', gps: !!p.gps });
    saveSites(a);
  }
  renderChips();
}
function removeSite(key) { saveSites(loadSites().filter(function (s) { return placeKey(s) !== key; })); renderChips(); }

// Must be a plain object: under 'use strict' a stored string makes m[k] = v
// throw on every keystroke, and an array silently drops the key on save.
function loadDesignMap() {
  var m = jget('wb_designwb', {});
  return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
}
function loadDesignWb(p) { var v = loadDesignMap()[placeKey(p)]; return finiteNum(v) ? v : null; }
// valC === null clears the site's design wet-bulb. Without a delete path a
// cleared field would be repopulated from storage by the next computeAndRender
// (i.e. silently restored within one auto-refresh).
function saveDesignWb(p, valC) {
  var m = loadDesignMap(), k = placeKey(p);
  if (valC == null) delete m[k]; else m[k] = valC;
  jset('wb_designwb', m);
}

function loadRecent() {
  var r = jget('wb_recent', []);
  return Array.isArray(r) ? r.filter(function (q) { return typeof q === 'string' && q; }) : [];
}
function renderRecent(r) {
  el.recentList.innerHTML = r.map(function (q) { return '<option value="' + escXml(q) + '">'; }).join('');
}
function pushRecent(p) {
  if (!p.query) return;
  var r = loadRecent().filter(function (q) { return q !== p.query; });
  r.unshift(p.query); r = r.slice(0, 6);
  jset('wb_recent', r);
  renderRecent(r);
}

function renderChips() {
  var a = loadSites();
  el.chips.innerHTML = '';
  a.forEach(function (s) {
    var chip = document.createElement('span');
    chip.className = 'chip';
    if (current && placeKey(current.place) === placeKey(s)) chip.setAttribute('aria-current', 'true');
    var lbl = document.createElement('button');
    lbl.type = 'button';
    lbl.style.cssText = 'border:none;background:transparent;color:inherit;cursor:pointer;font:inherit;padding:0';
    lbl.textContent = s.name;
    // gps must survive the round trip: shareURL() keys its 2 dp rounding off it,
    // and saveLast() would otherwise persist the fix as an ordinary place.
    lbl.onclick = function () { run({ lat: s.lat, lon: s.lon, name: s.name, detail: s.detail, query: s.query, gps: !!s.gps }); };
    var x = document.createElement('button');
    x.type = 'button'; x.className = 'x'; x.setAttribute('aria-label', 'Remove ' + s.name); x.textContent = '×';
    x.onclick = function (e) { e.stopPropagation(); removeSite(placeKey(s)); };
    chip.appendChild(lbl); chip.appendChild(x);
    el.chips.appendChild(chip);
  });
  if (current && !isSaved(current.place)) {
    var add = document.createElement('button');
    add.type = 'button'; add.className = 'chip add';
    add.textContent = '☆ Pin ' + shortName(current.place.name);
    add.onclick = function () { addSite(current.place); };
    el.chips.appendChild(add);
  }
}

/* ---------- share / copy / export ---------- */
function shareURL() {
  var u;
  try { u = new URL(window.location.href); } catch (e) { return window.location.href; }
  u.search = '';
  var p = current ? current.place : null;
  if (p) {
    if (p.query) u.searchParams.set('loc', p.query);
    else {
      // A GPS fix is the user's actual position. 4 dp pins it to ~11 m, and this
      // string lands in the address bar, in browser history, and in whatever
      // they paste "Copy link" into. 2 dp (~1.1 km) is coarser than Open-Meteo's
      // own grid, so the reading is unchanged while the house is not.
      var dp = p.gps ? 2 : 4;
      u.searchParams.set('lat', p.lat.toFixed(dp));
      u.searchParams.set('lon', p.lon.toFixed(dp));
      if (p.name) u.searchParams.set('n', p.name);
    }
  }
  u.searchParams.set('u', unit);
  return u.toString();
}
function updateURL() {
  try {
    var u = new URL(shareURL());
    if (DEBUG) u.searchParams.set('debug', '1');   // survives a reload; never part of Copy link
    window.history.replaceState(null, '', u.toString());
  } catch (e) {}
}

function summaryText() {
  var c = current; if (!c) return '';
  var lines = [];
  lines.push(c.place.name + '  ' + (c.w.current.time || '').replace('T', ' ') + ' ' + (c.w.timezone_abbreviation || ''));
  lines.push('Wet-bulb ' + t1(c.wbC) + ' · Dry-bulb ' + t1(c.Tc) + ' · Dew ' + t1(c.Tdew) +
    ' · RH ' + Math.round(c.RH) + '%' + (finiteNum(c.P) ? ' · P ' + Math.round(c.P) + ' hPa (' + P.hpaToInHg(c.P).toFixed(2) + ' inHg)' : ''));
  var extra = ['Shade WBGT est ' + t1(P.wbgtShade(c.wbC, c.Tc))];
  if (finiteNum(c.apparent)) extra.push('Feels ' + t1(c.apparent));
  if (finiteNum(c.windSpd)) extra.push('Wind ' + Math.round(c.windSpd) + ' mph' + (finiteNum(c.windDir) ? ' ' + compass(c.windDir) : ''));
  lines.push(extra.join(' · '));
  return lines.join('\n');
}
function legacyCopy(text) {
  var t = document.createElement('textarea');
  t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
  document.body.appendChild(t); t.focus(); t.select();
  try { document.execCommand('copy'); } catch (e) {}
  t.remove();
}
function copyText(text, btn) {
  var done = function () { flashBtn(btn, 'Copied ✓'); };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, function () { legacyCopy(text); done(); });
  } else { legacyCopy(text); done(); }
}
function flashBtn(btn, msg) {
  if (!btn) return;
  var o = btn.textContent; btn.textContent = msg; btn.disabled = true;
  setTimeout(function () { btn.textContent = o; btn.disabled = false; }, 1200);
}
function downloadCSV(btn) {
  if (!current || !current.series.length) return;
  // Timestamps are local wall-clock (Open-Meteo timezone=auto). Carrying the
  // zone and UTC offset alongside them keeps the series unambiguous when it is
  // lined up against a BAS trend log recorded in a different zone — or across a
  // DST transition, where a bare local stamp repeats an hour.
  var tz = current.w.timezone || '', tzAbbr = current.w.timezone_abbreviation || '';
  var off = finiteNum(current.w.utc_offset_seconds) ? current.w.utc_offset_seconds : '';
  var rows = [['time_local', 'timezone', 'tz_abbr', 'utc_offset_seconds',
    'dry_bulb_' + unit, 'wet_bulb_' + unit, 'dew_point_' + unit, 'rel_humidity_pct', 'pressure_hPa', 'type']];
  current.series.forEach(function (p) {
    rows.push([p.time, tz, tzAbbr, off, dC(p.tC).toFixed(1), dC(p.wbC).toFixed(1), dC(p.tdC).toFixed(1),
      finiteNum(p.rh) ? Math.round(p.rh) : '', finiteNum(p.pr) ? Math.round(p.pr) : '', p.fc ? 'forecast' : 'observed']);
  });
  var csv = rows.map(function (r) { return r.join(','); }).join('\n');
  var blob = new Blob([csv], { type: 'text/csv' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'wetbulb_' + slug(current.place.name) + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  flashBtn(btn, 'Downloaded ✓');
}

/* ---------- input handling ---------- */
function submitLoc() {
  var q = el.locInput.value.trim();
  if (!q) { setStatus('Type a ZIP or city first.', true); return; }
  resolveAndRun(q);
}
function resolveAndRun(q) {
  if (inFlight) inFlight.abort();
  var ctrl = new AbortController();
  inFlight = ctrl;
  // One budget for the lookup and the weather fetch together; they used to get
  // 12 s each, so a stall could hold the page for ~24 s before any error.
  var deadline = Date.now() + L.BUDGET_MS;
  startSteps();
  loading('Looking up "' + q + '"…', 'lookup');
  var geocode = /^\d{5}$/.test(q) ? geocodeZip(q, ctrl.signal, deadline) : geocodeCity(q, ctrl.signal, deadline);
  return geocode.then(function (place) {
    if (ctrl.signal.aborted) return;   // superseded after the reply arrived
    place.query = q;
    run(place, { chained: true, deadline: deadline });
  }).catch(function (e) {
    if (inFlight === ctrl) inFlight = null;
    if (e && e.name === 'AbortError') return;
    if (e && e.name === 'TimeoutError') e = new Error('Timed out looking up "' + q + '". Try again.');
    // The lookup never produced a place, so any reading on screen is another
    // place's -- unless it came from this same search text.
    showError(e, !!current && current.place.query !== q);
  });
}
function useGPS() {
  if (!navigator.geolocation) { setStatus('Geolocation not available in this browser.', true); return; }
  startSteps();
  loading('Getting your location…', 'location');
  warm([API.weather]);   // the weather fetch follows the fix
  locating = true;
  navigator.geolocation.getCurrentPosition(function (pos) {
    locating = false;
    // Coarsened here, where it enters, so a precise fix is never stored, sent
    // to Open-Meteo or put in a link (see Geo.coarseFix).
    var fix = G.coarseFix(pos.coords.latitude, pos.coords.longitude);
    run({ lat: fix.lat, lon: fix.lon, name: 'Your location', detail: '', gps: true }, { chained: true });
  }, function (err) {
    locating = false;
    setStatus('Location denied or unavailable (' + err.message + '). Enter a ZIP instead.', true);
  // A fix up to 10 min old is reused. A fresh one can take seconds on a phone,
  // and nobody moves far enough in 10 min to change the reading: the weather
  // grid is ~1-2 km and the share link is already rounded to ~1.1 km.
  }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 10 * 60 * 1000 });
}
// An auto-refresh tick waits its turn: run() aborts whatever is in flight, so a
// tick landing mid-search used to cancel the search (or, mid-Locate, fetch the
// old place under "Getting your location..."). The next tick catches up.
function refreshNow() { if (current && !inFlight && !locating) run(current.place); }
function setRefresh(min) {
  if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
  if (min > 0) refreshTimer = setInterval(refreshNow, min * 60 * 1000);
}

/* ---------- units & theme ---------- */
function convAbs(input, newU) { var v = parseFloat(input.value); if (!isNaN(v)) input.value = (newU === 'C' ? P.fToC(v) : P.cToF(v)).toFixed(1); }
function convDelta(input, newU) { var v = parseFloat(input.value); if (!isNaN(v)) input.value = (newU === 'C' ? P.deltaFToC(v) : P.deltaCToF(v)).toFixed(1); }
// Station pressure: inHg under °F, hPa under °C.
function convPres(input, newU) {
  var v = parseFloat(input.value); if (isNaN(v)) return;
  input.value = newU === 'C' ? P.inHgToHpa(v).toFixed(0) : P.hpaToInHg(v).toFixed(2);
}
function setUnit(newU, convertInputs) {
  if (newU !== 'F' && newU !== 'C') newU = 'F';
  if (convertInputs && newU !== unit) {
    convAbs(el.mTempIn, newU);
    convAbs(el.designWbIn, newU);       // an absolute wet-bulb temperature
    convDelta(el.approachIn, newU);     // deltas
    convDelta(el.manApproachIn, newU);
    convPres(el.mPresIn, newU);         // inHg <-> hPa
    convAbs(el.rDbIn, newU);            // reverse calculator
    convAbs(el.rWbIn, newU);
    convPres(el.rPresIn, newU);
  }
  unit = newU;
  jset('wb_unit', unit);
  Array.prototype.forEach.call(el.unitSeg.querySelectorAll('button'), function (b) {
    b.setAttribute('aria-pressed', b.getAttribute('data-u') === unit ? 'true' : 'false');
  });
  el.mTempUnit.textContent = '°' + unit;
  el.manApprUnit.textContent = '°' + unit;
  el.apprUnit.textContent = '°' + unit;
  el.designWbUnit.textContent = '°' + unit;
  el.mPresUnit.textContent = presUnit();
  el.mPresIn.step = unit === 'F' ? '0.01' : '1';
  el.rDbUnit.textContent = '°' + unit;
  el.rWbUnit.textContent = '°' + unit;
  el.rPresUnit.textContent = presUnit();
  el.rPresIn.step = el.mPresIn.step;
  updateManual();
  updateReverse();
  renderRefTable();
  if (current) render();
}
function applyTheme(mode) {
  if (mode === 'dark' || mode === 'light') document.documentElement.setAttribute('data-theme', mode);
  else document.documentElement.removeAttribute('data-theme');
  jset('wb_theme', mode);
  Array.prototype.forEach.call(el.themeSeg.querySelectorAll('button'), function (b) {
    b.setAttribute('aria-pressed', b.getAttribute('data-theme') === mode ? 'true' : 'false');
  });
  if (current) drawChart();   // chart colors come from CSS variables
}

/* ---------- service worker ---------- */
function registerSW() {
  if ('serviceWorker' in navigator && window.location.protocol.indexOf('http') === 0) {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
}

/* ---------- wire up ---------- */
function wireEvents() {
  el.goBtn.onclick = submitLoc;
  el.locInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') submitLoc(); });
  el.locInput.addEventListener('focus', function () { warm([API.zip, API.city, API.weather]); });
  window.addEventListener('online', onBackOnline);
  document.addEventListener('visibilitychange', onVisible);
  el.gpsBtn.onclick = useGPS;
  el.approachIn.addEventListener('input', updateTower);
  el.designWbIn.addEventListener('input', function () {
    if (current) {
      var raw = el.designWbIn.value.trim(), v = parseFloat(raw);
      if (raw === '') saveDesignWb(current.place, null);            // cleared: forget it
      else if (!isNaN(v)) saveDesignWb(current.place, unit === 'F' ? P.fToC(v) : v);
    }
    updateTower();
  });
  el.refreshSel.addEventListener('change', function () { setRefresh(parseInt(this.value, 10)); });
  ['mTempIn','mRhIn','mPresIn','manApproachIn'].forEach(function (id) { el[id].addEventListener('input', updateManual); });
  ['rDbIn','rWbIn','rPresIn'].forEach(function (id) { el[id].addEventListener('input', updateReverse); });
  el.copyBtn.onclick = function () { copyText(summaryText(), el.copyBtn); };
  el.shareBtn.onclick = function () { copyText(shareURL(), el.shareBtn); };
  el.csvBtn.onclick = function () { downloadCSV(el.csvBtn); };
  Array.prototype.forEach.call(el.unitSeg.querySelectorAll('button'), function (b) {
    b.onclick = function () { setUnit(b.getAttribute('data-u'), true); };
  });
  Array.prototype.forEach.call(el.themeSeg.querySelectorAll('button'), function (b) {
    b.onclick = function () { applyTheme(b.getAttribute('data-theme')); };
  });
}

/* ---------- boot ---------- */
function boot() {
  applyTheme(jget('wb_theme', 'auto'));
  var savedU = jget('wb_unit', 'F');
  if (savedU === 'C') setUnit('C', true); else setUnit('F', false);
  wireEvents();
  registerSW();
  setRefresh(parseInt(el.refreshSel.value, 10));
  updateManual();
  updateReverse();
  renderChips();
  renderRecent(loadRecent());

  var sp = new URLSearchParams(window.location.search);
  var uParam = sp.get('u');
  if (uParam === 'C' || uParam === 'F') setUnit(uParam, true);

  // The address bar is rewritten after every reading (?loc= for a typed
  // search, ?lat&lon for a fix or a pin), so reloading it is the usual return
  // visit. Both map back to the stored last place -- no second geocode, and its
  // saved reading can show at once. A GPS fix is in the URL at 2 dp, hence the
  // tolerance in sameSpot(). Anything unusable in storage (stale schema,
  // partial write, hand edit) falls through to the default rather than
  // dead-ending the whole app.
  var last = loadLast(), loc = sp.get('loc'), place = null;
  // Rewrite full-precision GPS fixes saved by older versions now, instead of
  // leaving them in shared storage until the next save (loading already
  // coarsened them). The saved reading's key is replaced by the next fetch.
  if (last && last.gps) saveLast(last);
  var sites = loadSites();
  if (sites.some(function (s) { return s.gps; })) saveSites(sites);
  if (loc) {
    if (last && last.query === loc) place = last;
  } else {
    var shared = { lat: parseFloat(sp.get('lat')), lon: parseFloat(sp.get('lon')),
                   name: (sp.get('n') || 'Shared location').slice(0, 120), detail: '' };
    if (validPlace(shared)) place = (last && sameSpot(last, shared)) ? last : shared;
    else place = last;
  }
  // Someone with a saved place, or a link to one, came for live conditions:
  // put that section first. A first visit keeps the calculators on top.
  if (place || loc) { var live = document.getElementById('live'); live.parentNode.insertBefore(live, document.getElementById('calc')); }
  if (place) { showSavedThenRun(place); return; }
  if (!navigator.onLine) {
    setStatus('You appear to be offline. The calculators on this page work without a connection.');
    return;
  }
  if (loc) { el.locInput.value = loc; resolveAndRun(loc); }
  // Otherwise a first visit stays on the empty prompt. It used to look up
  // 04101 as a demo, so someone in Texas landed on Portland, Maine's weather,
  // and every crawler visit cost two API calls.
}
function sameSpot(a, b) { return Math.abs(a.lat - b.lat) < 0.006 && Math.abs(a.lon - b.lon) < 0.006; }
// Draw the saved reading for this place at once (marked as saved), then fetch
// a fresh one. Before this a return visit sat on dashes until Open-Meteo
// answered, however slow that was.
function showSavedThenRun(place) {
  if (place.query) el.locInput.value = place.query;
  var saved = L.usableReading(jget('wb_reading', null), placeKey(place), Date.now());
  if (saved) computeAndRender(place, saved.w, { savedAt: saved.at });
  if (!navigator.onLine) {
    pendingPlace = place;   // loaded by onBackOnline()
    setStatus('You appear to be offline. ' + (saved ? 'Showing the reading saved at ' + clock(saved.at) + '. ' : '') +
      'The calculators on this page work without a connection.');
    return;
  }
  run(place);
}

// Nothing used to react when the connection came back: a page opened offline
// stayed on its offline notice until a manual search. Now the place on screen
// (or one an offline start remembered) loads; with no place, the prompt returns.
function onBackOnline() {
  var p = current ? current.place : pendingPlace;
  if (p) { if (!inFlight && !locating) run(p); }
  else if (!inFlight && !locating) setStatus('Enter a location to begin, or tap Locate.');
}
// Back on the tab, or the installed app brought to the front: if auto-refresh
// is on and the reading is older than its interval, refresh now instead of
// leaving it stale until the next tick (a phone may not run a backgrounded
// page's timers at all). With auto-refresh off, leave it to the user.
function onVisible() {
  if (document.visibilityState !== 'visible' || !current) return;
  var min = parseInt(el.refreshSel.value, 10);
  if (min > 0 && Date.now() - fetchedAt > min * 60 * 1000) refreshNow();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
})();
