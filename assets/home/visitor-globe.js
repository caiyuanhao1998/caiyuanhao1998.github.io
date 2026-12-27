---
layout: null
---
(() => {
  const figure = document.querySelector(".visitor-globe");
  if (!figure) return;

  // Natural Earth coastlines, terrain colors and country centers, with island positions from Google's DSPL table.
  const geography = {{ site.data.visitor_globe | jsonify }};
  const canvas = figure.querySelector("canvas");
  const context = canvas.getContext("2d");
  const radians = Math.PI / 180;
  const circle = 2 * Math.PI;
  let markers = [];
  let redraw = () => {};

  function point(longitude, latitude) {
    const parallel = Math.cos(latitude * radians);
    return [parallel * Math.sin(longitude * radians), Math.sin(latitude * radians), parallel * Math.cos(longitude * radians)];
  }

  if (context) {
    const landLayers = Object.entries(geography.land).map(([color, rows]) => ({
      color,
      points: rows.flatMap(([lat, ...longitudes]) => longitudes.map(lon => point(lon, lat)))
    }));
    const grid = [];
    for (let lat = -60; lat <= 60; lat += 30) {
      grid.push(Array.from({length: 121}, (_, i) => point(i * 3 - 180, lat)));
    }
    for (let lon = -180; lon < 180; lon += 45) {
      grid.push(Array.from({length: 61}, (_, i) => point(lon, i * 3 - 90)));
    }

    const middle = 90;
    const radius = 84.5;
    const tiltSin = Math.sin(17 * radians);
    const tiltCos = Math.cos(17 * radians);
    let angle = 24 * radians;
    context.setTransform(2, 0, 0, 2, 0, 0);
    const ocean = context.createRadialGradient(58, 49, 8, 87, 88, 88);
    ocean.addColorStop(0, "#a5dff4");
    ocean.addColorStop(.65, "#63b1df");
    ocean.addColorStop(1, "#347faf");

    redraw = () => {
      const sin = Math.sin(angle), cos = Math.cos(angle);
      function project([x, y, z]) {
        const front = x * sin + z * cos;
        return [middle + radius * (x * cos - z * sin), middle - radius * (y * tiltCos - front * tiltSin),
          y * tiltSin + front * tiltCos];
      }
      context.clearRect(0, 0, 180, 180);
      context.beginPath();
      context.arc(middle, middle, radius, 0, circle);
      context.fillStyle = ocean;
      context.fill();
      context.strokeStyle = "#4b92b8";
      context.lineWidth = .55;
      context.stroke();

      context.beginPath();
      for (const line of grid) {
        let connected = false;
        for (const p of line) {
          const [x, y, depth] = project(p);
          if (depth >= 0) {
            if (connected) context.lineTo(x, y);
            else context.moveTo(x, y);
          }
          connected = depth >= 0;
        }
      }
      context.strokeStyle = "rgba(239, 251, 255, .42)";
      context.lineWidth = .42;
      context.stroke();
      for (const layer of landLayers) {
        context.beginPath();
        for (const p of layer.points) {
          const [x, y, depth] = project(p);
          if (depth <= 0) continue;
          const size = .70 + .90 * depth;
          context.moveTo(x + size, y);
          context.arc(x, y, size, 0, circle);
        }
        context.fillStyle = layer.color;
        context.fill();
      }
      for (const marker of markers) {
        const [x, y, depth] = project(marker.position);
        if (depth <= 0) continue;
        context.beginPath();
        context.arc(x, y, marker.radius, 0, circle);
        context.fillStyle = marker.color;
        context.fill();
        context.lineWidth = 1.15;
        context.strokeStyle = "#fff";
        context.stroke();
      }
    };

    const toggle = figure.querySelector(".globe-toggle");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let paused = motion.matches;
    let visible = true;
    let frame = 0, last = 0;
    function animate(time) {
      if (!last) last = time;
      if (time - last >= 30) {
        angle += Math.min(time - last, 100) * circle / 52000;
        last = time;
        redraw();
      }
      frame = requestAnimationFrame(animate);
    }
    function syncAnimation() {
      cancelAnimationFrame(frame);
      last = 0;
      if (visible && !document.hidden && !paused) frame = requestAnimationFrame(animate);
      toggle.title = paused ? "Resume globe rotation" : "Pause globe rotation";
      toggle.setAttribute("aria-label", toggle.title);
    }
    toggle.addEventListener("click", () => { paused = !paused; syncAnimation(); });
    motion.addEventListener("change", () => { paused = motion.matches; syncAnimation(); });
    document.addEventListener("visibilitychange", syncAnimation);
    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; syncAnimation(); });
      observer.observe(figure);
    }
    redraw();
    figure.querySelector(".globe-poster").hidden = true;
    canvas.hidden = toggle.hidden = false;
    syncAnimation();
  }

  const stats = new URL(figure.querySelector("figcaption a").href);
  stats.pathname = stats.pathname.replace(/\/show$/, "/siteStats");
  const formatCount = new Intl.NumberFormat("en-US");
  const regionNames = Intl.DisplayNames && new Intl.DisplayNames("en", {type: "region"});
  const worldCount = figure.querySelector(".visitor-count");
  const densityLabel = figure.querySelector(".visitor-density");
  const topCountry = figure.querySelector(".visitor-top-country");
  const asOfLabel = figure.querySelector(".visitor-as-of");
  const snapshot = {{ site.data.visitor_traffic | jsonify }};
  const cacheKey = "visitor-globe:" + stats.href;

  async function readMetric(query) {
    // LibreCounter serves public JSON without CORS. Use the same read-only badge service as Scholar.
    const params = new URLSearchParams({url: stats.href, query, label: "visitors"});
    const response = await fetch("https://img.shields.io/badge/dynamic/json.json?" + params, {
      credentials: "omit", referrerPolicy: "no-referrer", cache: "no-cache",
      signal: globalThis.AbortSignal?.timeout?.(15000)
    });
    if (!response.ok) throw new Error("Traffic report unavailable");
    return (await response.json()).message;
  }

  function groups(items, size) {
    const result = [];
    for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
    return result;
  }

  function countriesPath(codes) {
    return "$.byCountry['" + codes.join("','") + "']";
  }

  function parseCodes(message) {
    if (message === "no result") return [];
    const keys = message.split(/,\s*/);
    if (!keys.every(code => /^(?:[A-Z]{2}|-|unknown)$/i.test(code))) return null;
    return keys.filter(code => Object.hasOwn(geography.centers, code));
  }

  async function readCodes() {
    // Only split the query when the country list outgrows the 255-character badge.
    const list = await readMetric("$.byCountry.*~");
    const codes = parseCodes(list);
    if (list.length < 240 && codes) return codes;
    const batches = groups(Object.keys(geography.centers), 60);
    const parts = await Promise.all(batches.map(async batch => parseCodes(await readMetric(countriesPath(batch) + "~"))));
    if (parts.includes(null)) throw new Error("Invalid country list");
    return parts.flat();
  }

  async function readCountries(total) {
    const codes = await readCodes();
    // Request values in the explicit order of known keys, even if new countries have since appeared.
    const batchSize = Math.min(60, Math.floor(240 / (String(total).length + 2)));
    const batches = await Promise.all(groups([...new Set(codes)], batchSize).map(async batch => {
      const values = (await readMetric(countriesPath(batch))).split(/,\s*/);
      if (values.length !== batch.length || !values.every(v => /^\d+$/.test(v) && Number.isSafeInteger(Number(v)))) {
        throw new Error("Invalid country totals");
      }
      return batch.map((code, i) => [code, Number(values[i])]);
    }));
    return Object.fromEntries(batches.flat());
  }

  function validReport(report) {
    if (!Number.isSafeInteger(report?.total) || report.total < 0 || !report.byCountry ||
        !Number.isFinite(Date.parse(report.asOf))) return false;
    let mapped = 0;
    for (const [code, count] of Object.entries(report.byCountry)) {
      if (!Object.hasOwn(geography.centers, code) || !Number.isSafeInteger(count) || count < 0) return false;
      mapped += count;
    }
    // LibreCounter can include views with no country in the worldwide total.
    return mapped <= report.total && (mapped > 0 || report.total === 0);
  }

  function readCache(key) {
    try {
      return JSON.parse(localStorage.getItem(cacheKey + ":" + key));
    } catch { return null; }
  }

  function saveCache(key, entry) {
    try {
      const previous = readCache(key);
      if (Date.parse(previous?.asOf) > Date.parse(entry.asOf)) return;
      localStorage.setItem(cacheKey + ":" + key, JSON.stringify(entry));
    } catch { /* Storage is optional. */ }
  }

  function displayMap(report) {
    asOfLabel.textContent = "Map as of " + new Date(report.asOf).toLocaleDateString("en-US", {
      month: "short", day: "numeric", year: "numeric"
    });
    if (!context) return;
    const countries = Object.entries(report.byCountry).filter(([, views]) => views > 0)
      .map(([code, views]) => ({code, views})).sort((a, b) => b.views - a.views);
    const scale = Math.log(Math.max(10, countries[0]?.views || 0));
    markers = countries.map(({code, views}) => {
      const weight = Math.log(views) / scale;
      return {position: point(...geography.centers[code]), radius: 2.4 + 4.6 * weight,
        color: "hsl(347, 76%, " + (62 - 32 * weight) + "%)"};
    });
    densityLabel.hidden = !markers.length;
    const leader = countries[0];
    topCountry.hidden = !leader || leader.views === countries[1]?.views;
    if (!topCountry.hidden) {
      const name = regionNames?.of(leader.code) || leader.code;
      topCountry.textContent = "Most views · " + name + " (" + formatCount.format(leader.views) + ")";
    }
    redraw();
  }

  const cachedMap = readCache("map");
  const report = validReport(cachedMap) && Date.parse(cachedMap.asOf) > Date.parse(snapshot.asOf) ? cachedMap : snapshot;
  const cachedTotal = readCache("total");
  const hasNewerCount = Number.isSafeInteger(cachedTotal?.total) && cachedTotal.total >= 0 &&
    Date.parse(cachedTotal.asOf) > Date.parse(report.asOf);
  worldCount.textContent = formatCount.format(hasNewerCount ? cachedTotal.total : report.total);
  displayMap(report);
  asOfLabel.hidden = false;

  let mappedTotal = -1;
  async function showTraffic() {
    const asOf = new Date().toISOString();
    const value = await readMetric("$.total");
    const total = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(total)) throw new Error("Invalid page views");
    // A failed country lookup must not discard a successful count on the next load.
    saveCache("total", {total, asOf});
    worldCount.textContent = formatCount.format(total);
    if (!context || total === mappedTotal) return;

    const byCountry = total ? await readCountries(total) : {};
    const next = {total, byCountry, asOf};
    if (!validReport(next)) throw new Error("Inconsistent country totals");
    mappedTotal = total;
    saveCache("map", next);
    displayMap(next);
  }

  async function countLocalPreview() {
    const key = "yuanhao-homepage:local-preview:views";
    const row = figure.querySelector(".preview-views");
    function display(value) {
      row.querySelector("strong").textContent = formatCount.format(value);
      row.hidden = false;
    }
    function increment() {
      const current = Number(localStorage.getItem(key));
      const next = Number.isSafeInteger(current) && current >= 0 ? current + 1 : 1;
      localStorage.setItem(key, String(next));
      display(next);
    }
    if (navigator.locks) await navigator.locks.request(key, increment);
    else increment();
    window.addEventListener("storage", event => {
      if (event.key === key && event.newValue !== null) display(Number(localStorage.getItem(key)));
    });
  }

  const refreshInterval = 120000;
  let refreshDelay = refreshInterval;
  let lastRead = -Infinity;
  let reading = false;
  let timer;
  function refreshWhenDue() {
    clearTimeout(timer);
    if (document.hidden || !navigator.onLine || reading) return;
    const remaining = lastRead + refreshDelay - Date.now();
    if (remaining > 0) {
      timer = setTimeout(refreshWhenDue, remaining);
      return;
    }
    reading = true;
    showTraffic().then(() => {
      asOfLabel.hidden = true;
      refreshDelay = refreshInterval;
    }).catch(() => {
      asOfLabel.hidden = false;
      refreshDelay = 30000;
    }).finally(() => {
      lastRead = Date.now();
      reading = false;
      refreshWhenDue();
    });
  }

  async function startTraffic() {
    if (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
      countLocalPreview().catch(() => { /* Browser storage can be disabled. */ });
    } else if (location.origin === new URL(figure.dataset.site).origin) {
      // One hit per published page load. The shared counter only receives the origin.
      await fetch("https://librecounter.org/counter.svg", {
        mode: "no-cors", credentials: "omit", cache: "no-store", referrerPolicy: "origin", keepalive: true,
        signal: globalThis.AbortSignal?.timeout?.(10000)
      }).catch(() => {});
    }
    document.addEventListener("visibilitychange", refreshWhenDue);
    window.addEventListener("online", refreshWhenDue);
    window.addEventListener("pageshow", refreshWhenDue);
    refreshWhenDue();
  }
  if (document.prerendering) document.addEventListener("prerenderingchange", startTraffic, {once: true});
  else startTraffic();
})();
