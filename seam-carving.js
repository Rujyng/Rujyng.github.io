// Load the carver with the same ?v= as this file, so the two always come from the same release
const { SeamCarver } = await import(`./seam-carver.js${new URL(import.meta.url).search}`);

const MAX_EDGE = 800; // larger photos are scaled down so each seam stays fast to find
const SAMPLE = 'assets/images/seam-carving-sample.jpg';

const $ = (id) => document.getElementById(id);
const originalCanvas = $('original');
const carvedCanvas = $('carved');
const carvedCtx = carvedCanvas.getContext('2d');
const runButton = $('run');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let photo = null;   // { pixels, width, height }
let carver = null;
let removed = { vertical: 0, horizontal: 0 }; // seams removed in this run
let state = 'idle'; // idle, running, paused, done
let loadId = 0;
let timings = {};   // per algorithm: { ms, seams }, for the current photo

const DIRECTIONS = { width: ['vertical'], height: ['horizontal'], both: ['vertical', 'horizontal'] };
const directions = () => DIRECTIONS[document.querySelector('input[name="shrink"]:checked').value];
const algorithm = () => document.querySelector('input[name="algorithm"]:checked').value;

/* Loading */

async function load(url, readyMessage) {
  const id = ++loadId;
  if (state === 'running') setState('paused');
  $('status').textContent = 'Loading…';

  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    if (id === loadId) $('status').textContent = "That file couldn't be opened as an image. Try a JPEG, PNG, or WebP.";
    return;
  }
  if (id !== loadId) return; // a newer photo was picked while this one was loading

  const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.round(img.naturalWidth * scale);
  const height = Math.round(img.naturalHeight * scale);
  if (Math.min(width, height) < 10) {
    $('status').textContent = 'That image is too small or too narrow to carve. Try another one.';
    return;
  }

  originalCanvas.width = width;
  originalCanvas.height = height;
  const ctx = originalCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, width, height);
  photo = {
    pixels: new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer),
    width,
    height,
  };
  $('original-size').textContent = `${width} × ${height}`;
  timings = {};
  showTimings();
  reset();
  $('status').textContent = readyMessage + (scale < 1 ? ' Scaled down to keep it quick.' : '');
}

async function loadFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  await load(url, 'Your photo is ready. Press Carve.');
  URL.revokeObjectURL(url);
}

/* Carving */

function reset() {
  if (!photo) return;
  carver = new SeamCarver(photo.pixels, photo.width, photo.height);
  removed = { vertical: 0, horizontal: 0 };
  // The canvas keeps the original size, so the space freed by carving stays visible
  carvedCanvas.width = photo.width;
  carvedCanvas.height = photo.height;
  setState('idle');
  draw();
  $('status').textContent = `Ready to shrink by ${$('amount').value}%.`;
}

function draw(seam = null) {
  const image = new ImageData(carver.width, carver.height);
  carver.render(new Uint32Array(image.data.buffer), { seam, showEnergy: $('show-energy').checked });
  carvedCtx.clearRect(0, 0, carvedCanvas.width, carvedCanvas.height);
  carvedCtx.putImageData(image, 0, 0);
  $('carved-size').textContent = `${carver.width} × ${carver.height}`;
}

const removedCount = () => removed.vertical + removed.horizontal;

/** The amount is a share of the photo's pixels, so it means the same in every direction. */
function reachedTarget() {
  const keep = (photo.width * photo.height * (100 - $('amount').value)) / 100;
  return carver.width * carver.height <= keep || !directions().some((d) => carver.canRemove(d));
}

/** Finds the next seam to remove, timing only the search itself (not the drawing). */
function findSeam() {
  const name = algorithm();
  const options = directions().filter((d) => carver.canRemove(d));
  const start = performance.now();
  const seams = options.map((d) => carver.findSeam(d, name));
  const timing = (timings[name] ??= { ms: 0, seams: 0 });
  timing.ms += performance.now() - start;
  timing.seams += seams.length;
  // With both directions, take the seam with less energy per pixel. Totals would favor the shorter one.
  return seams.reduce((best, seam) => (seam.energy < best.energy ? seam : best));
}

function remove(seam) {
  carver.removeSeam(seam);
  removed[seam.direction]++;
}

const average = (name) => (timings[name] ? timings[name].ms / timings[name].seams : 0);

function showTimings() {
  for (const name of ['dp', 'dijkstra']) {
    $(`time-${name}`).textContent = timings[name] ? `${average(name).toFixed(1)} ms per seam` : '';
  }
}

// Each frame shows the next seam in red, then removes it so the following frame closes the gap.
function step() {
  if (state !== 'running') return;
  if (reduceMotion.matches) {
    // No animation: carve in short bursts that keep the page responsive
    const stop = performance.now() + 30;
    while (!reachedTarget() && performance.now() < stop) remove(findSeam());
  } else {
    const seam = findSeam();
    draw(seam);
    remove(seam);
  }
  showTimings();
  if (!reachedTarget()) {
    requestAnimationFrame(step);
  } else {
    finish();
  }
}

function finish() {
  setState('done');
  draw();
  let message = directions().length > 1
    ? `Done: ${removed.vertical} vertical and ${removed.horizontal} horizontal seams removed.`
    : `Done: ${removedCount()} seams removed.`;
  const dp = average('dp'), dijkstra = average('dijkstra');
  if (dp && dijkstra) {
    message += ` Dynamic programming was ${(dijkstra / dp).toFixed(1)}× as fast as Dijkstra's.`;
  } else {
    message += ` Now try ${dp ? "Dijkstra's algorithm" : 'dynamic programming'} to compare.`;
  }
  $('status').textContent = message;
}

function setState(next) {
  state = next;
  runButton.textContent = { idle: 'Carve', running: 'Pause', paused: 'Resume', done: 'Carve again' }[state];
  runButton.disabled = !photo;
  $('reset').disabled = state === 'idle';
  $('download').disabled = removedCount() === 0 || state === 'running';
}

function run() {
  if (state === 'running') {
    setState('paused');
    draw();
    $('status').textContent = `Paused after ${removedCount()} seams.`;
    return;
  }
  if (state === 'done') reset();
  setState('running');
  $('status').textContent = 'Carving…';
  requestAnimationFrame(step);
}

function download() {
  const canvas = document.createElement('canvas');
  canvas.width = carver.width;
  canvas.height = carver.height;
  const image = new ImageData(carver.width, carver.height);
  carver.render(new Uint32Array(image.data.buffer));
  canvas.getContext('2d').putImageData(image, 0, 0);
  canvas.toBlob((blob) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'seam-carved.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });
}

/* Controls */

$('file').addEventListener('change', (e) => {
  loadFile(e.target.files[0]);
  e.target.value = ''; // so picking the same file again still fires
});
$('sample').addEventListener('click', () => load(SAMPLE, 'Sample photo ready. Press Carve.'));
runButton.addEventListener('click', run);
$('reset').addEventListener('click', reset);
$('download').addEventListener('click', download);
$('show-energy').addEventListener('change', () => { if (carver && state !== 'running') draw(); });
$('amount').addEventListener('input', () => {
  $('amount-label').textContent = `${$('amount').value}%`;
  reset();
});
for (const radio of document.querySelectorAll('input[name="shrink"]')) radio.addEventListener('change', reset);

document.addEventListener('dragover', (e) => {
  e.preventDefault();
  document.body.classList.add('sc-dragging');
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('sc-dragging');
});
document.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('sc-dragging');
  loadFile(e.dataTransfer.files[0]);
});

load(SAMPLE, 'Sample photo ready. Press Carve, or choose your own photo.');
