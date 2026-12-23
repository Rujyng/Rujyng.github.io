const FOLDER = 'assets/videos/fishing/';

const KINDS = {
  full_catch: 'Full catch',
  partial_catch: 'Landing',
  lost_fish: 'The one that got away',
  story: 'Story',
  thought: 'Thought',
  tip: 'Tip',
  fact: 'Fact',
};
const MOMENTS = { bite: 'Bite', landed: 'Landed', best_look: 'Best look' };

const $ = (id) => document.getElementById(id);
const video = $('video');
const captions = $('captions');

let duration = 0; // of the full video, in seconds
let clips = [];
let source = null; // where the footage comes from: { title, author, url }
let selected = null;
let startAt = 0;  // where the clip being loaded should start

/** Rounds down like the video player does, after clearing tiny adding-up errors such as 89.9999. */
function clock(seconds) {
  const whole = Math.floor(seconds + 0.01);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
const percent = (seconds) => `${(100 * seconds) / duration}%`;

/* A clip is made of one or more segments of the full video, played back to back. */

const firstMoment = (clip) => clip.segments[0].start;
const lastMoment = (clip) => clip.segments.at(-1).end;
const clipLength = (clip) => clip.segments.reduce((total, { start, end }) => total + end - start, 0);

/** Where a moment of the full video falls in the clip. Moments that were cut out move to the next segment. */
function toClipTime(clip, time) {
  let before = 0;
  for (const { start, end } of clip.segments) {
    if (time < end) return before + Math.max(0, time - start);
    before += end - start;
  }
  return before;
}

/** The reverse: which moment of the full video the clip is showing. */
function toVideoTime(clip, time) {
  for (const { start, end } of clip.segments) {
    if (time < end - start) return start + time;
    time -= end - start;
  }
  return lastMoment(clip);
}

/* Playing */

function show(clip, time, play) {
  selected = clip;
  startAt = time;
  const file = FOLDER + (captions.checked ? clip.captioned : clip.file);
  video.poster = FOLDER + clip.poster;
  video.src = file;
  $('download').href = file;
  $('status').textContent = '';
  if (play) video.play().catch(() => {}); // the browser may still want a press of the play button
  for (const { clip: other, pin, item, button } of parts) {
    item.classList.toggle('fh-selected', other === clip);
    for (const control of [pin, button]) control.setAttribute('aria-pressed', other === clip);
  }
  showPosition();
}

/** Plays a clip, from a moment of the full video if one is given. */
function play(clip, moment = firstMoment(clip)) {
  const time = toClipTime(clip, moment);
  if (clip === selected && video.readyState) {
    video.currentTime = time;
    video.play().catch(() => {});
  } else {
    show(clip, time, true);
  }
  video.scrollIntoView({ block: 'nearest' });
}

function showPosition() {
  const time = toVideoTime(selected, video.readyState ? video.currentTime : startAt);
  $('playhead').style.left = percent(time);
  $('now').textContent = `Clip ${clips.indexOf(selected) + 1} is at ${clock(time)}`;
}

/* Building the page */

let parts = []; // the controls that belong to each clip

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}

function addToTimeline(clip, rank) {
  const place = (className, start, end) => {
    const bar = element('div', className);
    bar.style.left = percent(start);
    bar.style.width = percent(end - start);
    bar.addEventListener('click', () => play(clip, start));
    $('track').append(bar);
  };
  place('fh-cut', firstMoment(clip), lastMoment(clip));
  for (const { start, end } of clip.segments) place('fh-kept', start, end);

  const pin = element('button', 'fh-pin', rank);
  pin.setAttribute('aria-label', `Play clip ${rank}, ${KINDS[clip.type]}, from ${clock(firstMoment(clip))}`);
  pin.addEventListener('click', () => play(clip));
  $('pins').append(pin);
  return pin;
}

/** Puts each clip's number above its bar, moved right if it would cover the number before it. */
function placePins() {
  const middle = ({ clip }) => (firstMoment(clip) + lastMoment(clip)) / 2;
  let previous = null;
  for (const part of [...parts].sort((a, b) => middle(a) - middle(b))) {
    const spot = percent(middle(part));
    previous = previous ? `max(${spot}, ${previous} + 30px)` : spot;
    part.pin.style.left = previous;
  }
}

function addToList(clip, rank) {
  const item = element('li', '');
  const button = element('button', 'fh-clip', `${rank}. ${KINDS[clip.type]}`);
  button.append(element('span', '', clock(clipLength(clip))));
  button.addEventListener('click', () => play(clip));
  item.append(button, element('p', '', clip.summary));

  if (clip.moments) {
    const moments = element('div', 'fh-moments');
    for (const [name, time] of Object.entries(clip.moments)) {
      const jump = element('button', '', `${MOMENTS[name]} ${clock(toClipTime(clip, time))}`);
      jump.addEventListener('click', () => play(clip, time));
      moments.append(jump);
    }
    item.append(moments);
  }
  $('clips').append(item);
  return { item, button };
}

async function load() {
  try {
    const response = await fetch(`${FOLDER}highlights.json`);
    if (!response.ok) throw new Error(response.status);
    ({ duration, clips, source } = await response.json());
  } catch (e) {
    $('status').textContent = "The clips couldn't be loaded. Try refreshing the page.";
    return;
  }
  parts = clips.map((clip, index) => ({
    clip,
    pin: addToTimeline(clip, index + 1),
    ...addToList(clip, index + 1),
  }));
  placePins();
  $('length').textContent = clock(duration);
  $('source').textContent = `${source.title} by ${source.author}`;
  $('source').href = source.url;
  $('demo').hidden = false;
  show(clips[0], 0, false);
}

video.addEventListener('loadedmetadata', () => { if (startAt) video.currentTime = startAt; });
video.addEventListener('timeupdate', showPosition);
video.addEventListener('seeking', showPosition);
video.addEventListener('error', () => { $('status').textContent = "This clip couldn't be played. Try another one."; });
// Captions are part of the picture, so switching them swaps the file and carries on from the same moment
captions.addEventListener('change', () => {
  show(selected, video.readyState ? video.currentTime : startAt, !video.paused);
});

load();
