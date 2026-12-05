// The visit, start to finish: arrive, enter, set up, shoot, develop, print.
import { Stage } from './stage.js?v=1';
import { Feed } from './feed.js?v=1';
import { Sound } from './sound.js?v=1';
import { FILTERS, applyFilter, filtered } from './filters.js?v=1';
import { LAYOUTS, HALVES, PAPERS, composeStrip, joinHalves, exportHalf, importHalf, toBlob } from './strip.js?v=1';

const $ = (s) => document.querySelector(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Add ?camera=demo to the address to skip the camera and use the stand-in picture.
const forceStandIn = new URLSearchParams(location.search).get('camera') === 'demo';

const stage = new Stage($('#stage'));
const feed = new Feed();
const sound = new Sound();

const session = {
  mode: 'solo', // 'solo' | 'halves'
  role: 'solo', // 'solo' | 'starter' (takes the left halves) | 'finisher' (takes the right)
  layout: LAYOUTS[0],
  filter: FILTERS[0],
  paper: PAPERS[0],
  shots: [], // solo frames, raw
  left: null, // raw left halves
  right: null, // raw right halves
  final: null, // the finished strip canvas
  run: 0, // bumped whenever a shoot is abandoned
};

const PROMPTS = {
  solo: ['Look straight into the lens', 'Now something silly', 'Look away, like you do not care', 'Last one. Biggest smile'],
  starter: ['Lean toward the middle', 'Hold out half a heart', 'Reach in for a high five', 'Blow a kiss across'],
  finisher: ['Lean in to meet them', 'Finish the heart', 'High five back', 'Catch the kiss'],
};

// --- Screens ---------------------------------------------------------------

function show(name) {
  document.body.dataset.screen = name;
  $('#leave').hidden = !['setup', 'shoot', 'halfready'].includes(name);
}

let toastTimer;
function toast(text, ms = 5200) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}

function goLanding() {
  stage.sway = 0.1;
  // Keep the booth clear of the words: beside them on a wide screen, above them on a phone.
  stage.shiftGoal = innerWidth > 820 ? 0.17 : 0;
  stage.liftGoal = innerWidth > 820 ? 0 : 0.2;
  show('landing');
}

async function enterBooth() {
  sound.unlock();
  show('moving');
  await stage.enter(sound);
  openSetup();
}

// --- Setup: who, which strip, which look, which paper -----------------------

let setupBuilt = false;
let thumbTimer;

function choice(container, items, isOn, pick, render) {
  container.replaceChildren(...items.map((item) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(isOn(item)));
    render(b, item);
    b.addEventListener('click', () => {
      pick(item);
      for (const other of container.children) other.setAttribute('aria-pressed', String(other === b));
    });
    return b;
  }));
}

function buildSetup() {
  const modes = [
    { id: 'solo', name: 'Just me', note: 'One sitter, one strip' },
    { id: 'halves', name: 'Two halves', note: 'You take half, a friend finishes it' },
  ];
  choice($('#modeSeg'), modes, (m) => m.id === session.mode, (m) => {
    session.mode = m.id;
    session.role = m.id === 'halves' ? 'starter' : 'solo';
    $('#layoutField').hidden = m.id === 'halves';
  }, (b, m) => { b.innerHTML = `<b>${m.name}</b><span>${m.note}</span>`; });

  choice($('#layoutSeg'), LAYOUTS, (l) => l === session.layout, (l) => { session.layout = l; },
    (b, l) => { b.innerHTML = `<b>${l.name}</b><span>${l.note}</span>`; });

  choice($('#lookRow'), FILTERS, (f) => f === session.filter, (f) => { session.filter = f; }, (b, f) => {
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 72;
    b.title = f.note;
    b.append(c, f.name);
  });

  choice($('#paperRow'), PAPERS, (p) => p === session.paper, (p) => { session.paper = p; }, (b, p) => {
    b.style.background = p.color;
    b.title = p.name;
    b.setAttribute('aria-label', `${p.name} paper`);
  });
  setupBuilt = true;
}

function openSetup() {
  if (!setupBuilt) buildSetup();
  const finishing = session.role === 'finisher';
  $('#modeField').hidden = finishing;
  $('#layoutField').hidden = finishing || session.mode === 'halves';
  $('#startBtn').disabled = !feed.ready;
  $('#feedNote').textContent = finishing ? 'Finishing a friend’s strip' : (feed.ready ? feedLine() : 'Waiting for the camera…');
  stage.liftGoal = 0.13; // nudge the camera wall up so the lens stays in view above the card
  show('setup');

  if (!feed.ready) {
    feed.start(forceStandIn).then(() => {
      $('#startBtn').disabled = false;
      if (!finishing) $('#feedNote').textContent = feedLine();
      if (feed.kind === 'standin' && !forceStandIn) {
        toast('No camera was available, so the booth is using a stand-in picture. Allow the camera for this page and reload to use yours.', 8000);
      }
    });
  }

  // Live swatches: the same picture through every look.
  const scratch = document.createElement('canvas');
  scratch.width = 96;
  scratch.height = 72;
  const sctx = scratch.getContext('2d', { willReadFrequently: true });
  clearInterval(thumbTimer);
  thumbTimer = setInterval(() => {
    if (document.body.dataset.screen !== 'setup') return clearInterval(thumbTimer);
    feed.draw(sctx, 96, 72);
    [...$('#lookRow').children].forEach((b, i) => {
      const img = sctx.getImageData(0, 0, 96, 72);
      b.firstChild.getContext('2d').putImageData(applyFilter(img, FILTERS[i], 3), 0, 0);
    });
  }, 130);
}

const feedLine = () => (feed.kind === 'camera' ? 'Camera is on' : 'Stand-in picture (no camera)');

// --- The shoot --------------------------------------------------------------

let live = null; // { canvas, ctx, w, h } the slot currently showing the camera

function liveLoop() {
  requestAnimationFrame(liveLoop);
  if (!live) return;
  feed.draw(live.ctx, live.w, live.h);
  const img = live.ctx.getImageData(0, 0, live.w, live.h);
  live.ctx.putImageData(applyFilter(img, session.filter, (performance.now() | 0) || 1), 0, 0);
}
requestAnimationFrame(liveLoop);

function slotCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function paint(canvas, raw, seed) {
  canvas.width = raw.width;
  canvas.height = raw.height;
  canvas.getContext('2d').drawImage(filtered(raw, session.filter, seed), 0, 0);
}

/** Builds the on-screen strip and returns the slot each new photo goes into. */
function buildStrip(layout) {
  const strip = $('#strip');
  strip.className = 'strip';
  strip.style.setProperty('--cols', layout.cols);
  strip.style.setProperty('--ar', layout.frame[0] / layout.frame[1]);
  strip.style.setProperty('--fh', layout.view);
  strip.style.setProperty('--paper-c', session.paper.color);
  const slots = [];
  strip.replaceChildren(...Array.from({ length: layout.poses }, (_, i) => {
    const frame = document.createElement('div');
    frame.className = 'frame';
    if (layout === HALVES) {
      frame.classList.add('split');
      const [hw, hh] = HALVES.half;
      const leftEl = document.createElement('div');
      const rightEl = document.createElement('div');
      leftEl.className = rightEl.className = 'half';
      const mine = session.role === 'finisher' ? rightEl : leftEl;
      const theirs = session.role === 'finisher' ? leftEl : rightEl;
      const c = slotCanvas(hw / 2, hh / 2);
      mine.append(c);
      if (session.role === 'finisher') {
        const their = slotCanvas(hw, hh);
        paint(their, session.left[i], 7 + i * 131);
        theirs.append(their);
      } else {
        const n = document.createElement('span');
        n.className = 'n';
        theirs.append(n);
      }
      frame.append(leftEl, rightEl);
      slots.push({ el: mine, canvas: c, w: hw, h: hh, number: theirs.querySelector('.n') });
    } else {
      const [fw, fh] = layout.frame;
      const c = slotCanvas(fw / 2, fh / 2);
      frame.append(c);
      slots.push({ el: frame, canvas: c, w: fw, h: fh, number: null });
    }
    return frame;
  }));
  return slots;
}

async function shoot() {
  const run = ++session.run;
  const gone = () => run !== session.run;
  const layout = session.mode === 'halves' ? HALVES : session.layout;
  const prompts = PROMPTS[session.role];
  const slots = buildStrip(layout);
  const taken = [];

  $('#shootTitle').innerHTML = session.mode === 'halves' ? '4 poses<br>2 people<br>1 strip' : `${layout.poses} poses<br>1 strip`;
  $('#shootSub').textContent = `${session.filter.name} · ${session.paper.name} paper`;
  $('#barFill').style.width = '0%';
  $('#count').textContent = '';
  stage.liftGoal = 0;
  show('shoot');
  sound.unlock();
  sound.music(true);

  for (let i = 0; i < layout.poses; i++) {
    const slot = slots[i];
    $('#prompt').textContent = prompts[i % prompts.length];
    $('#poseNo').textContent = `Pose ${i + 1} of ${layout.poses}`;
    slot.el.classList.add('now');
    slot.canvas.width = slot.w / 2;
    slot.canvas.height = slot.h / 2;
    live = { canvas: slot.canvas, ctx: slot.canvas.getContext('2d', { willReadFrequently: true }), w: slot.w / 2, h: slot.h / 2 };

    await wait(i === 0 ? 1500 : 900);
    if (gone()) return;
    for (const n of [3, 2, 1]) {
      $('#count').textContent = n;
      if (slot.number) slot.number.textContent = n;
      sound.beep(n === 1);
      await wait(900);
      if (gone()) return;
    }
    $('#count').textContent = '';
    if (slot.number) slot.number.textContent = '';

    // The picture itself: full size, unfiltered, kept for the print.
    live = null;
    const raw = slotCanvas(slot.w, slot.h);
    feed.draw(raw.getContext('2d'), slot.w, slot.h);
    taken.push(raw);
    fireFlash();
    paint(slot.canvas, raw, 7 + i * 131);
    slot.el.classList.remove('now');
    $('#barFill').style.width = `${((i + 1) / layout.poses) * 100}%`;
    await wait(1000);
    if (gone()) return;
  }

  sound.music(false);
  $('#prompt').textContent = session.role === 'starter' ? 'Developing your half' : 'Developing';
  $('#poseNo').textContent = 'Hold on. Do not shake it.';
  $('#strip').classList.add('developing');
  await wait(3300);
  if (gone()) return;

  if (session.role === 'starter') {
    session.left = taken;
    const preview = composeStrip({
      layout: HALVES, paper: session.paper, filter: session.filter, caption: 'HALF A STRIP',
      frames: taken.map((l) => joinHalves(l, null)),
    });
    $('#halfImg').src = preview.toDataURL('image/png');
    show('halfready');
  } else {
    if (session.role === 'finisher') session.right = taken;
    else session.shots = taken;
    await printOut();
  }
}

function fireFlash() {
  const el = $('#flash');
  el.classList.remove('go');
  void el.offsetWidth; // restart the animation
  el.classList.add('go');
  stage.flash();
  sound.shutter();
}

// --- Out of the slot --------------------------------------------------------

async function printOut() {
  const halves = session.mode === 'halves';
  const layout = halves ? HALVES : session.layout;
  const frames = halves ? session.left.map((l, i) => joinHalves(l, session.right[i])) : session.shots;
  session.final = composeStrip({
    layout, paper: session.paper, filter: session.filter, frames, caption: halves ? 'TWO HALVES' : 'PHOTOS',
  });
  feed.stop();

  show('moving');
  await stage.exitToSlot(sound);
  await stage.printStrip(session.final, sound);

  $('#resultImg').src = session.final.toDataURL('image/png');
  $('#shareBtn').hidden = !navigator.canShare;
  show('result');
}

async function download(canvas, name) {
  const url = URL.createObjectURL(await toBlob(canvas));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/** Opens the device's share sheet with the picture; saves it instead where that is not possible. */
async function shareOrSave(canvas, name, text) {
  const file = new File([await toBlob(canvas)], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Photo booth', text });
      return 'shared';
    } catch (err) {
      if (err.name === 'AbortError') return 'cancelled';
    }
  }
  await download(canvas, name);
  return 'saved';
}

async function leave() {
  session.run++;
  live = null;
  sound.music(false);
  feed.stop();
  session.mode = 'solo';
  session.role = 'solo';
  session.left = session.right = null;
  setupBuilt = false;
  show('moving');
  await stage.toOutside();
  goLanding();
}

// --- Buttons ----------------------------------------------------------------

$('#enterBtn').addEventListener('click', enterBooth);
$('#startBtn').addEventListener('click', shoot);
$('#leave').addEventListener('click', leave);
$('#againBtn').addEventListener('click', leave);

$('#mute').addEventListener('click', (e) => {
  const muted = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(muted));
  e.currentTarget.textContent = muted ? 'Sound off' : 'Sound on';
  sound.unlock();
  sound.setMuted(muted);
});

$('#haveHalfBtn').addEventListener('click', () => $('#halfFile').click());
$('#halfFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    session.left = await importHalf(file);
    session.mode = 'halves';
    session.role = 'finisher';
    enterBooth();
  } catch (err) {
    toast(err.message || 'That file could not be opened.');
  }
});

$('#sendHalfBtn').addEventListener('click', async () => {
  const how = await shareOrSave(exportHalf(session.left), 'booth-half.png', 'Finish my photo strip: open the booth and tap "I have a half".');
  if (how === 'saved') toast('Saved as booth-half.png. Send that picture to your friend. They open the booth and tap “I have a half”.', 9000);
});
$('#finishHereBtn').addEventListener('click', () => { session.role = 'finisher'; shoot(); });
$('#retakeBtn').addEventListener('click', () => { session.role = 'starter'; shoot(); });

$('#saveBtn').addEventListener('click', () => download(session.final, 'photo-strip.png'));
$('#shareBtn').addEventListener('click', () => shareOrSave(session.final, 'photo-strip.png', 'Fresh from the photo booth'));

// --- Go ---------------------------------------------------------------------

try {
  await stage.load((p) => { $('#loadText').textContent = `Building the booth… ${Math.round(p * 100)}%`; });
  goLanding();
} catch (err) {
  console.error(err);
  $('#loadText').textContent = 'The booth could not be loaded. Check your connection and reload the page.';
}

window.__booth = { stage, session, feed, sound, shoot, enterBooth, leave };
