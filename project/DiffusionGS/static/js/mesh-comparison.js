import {createRenderer} from './comparison-renderer.js';

const contents = document.querySelector('#contents');
const back = document.querySelector('.back-to-contents');
function updateBackLink() {
  // Native fragment navigation can leave a fraction of a pixel above the first section.
  back.hidden = contents.getBoundingClientRect().bottom > 1;
}
window.addEventListener('scroll', updateBackLink, {passive: true});
window.addEventListener('resize', updateBackLink);
updateBackLink();

if (matchMedia('(pointer: coarse)').matches) {
  document.querySelector('#mesh-hint').textContent =
    'Swipe to compare. Tap a mesh, then drag to rotate its row or pinch to zoom.';
}

const sheet = document.querySelector('.mesh-sheet');
const status = document.querySelector('.mesh-status');
const reset = document.querySelector('#mesh-reset');
const base = 'https://huggingface.co/datasets/CaiYuanhao/DiffusionGS/resolve/main/';
const canvas = document.createElement('canvas');
canvas.setAttribute('aria-hidden', 'true');
const pointers = new Map();
let renderer, active, frame;
let yaw, pitch, zoom;

function schedule() {
  if (frame || !active) return;
  frame = requestAnimationFrame(() => {
    frame = null;
    if (active) renderer.draw(yaw, pitch, zoom);
  });
}
new ResizeObserver(schedule).observe(sheet);

function clearRow() {
  if (!active) return;
  active.controller.abort();
  active.row.classList.remove('is-active');
  for (const cell of active.cells) {
    cell.classList.remove('is-ready', 'has-error');
    cell.removeAttribute('aria-busy');
  }
  active = null;
  pointers.clear();
  renderer.clear();
  canvas.remove();
  status.textContent = '';
}

function report() {
  const {cells, row} = active;
  const errors = cells.filter(c => c.classList.contains('has-error')).length;
  const ready = cells.filter(c => c.classList.contains('is-ready')).length;
  const name = row.getAttribute('aria-label');
  if (ready + errors < cells.length) {
    status.textContent = 'Loading ' + name + ' · ' + ready + ' of ' + cells.length + ' meshes';
  } else if (errors) {
    status.textContent = 'Some meshes could not load. Select a preview with an orange line to retry.';
  } else {
    status.textContent = name + ' · All seven views are linked';
  }
}

async function load(cell) {
  const {signal} = active.controller;
  cell.setAttribute('aria-busy', 'true');
  cell.classList.remove('has-error');
  try {
    await renderer.load(cell, base + cell.dataset.model, signal);
    if (signal.aborted) return;
    cell.classList.add('is-ready');
    schedule();
  } catch (error) {
    if (signal.aborted) return;
    cell.classList.add('has-error');
  }
  cell.removeAttribute('aria-busy');
  report();
}

// Keep GPU resources for only one row. All other rows display the paper's original renders.
function activate(cell) {
  const row = cell.closest('.mesh-row');
  if (active?.row === row) {
    if (cell.classList.contains('has-error')) load(cell);
    return true;
  }
  clearRow();
  try {
    renderer ??= createRenderer(canvas);
  } catch (error) {
    status.textContent = 'Interactive views need WebGL 2. The original renders and mesh files are still available.';
    return false;
  }
  yaw = 30;
  pitch = 10;
  zoom = 1;
  active = {row, cells: [...row.querySelectorAll('.mesh-cell')], controller: new AbortController()};
  row.classList.add('is-active');
  row.append(canvas);
  load(cell);
  for (const other of active.cells) if (other !== cell) load(other);
  report();
  return true;
}

function change(dx = 0, dy = 0, factor = 1) {
  yaw = (yaw + dx) % 360;
  pitch = Math.min(88, Math.max(-88, pitch + dy));
  zoom = Math.min(3, Math.max(.45, zoom * factor));
  schedule();
}

function distance() {
  const [a, b] = pointers.values();
  return Math.hypot(b.x - a.x, b.y - a.y);
}

sheet.addEventListener('pointerdown', event => {
  const cell = event.target.closest('.mesh-cell');
  if (!cell || event.button !== 0) return;
  // A swipe on an inactive row should still scroll the comparison on touch screens.
  if (event.pointerType === 'touch' && active?.row !== cell.parentElement) return;
  if (!activate(cell)) return;
  cell.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
});

sheet.addEventListener('pointermove', event => {
  const pointer = pointers.get(event.pointerId);
  if (!pointer || !active) return;
  const before = pointers.size === 2 ? distance() : 0;
  const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  if (before > 0) change(0, 0, distance() / before);
  else if (pointers.size === 1) change(-dx * .75, dy * .6);
});

for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  sheet.addEventListener(event, e => pointers.delete(e.pointerId));
}

sheet.addEventListener('click', event => {
  const cell = event.target.closest('.mesh-cell');
  if (cell) activate(cell);
});

sheet.addEventListener('wheel', event => {
  if (!active || event.ctrlKey || !event.target.closest('.is-active .mesh-cell')) return;
  event.preventDefault();
  change(0, 0, Math.exp(-event.deltaY * (event.deltaMode ? .045 : .0018)));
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
    clearRow();
  } else if (Object.hasOwn(moves, event.key)) {
    event.preventDefault();
    if (activate(cell)) change(...moves[event.key]);
  }
});

reset.addEventListener('click', clearRow);
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  clearRow();
  renderer = null;
  status.textContent = 'Rendering paused. Select a mesh to reload the row.';
});
