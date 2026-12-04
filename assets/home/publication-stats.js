(() => {
  const links = document.querySelectorAll(".paper-metrics a");
  const metrics = new Map();
  const numbers = new Intl.NumberFormat("en-US");
  const freshFor = 12 * 60 * 60 * 1000;
  const observer = "IntersectionObserver" in window && new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      refresh(metrics.get(entry.target.dataset.metricKey));
    }
  }, {rootMargin: "100px 0px"});

  function display(metric, count) {
    for (const link of metric.links) {
      const value = link.querySelector("data");
      value.value = String(count);
      value.textContent = numbers.format(count);
      const unit = metric.repo ? "star" : "citation";
      link.querySelector(".metric-unit").textContent = unit + (count === 1 ? "" : "s");
      if (metric.checked) {
        link.title = metric.description + " · " + new Date(metric.checked).toLocaleDateString("en-US");
      }
    }
  }

  async function getCount(metric) {
    let url;
    if (metric.repo) {
      url = "https://api.github.com/repos/" + metric.repo;
    } else {
      // Match the Scholar article ID so changes in the profile ordering are harmless.
      const params = new URLSearchParams({
        url: "https://scholar.google.com/citations?user=" + metric.profile + "&hl=en&pagesize=100",
        query: "//tr[@class='gsc_a_tr'][td/a[contains(@href,':" + metric.article + "')]]/td[@class='gsc_a_c']/a/text()",
        label: "citations",
      });
      url = "https://img.shields.io/badge/dynamic/xml.json?" + params;
    }
    const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(12000) : undefined;
    const response = await fetch(url, {credentials: "omit", signal});
    if (!response.ok) throw new Error("Metric source unavailable");
    const json = await response.json();
    if (metric.repo) {
      if (json.full_name?.toLowerCase() !== metric.repo.toLowerCase()) throw new Error("Repository mismatch");
      return json.stargazers_count;
    }
    return /^\d+$/.test(json.message) ? Number(json.message) : null;
  }

  async function refresh(metric) {
    if (!metric || metric.requested || Date.now() - metric.checked < freshFor) return;
    metric.requested = true;
    try {
      const count = await getCount(metric);
      if (!Number.isSafeInteger(count) || count < 0) return;
      metric.checked = Date.now();
      display(metric, count);
      try { localStorage.setItem(metric.key, JSON.stringify({count, at: metric.checked})); } catch {}
    } catch { /* Keep the most recent verified number if the source is unavailable. */ }
  }

  for (const link of links) {
    const value = link.querySelector("data");
    if (!value) continue;
    const group = link.closest(".paper-metrics");
    const repo = link.dataset.repo;
    const article = link.dataset.scholarId;
    const profile = group.dataset.profile;
    const key = "yuanhao-pub:" + (repo ? "github/" + repo : "scholar/" + profile + ":" + article);
    link.dataset.metricKey = key;
    if (!metrics.has(key)) {
      metrics.set(key, {key, repo, article, profile, links: [], checked: 0,
        snapshot: Date.parse(group.dataset.snapshot), description: link.title.split(" · ").slice(0, -1).join(" · ")});
    }
    metrics.get(key).links.push(link);
  }
  for (const metric of metrics.values()) {
    let count = Number(metric.links[0].querySelector("data").value);
    try {
      const cached = JSON.parse(localStorage.getItem(metric.key));
      if (cached && cached.at >= metric.snapshot && cached.at <= Date.now() && Number.isSafeInteger(cached.count) && cached.count >= 0) {
        count = cached.count;
        metric.checked = cached.at;
      }
    } catch {}
    display(metric, count);
    if (observer) metric.links.forEach(link => observer.observe(link));
    else refresh(metric);
  }
})();
