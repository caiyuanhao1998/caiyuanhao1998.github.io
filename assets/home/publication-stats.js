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
      if (metric.article && metric.article !== link.dataset.scholarId) {
        const url = new URL(link.href);
        url.searchParams.set("citation_for_view", metric.profile + ":" + metric.article);
        link.href = url.href;
        link.dataset.scholarId = metric.article;
      }
      if (metric.checked) {
        link.title = metric.description + " · " + new Date(metric.checked).toLocaleDateString("en-US");
      }
    }
  }

  async function requestJSON(url) {
    const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(12000) : undefined;
    const response = await fetch(url, {credentials: "omit", signal});
    if (!response.ok) throw new Error("Metric source unavailable");
    return response.json();
  }

  async function scholarMessage(profile, query) {
    const params = new URLSearchParams({
      url: "https://scholar.google.com/citations?user=" + profile + "&hl=en&pagesize=100",
      query, label: "citations",
    });
    return (await requestJSON("https://img.shields.io/badge/dynamic/xml.json?" + params)).message;
  }

  async function articleByTitle(metric) {
    // Scholar may replace an article ID. Only accept a unique full title on this profile.
    const heading = metric.links[0].closest("article")?.querySelector("h1, h4");
    // Scholar renders the superscript in R²-Gaussian as an SVG without text.
    const title = heading?.textContent.toLowerCase().replace(/[\s"²]/g, "");
    if (!title) return null;
    const normalized = `translate(., 'ABCDEFGHIJKLMNOPQRSTUVWXYZ "²', 'abcdefghijklmnopqrstuvwxyz')`;
    const href = await scholarMessage(metric.profile,
      `(//a[@class='gsc_a_at'][${normalized}="${title}"])[last()=1]/@href`);
    const key = new URL(href, "https://scholar.google.com").searchParams.get("citation_for_view");
    const match = key?.match(/^([\w-]+):([\w-]+)$/);
    return match?.[1] === metric.profile ? match[2] : null;
  }

  async function getCount(metric) {
    if (metric.repo) {
      const json = await requestJSON("https://api.github.com/repos/" + metric.repo);
      if (json.full_name?.toLowerCase() !== metric.repo.toLowerCase()) throw new Error("Repository mismatch");
      return json.stargazers_count;
    }
    const citations = article => scholarMessage(metric.profile,
      `//tr[@class='gsc_a_tr'][td/a[contains(@href,':${article}')]]/td[@class='gsc_a_c']/a/text()`);
    let message = await citations(metric.article);
    if (message === "no result") {
      const article = await articleByTitle(metric);
      if (!article || article === metric.article) return null;
      message = await citations(article);
      metric.article = article;
    }
    return /^\d+$/.test(message) ? Number(message) : null;
  }

  async function refresh(metric) {
    if (!metric || metric.requested || Date.now() - metric.checked < freshFor) return;
    metric.requested = true;
    try {
      const count = await getCount(metric);
      if (!Number.isSafeInteger(count) || count < 0) return;
      metric.checked = Date.now();
      display(metric, count);
      try { localStorage.setItem(metric.key, JSON.stringify({count, at: metric.checked, article: metric.article})); } catch {}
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
        if (metric.article && typeof cached.article === "string" && /^[\w-]+$/.test(cached.article)) {
          metric.article = cached.article;
        }
      }
    } catch {}
    display(metric, count);
    if (observer) metric.links.forEach(link => observer.observe(link));
    else refresh(metric);
  }
})();
