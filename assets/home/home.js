const header = document.querySelector(".masthead");
const menu = document.querySelector(".menu-toggle");
const navigation = document.querySelector("#site-nav");
const compact = window.matchMedia("(max-width: 56rem)");

function setMenu(open) {
  header.classList.toggle("menu-open", open);
  menu.setAttribute("aria-expanded", String(open));
}

function updateMenu() {
  menu.hidden = !compact.matches;
  setMenu(false);
}

header.classList.add("enhanced");
updateMenu();
compact.addEventListener("change", updateMenu);
menu.addEventListener("click", () => setMenu(menu.getAttribute("aria-expanded") === "false"));
navigation.addEventListener("click", () => setMenu(false));
document.addEventListener("click", (event) => {
  if (!header.contains(event.target)) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && header.classList.contains("menu-open")) {
    setMenu(false);
    menu.focus();
  }
});

const sections = [...document.querySelectorAll("main > section[id]")];
const navLinks = [...navigation.querySelectorAll("a")];
if (sections.length) {
  function highlightSection() {
    const threshold = header.getBoundingClientRect().height + 48;
    let current = sections[0];
    for (const section of sections) {
      if (section.getBoundingClientRect().top > threshold) break;
      current = section;
    }
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
      const target = document.getElementById(location.hash.slice(1));
      const linkedSection = target && target.closest("main > section");
      current = linkedSection && linkedSection.getBoundingClientRect().top >= header.offsetHeight - 4
        ? linkedSection : sections[sections.length - 1];
    }
    for (const link of navLinks) {
      if (link.hash === "#" + current.id) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  }
  let pending = false;
  function scheduleHighlight() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      highlightSection();
      pending = false;
    });
  }
  highlightSection();
  window.addEventListener("scroll", scheduleHighlight, {passive: true});
  window.addEventListener("resize", scheduleHighlight);
  window.addEventListener("hashchange", scheduleHighlight);
  window.addEventListener("pageshow", scheduleHighlight);
}

function setUpVideoPreviews() {
  const previews = document.querySelectorAll(".clip video, video.paper-preview");
  if (!previews.length) return;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const products = document.querySelectorAll(".clip video");
  function loadProductSource(video) {
    if (video.dataset.src && !video.hasAttribute("src")) video.src = video.dataset.src;
  }
  function updateProductAutoplay() {
    for (const video of products) video.autoplay = !reducedMotion.matches;
  }
  updateProductAutoplay();
  reducedMotion.addEventListener("change", updateProductAutoplay);
  for (const video of products) video.hidden = false;
  if (!("IntersectionObserver" in window)) {
    products.forEach(loadProductSource);
    return;
  }
  const visible = new Set();
  const pausedByReader = new WeakSet();
  const pausedByPage = new WeakSet();
  function pause(video) {
    if (video.paused) return;
    pausedByPage.add(video);
    video.pause();
  }
  function playIfAllowed(video) {
    if (video.paused && !document.hidden && !reducedMotion.matches && !pausedByReader.has(video)) {
      video.play().catch(() => { /* Native controls allow manual playback. */ });
    }
  }
  const paperThreshold = .08;
  const productThreshold = .5;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const video = entry.target;
      const threshold = video.dataset.src ? productThreshold : paperThreshold;
      if (entry.isIntersecting && entry.intersectionRatio >= threshold) {
        visible.add(video);
        loadProductSource(video);
        playIfAllowed(video);
      } else {
        visible.delete(video);
        pause(video);
      }
    }
  }, {threshold: [0, paperThreshold, productThreshold]});
  for (const video of previews) {
    video.addEventListener("canplay", () => {
      if (visible.has(video)) playIfAllowed(video);
    });
    video.addEventListener("pause", () => {
      if (!pausedByPage.delete(video) && visible.has(video) && !document.hidden && !video.ended) pausedByReader.add(video);
    });
    video.addEventListener("play", () => {
      if (document.hidden || (video.autoplay && !visible.has(video))) pause(video);
      else pausedByReader.delete(video);
    });
    if (video.dataset.gif) video.addEventListener("error", () => {
      observer.unobserve(video);
      visible.delete(video);
      const picture = document.createElement("picture");
      const motion = document.createElement("source");
      motion.media = "screen and (prefers-reduced-motion: no-preference)";
      motion.srcset = video.dataset.gif;
      const poster = new Image(video.width, video.height);
      poster.alt = video.getAttribute("aria-label");
      poster.src = video.poster;
      picture.append(motion, poster);
      video.replaceWith(picture);
    }, {once: true});
    observer.observe(video);
  }
  function syncVisible() {
    visible.forEach(video => {
      if (document.hidden || reducedMotion.matches) pause(video);
      else playIfAllowed(video);
    });
  }
  document.addEventListener("visibilitychange", syncVisible);
  reducedMotion.addEventListener("change", syncVisible);
}
setUpVideoPreviews();
