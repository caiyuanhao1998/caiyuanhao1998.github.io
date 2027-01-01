import {createRenderer, homeView} from './comparison-renderer.js?v=upright';

const contents = document.querySelector('#contents');
const back = document.querySelector('.back-to-contents');
function updateBackLink() {
  // Native fragment navigation can leave a fraction of a pixel above the first section.
  back.hidden = contents.getBoundingClientRect().bottom > 1;
}
window.addEventListener('scroll', updateBackLink, {passive: true});
window.addEventListener('resize', updateBackLink);
updateBackLink();

const sheet = document.querySelector('.mesh-sheet');
const cells = [...sheet.querySelectorAll('.mesh-cell')];
const reset = document.querySelector('#mesh-reset');
const pause = document.querySelector('#mesh-pause');
const start = document.querySelector('#mesh-start');
const base = 'https://huggingface.co/datasets/CaiYuanhao/DiffusionGS/resolve/main/';
const canvas = document.createElement('canvas');
canvas.setAttribute('aria-hidden', 'true');
const visible = new Set();
const views = new Map();
const pointers = new Map();
let renderer, controller, activeRow, frame, previous;
let phase = 0;
let slowFrames = 0;
let rotating = !matchMedia('(prefers-reduced-motion: reduce)').matches;

function schedule() {
  if (!frame && renderer && visible.size && !document.hidden) frame = requestAnimationFrame(draw);
}

// One clock for all rows. A late download joins the same angle as the other models.
function draw(time) {
  frame = null;
  if (!renderer || !visible.size || document.hidden) return;
  if (!renderer.ready()) return schedule();
  if (rotating && !pointers.size) {
    schedule();
    if (previous != null && time - previous < 32) return;
    if (previous != null) {
      const elapsed = time - previous;
      if (slowFrames < 3) slowFrames = elapsed > 80 ? slowFrames + 1 : 0;
      phase = (phase + elapsed * .016) % 360;
    }
    previous = time;
  }
  renderer.draw(phase, views, visible, rotating && slowFrames === 3);
}

function setRotation(enabled) {
  rotating = enabled;
  start.disabled = enabled;
  pause.disabled = !enabled;
  previous = null;
  schedule();
}
pause.addEventListener('click', () => setRotation(false));
start.addEventListener('click', () => setRotation(true));
setRotation(rotating);

function selectRow(row) {
  activeRow?.classList.remove('is-active');
  activeRow = row;
  activeRow?.classList.add('is-active');
}

function resetView() {
  selectRow(null);
  pointers.clear();
  phase = 0;
  previous = null;
  for (const row of sheet.querySelectorAll('.mesh-row')) {
    views.set(row, homeView(row));
  }
  schedule();
}
reset.addEventListener('click', resetView);
resetView();

const visibility = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (isIntersecting) visible.add(target);
    else visible.delete(target);
  }
  if (!visible.size) previous = null;
  schedule();
});
for (const cell of cells) visibility.observe(cell);
document.addEventListener('visibilitychange', () => {
  previous = null;
  schedule();
});
new ResizeObserver(schedule).observe(sheet);

async function load(cell, signal) {
  cell.setAttribute('aria-busy', 'true');
  cell.classList.remove('has-error');
  cell.removeAttribute('title');
  try {
    await renderer.load(cell, base + cell.dataset.model, signal);
    if (signal.aborted) return;
    cell.classList.add('is-ready');
    schedule();
  } catch (error) {
    if (signal.aborted) return;
    cell.classList.add('has-error');
    cell.title = 'Retry loading this mesh';
  }
  cell.removeAttribute('aria-busy');
}

function loadComparison() {
  try {
    renderer = createRenderer(canvas);
  } catch (error) {
    // Retain the paper previews when WebGL 2 is unavailable.
    reset.disabled = pause.disabled = start.disabled = true;
    return;
  }
  sheet.append(canvas);
  controller = new AbortController();
  const {signal} = controller;
  const queue = [...cells];
  // Limit simultaneous GLB downloads and texture decodes, prioritizing visible cells.
  async function worker() {
    while (queue.length && !signal.aborted) {
      const index = queue.findIndex(cell => visible.has(cell));
      const [cell] = queue.splice(Math.max(0, index), 1);
      await load(cell, signal);
    }
  }
  for (let i = 0; i < 4; i++) worker();
}

const preload = new IntersectionObserver(entries => {
  if (entries.some(entry => entry.isIntersecting)) {
    preload.disconnect();
    loadComparison();
  }
}, {rootMargin: '480px 0px'});
preload.observe(sheet);
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  controller?.abort();
  renderer = null;
  previous = null;
  for (const cell of cells) {
    cell.classList.remove('is-ready', 'has-error');
    cell.removeAttribute('aria-busy');
    cell.removeAttribute('title');
  }
});
canvas.addEventListener('webglcontextrestored', () => preload.observe(sheet));

function change(row, dx = 0, dy = 0, factor = 1) {
  const view = views.get(row);
  view.yaw = (view.yaw + dx) % 360;
  const minPitch = Number(row.dataset.minElevation ?? -88);
  view.pitch = Math.min(88, Math.max(minPitch, view.pitch + dy));
  view.zoom = Math.min(3, Math.max(.45, view.zoom * factor));
  schedule();
}

function distance() {
  const [a, b] = pointers.values();
  return Math.hypot(b.x - a.x, b.y - a.y);
}

sheet.addEventListener('pointerdown', event => {
  const cell = event.target.closest('.mesh-cell');
  if (!cell || event.button !== 0 || !renderer) return;
  // Keep horizontal scrolling available until a touch user taps a row.
  if (event.pointerType === 'touch' && activeRow !== cell.parentElement) return;
  selectRow(cell.parentElement);
  cell.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
});

sheet.addEventListener('pointermove', event => {
  const pointer = pointers.get(event.pointerId);
  if (!pointer || !activeRow) return;
  const before = pointers.size === 2 ? distance() : 0;
  const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  if (before > 0) change(activeRow, 0, 0, distance() / before);
  else if (pointers.size === 1) change(activeRow, -dx * .75, dy * .6);
});

for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  sheet.addEventListener(event, e => {
    if (pointers.delete(e.pointerId) && !pointers.size) {
      previous = null;
      schedule();
    }
  });
}

sheet.addEventListener('click', event => {
  const cell = event.target.closest('.mesh-cell');
  if (!cell || !renderer) return;
  selectRow(cell.parentElement);
  if (cell.classList.contains('has-error')) load(cell, controller.signal);
});

sheet.addEventListener('wheel', event => {
  if (!activeRow || event.ctrlKey || !event.target.closest('.is-active .mesh-cell')) return;
  event.preventDefault();
  change(activeRow, 0, 0, Math.exp(-event.deltaY * (event.deltaMode ? .045 : .0018)));
}, {passive: false});

sheet.addEventListener('keydown', event => {
  const cell = event.target.closest('.mesh-cell');
  if (!cell) return;
  const moves = {
    ArrowLeft: [12], ArrowRight: [-12], ArrowUp: [0, -10], ArrowDown: [0, 10],
    '+': [0, 0, 1.15], '=': [0, 0, 1.15], '-': [0, 0, 1 / 1.15]
  };
  if (event.key === 'Escape' || event.key === 'Home') {
    event.preventDefault();
    resetView();
  } else if (Object.hasOwn(moves, event.key)) {
    event.preventDefault();
    change(cell.parentElement, ...moves[event.key]);
  }
});
