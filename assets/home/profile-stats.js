(() => {
  const badges = [...document.querySelectorAll(".profile-badge[data-metric]")];
  if (!badges.length) return;

  const format = new Intl.NumberFormat("en-US");
  const compactDownloads = new Intl.NumberFormat("en-US", {notation: "compact", maximumSignificantDigits: 2});
  const refreshInterval = 5 * 60 * 1000;
  const scholarQuery = new URLSearchParams({
    url: "https://scholar.google.com/citations?user=3YozQwcAAAAJ&hl=en&pagesize=100",
    query: '//*[@id="gsc_rsb_st"]/tbody/tr[1]/td[2]/text()',
    label: "Google Scholar",
    suffix: " citations",
  });

  async function request(url) {
    const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(10000) : undefined;
    const response = await fetch(url, {credentials: "omit", signal});
    if (!response.ok) throw new Error("Unavailable badge source");
    return response;
  }

  function citationValue(message) {
    const match = /^(\d+(?:,\d{3})*) citations$/i.exec(message);
    if (!match) throw new Error("Missing citation count");
    return Number(match[1].replace(/,/g, "")) + " citations";
  }

  async function readScholar() {
    try {
      const response = await request("https://img.shields.io/badge/dynamic/xml.json?" + scholarQuery);
      const {message} = await response.json();
      return {value: citationValue(message), source: "Shields.io"};
    } catch {
      const url = "https://raw.githubusercontent.com/caiyuanhao1998/caiyuanhao1998/main/assets/google-scholar-citations.svg";
      const response = await request(url);
      const svg = new DOMParser().parseFromString(await response.text(), "image/svg+xml");
      const label = svg.documentElement.getAttribute("aria-label") || "";
      return {value: citationValue(label.replace(/^[^:]+:\s*/, "")), source: "GitHub profile snapshot"};
    }
  }

  async function repositoryTotal(url, field) {
    let total = 0;
    const seen = new Set();
    while (url) {
      const response = await request(url);
      const repos = await response.json();
      if (!Array.isArray(repos)) throw new Error("Invalid repository list");
      for (const repo of repos) {
        const count = repo[field];
        if (!Number.isSafeInteger(count) || count < 0) {
          throw new Error("Missing repository count");
        }
        if (repo.id != null) {
          if (seen.has(repo.id)) continue;
          seen.add(repo.id);
        }
        total += count;
      }
      const next = /<([^>]+)>;\s*rel="next"/i.exec(response.headers.get("Link") || "");
      url = next ? new URL(next[1], url).href : null;
    }
    return total;
  }

  async function readGitHubStars() {
    const url = "https://api.github.com/users/caiyuanhao1998/repos?type=all&per_page=100";
    const stars = await repositoryTotal(url, "stargazers_count");
    return {value: stars + (stars === 1 ? " star" : " stars"), source: "GitHub API"};
  }

  async function readDownloads() {
    const [models, datasets] = await Promise.all(["models", "datasets"].map(collection =>
      repositoryTotal("https://huggingface.co/api/" + collection + "?author=CaiYuanhao&expand=downloadsAllTime&limit=100", "downloadsAllTime")
    ));
    return {value: format.format(models + datasets), source: "Hugging Face Hub"};
  }

  function show(badge, entry) {
    let value = entry.value;
    let scope = badge.dataset.scope;
    // Older cached counts used thousands separators or rounded GitHub totals.
    if (badge.dataset.metric === "github" && !/^(?:\d+|\d{1,3}(?:,\d{3})+) stars?$/.test(value)) return;
    if (badge.dataset.metric === "scholar" || badge.dataset.metric === "github") value = value.replace(/,/g, "");
    if (badge.dataset.metric === "huggingface") {
      // The cache keeps the exact total. Older entries also include the unit.
      const count = Number(value.replace(/,/g, "").replace(/\s+downloads?$/i, ""));
      if (!Number.isSafeInteger(count) || count < 0) return;
      value = compactDownloads.format(count).replace("K", "k") + (count === 1 ? " download" : " downloads");
      scope += " (" + format.format(count) + ")";
    }
    badge.querySelector(".badge-value").textContent = value;
    badge.title = scope + " · " + entry.source + " · Retrieved " + new Date(entry.at).toLocaleString();
  }

  const cacheKey = metric => "yuanhao-profile:" + metric;
  const snapshotDate = Date.parse(badges[0].closest("ul").dataset.snapshotDate);
  for (const badge of badges) {
    try {
      const saved = JSON.parse(localStorage.getItem(cacheKey(badge.dataset.metric)));
      if (saved && saved.at >= snapshotDate && typeof saved.value === "string" && typeof saved.source === "string") {
        show(badge, saved);
      }
    } catch { /* The embedded count is available without browser storage. */ }
  }

  const readers = {scholar: readScholar, github: readGitHubStars, huggingface: readDownloads};

  async function refresh(badge) {
    const metric = badge.dataset.metric;
    try {
      const entry = await readers[metric]();
      entry.at = Date.now();
      show(badge, entry);
      try { localStorage.setItem(cacheKey(metric), JSON.stringify(entry)); } catch { /* Optional offline cache. */ }
    } catch { /* Keep the last complete count and its retrieval date. */ }
  }

  let lastCheck = 0;
  function refreshIfDue() {
    if (document.hidden || !navigator.onLine || Date.now() - lastCheck < refreshInterval) return;
    lastCheck = Date.now();
    for (const badge of badges) refresh(badge);
  }
  refreshIfDue();
  setInterval(refreshIfDue, refreshInterval);
  document.addEventListener("visibilitychange", refreshIfDue);
  window.addEventListener("online", refreshIfDue);
})();
