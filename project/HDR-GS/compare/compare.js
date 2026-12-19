const scenes = [
  ["bathroom", "Bathroom"], ["chair", "Chair"], ["diningroom", "Dining Room"],
  ["dog", "Dog"], ["sofa", "Sofa"], ["sponza", "Sponza"]
];
const viewer = document.querySelector(".viewer");
const frame = viewer.querySelector(".frame");
const picture = viewer.querySelector(".picture");
const slider = viewer.querySelector("input");
const expand = document.querySelector("#expand");
const notice = document.querySelector(".notice");
const retry = document.querySelector("#retry");
const modes = document.querySelectorAll("[data-split]");
const nav = document.querySelector("nav");
let current;
let request = 0;

function setSplit(value) {
  slider.value = value;
  slider.setAttribute("aria-valuetext", value + "% LDR, " + (100 - value) + "% HDR");
  frame.style.setProperty("--split", value + "%");
  frame.querySelector(".divider").hidden = value === 0 || value === 100;
  const width = frame.clientWidth;
  frame.querySelector(".ldr").hidden = width * value / 100 < 86;
  frame.querySelector(".hdr").hidden = width * (100 - value) / 100 < 86;
  for (const button of modes) {
    const mode = value === 0 || value === 100 ? value : 50;
    button.setAttribute("aria-pressed", Number(button.dataset.split) === mode);
  }
}

// The native range covers the image, so a click, swipe or arrow key moves the same handle.
slider.addEventListener("input", () => setSplit(slider.valueAsNumber));
new ResizeObserver(() => setSplit(slider.valueAsNumber)).observe(frame);
for (const button of modes) {
  button.addEventListener("click", () => setSplit(Number(button.dataset.split)));
}

function image(id, name) {
  const img = new Image();
  img.alt = "";
  img.src = "../assets/scenes/" + id + "/" + name + ".webp";
  return img;
}

async function showScene(index) {
  const ticket = ++request;
  current = index;
  const [id, label] = scenes[index];
  document.title = label + " · LDR vs HDR · HDR-GS";
  document.querySelector("h2").textContent = label;
  slider.setAttribute("aria-label", label + " — LDR share of image");
  for (const link of nav.children) {
    if (link === nav.children[index]) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  notice.hidden = false;
  notice.querySelector("span").textContent = "Loading " + label + "…";
  retry.hidden = true;
  slider.disabled = true;
  setSplit(50);
  const hdr = image(id, "hdr");
  const ldr = image(id, "exposure");
  try {
    // Swap both layers together, even when the user switches scenes during a download.
    await Promise.all([hdr.decode(), ldr.decode()]);
    if (ticket !== request) return;
    picture.replaceChildren(hdr, ldr);
    notice.hidden = true;
    slider.disabled = false;
  } catch {
    if (ticket !== request) return;
    notice.querySelector("span").textContent = "Could not load both views of " + label + ".";
    retry.hidden = false;
  }
}

function openScene(index) {
  if (index === current) return;
  history.pushState(null, "", nav.children[index].href);
  showScene(index);
}

function readScene() {
  const id = new URLSearchParams(location.search).get("scene");
  showScene(Math.max(0, scenes.findIndex(([key]) => key === id)));
}

for (const [index, [id, label]] of scenes.entries()) {
  const link = document.createElement("a");
  link.href = "?scene=" + id;
  link.append(image(id, "hdr"), label);
  link.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) return;
    event.preventDefault();
    openScene(index);
  });
  nav.append(link);
}
document.querySelector("#previous").addEventListener("click", () => openScene((current + scenes.length - 1) % scenes.length));
document.querySelector("#next").addEventListener("click", () => openScene((current + 1) % scenes.length));
retry.addEventListener("click", () => showScene(current));
window.addEventListener("popstate", readScene);
readScene();

// The fixed overlay also works in mobile browsers without the Fullscreen API.
function expanded(active) {
  viewer.classList.toggle("full", active);
  expand.title = active ? "Exit full screen" : "Full screen";
  expand.setAttribute("aria-label", expand.title);
  document.querySelector(".panel").inert = active;
  document.querySelector("header").inert = active;
}
expand.addEventListener("click", async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if (viewer.classList.contains("full")) expanded(false);
  else {
    try { await viewer.requestFullscreen(); }
    catch { expanded(true); }
  }
});
document.addEventListener("fullscreenchange", () => expanded(document.fullscreenElement === viewer));
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !document.fullscreenElement) expanded(false);
});
