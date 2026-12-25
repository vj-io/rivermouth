// Films a running app for the middle of the film.
//
//   GUARDIAN_PASSCODE=... node video/record.mjs --base http://localhost:3105 [--shots video/shots.mjs] [--only name,name] [--check]
//
// The camera does not run on the wall clock. A move, a scroll or a typed letter is one step and one picture, and each
// picture is a thirtieth of a second of the take, so a busy computer makes filming slower but never makes it stutter.
// While the app itself is doing something, pictures are taken as fast as they come and keep their real distance.
//
// Shots are filmed in order. Each opens its own page, as large as a 1920x1080 screen shows it at 200 %, so that its
// words can be read in a small player. Every picture is 3840x2160 real pixels.
// A shot is { name, path, guardian, before, needs, steps: [{ event, do, until, cut, look, then }] }.
// `do` acts, with the hands below. `until` returns a promise that settles when the thing being filmed has happened,
// never a fixed delay. If it does not happen in time the run names the shot and the step, and exits with 1.
// `cut: true` leaves the wait for it out of the take and writes down how long it was, so the film can say so.
// `look` names what to see at that moment, one locator or several: its place goes in the take, for the film to move in on.
// `still` keeps the window at that moment, a little taller and without the pointer, as work/stills/<name>.jpg; `wide`
// makes the window that wide for it, where more of the page has to fit, and `from` is what stands at its top then.
// `guardian: true` signs in first. `before` prepares the page. Neither is filmed.
// `known` is what one shot tells a later one, such as the address of its letter; it is kept in takes/known.json.
// --check resolves each shot's `needs` (locators that must be there on arrival) and films nothing.
//
// A take is video/work/takes/<name>/: frames/00000.jpg ... at 30 a second, take.mp4 to look at, and take.json with
// { fps, frames, events: { name: seconds }, cuts: [{ at, waited }], looks: { name: [x, y, w, h] } }, which video/build.py
// lines up with the narration.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const HERE = dirname(fileURLToPath(import.meta.url));
const FPS = 30, TAIL = 0.6; // the last state is held a little, or it is lost
const VIEW = { width: 960, height: 540 }, SCALE = 4;
const { values: args } = parseArgs({ options: {
  base: { type: 'string' }, shots: { type: 'string', default: join(HERE, 'shots.mjs') },
  only: { type: 'string' }, check: { type: 'boolean', default: false } } });
if (!args.base) throw new Error('--base is the address of the running app, such as http://localhost:3105');

const KNOWN = join(HERE, 'work/takes/known.json'), SESSION = join(HERE, 'work/session.json');
const known = existsSync(KNOWN) ? JSON.parse(readFileSync(KNOWN, 'utf8')) : {};
if (known.base !== args.base) { for (const k of Object.keys(known)) delete known[k]; known.base = args.base; }
const ease = (k) => k * k * (3 - 2 * k);

// The take shows where the hand is. Headless browsers draw no pointer.
function pointer() {
  const put = () => {
    const el = document.createElement('div');
    el.id = 'film-hand';
    el.style.cssText = 'position:fixed;left:0;top:0;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;'
      + 'background:rgba(11,85,99,.28);border:2px solid #0B5563;box-sizing:border-box;z-index:2147483647;pointer-events:none;'
      + 'transform:translate(-60px,-60px)';
    document.documentElement.append(el);
    window.hidePointer = () => { el.style.transform = 'translate(-60px,-60px)'; }; // no mouse event says that it left
    addEventListener('mousemove', (e) => { el.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; }, true);
    addEventListener('mousedown', () => { el.style.scale = '.7'; }, true);
    addEventListener('mouseup', () => { el.style.scale = '1'; }, true);
  };
  if (document.documentElement) put(); else addEventListener('DOMContentLoaded', put);
}

/** The pictures of one take and its own clock, in seconds. */
function camera(page, raw) {
  const got = [], cuts = [];
  let now = 0;
  const shoot = async () => {
    const file = join(raw, `${got.length}.jpg`), at = now;
    writeFileSync(file, await page.screenshot({ type: 'jpeg', quality: 92, caret: 'initial' }));
    got.push({ file, at });
  };
  return {
    got, cuts, shoot,
    get now() { return now; },
    /** One picture, one frame of the take. */
    async frame() { await shoot(); now += 1 / FPS; },
    /** Films until `happened` settles, in real time, or leaves the whole wait out. */
    async wait(happened, cut) {
      const from = Date.now(), began = now;
      let over = false;
      const end = happened.finally(() => { over = true; });
      end.catch(() => {});
      if (cut) {
        await end;
        cuts.push({ at: now, waited: Math.round((Date.now() - from) / 1000) });
      } else while (!over) { await shoot(); now = began + (Date.now() - from) / 1000; }
      await end;
      now = Math.ceil(now * FPS - 1e-6) / FPS; // back on a whole frame, so that what happened is on the frame its event names
    },
  };
}

// A target is a locator, or a handle on a range of text: both know where they are in the window.
const boxOf = (target) => target.evaluate((x) => { const { x: l, y, width, height } = x.getBoundingClientRect(); return { x: l, y, width, height }; });

// Hands for the shots: a scroll that can be followed, a glide to the target, and quick typing.
const handsOn = (page, film) => {
  let mouse = [page.viewportSize().width * 0.6, page.viewportSize().height + 30];
  return {
    async hold(seconds) { for (let i = 0; i < seconds * FPS; i++) await film.frame(); },
    /** Scrolls until the top of the target is `top` pixels under the top of the window. */
    async show(target, top = 40, seconds = 0.9) {
      const [from, to] = await target.evaluate((el, top) => [scrollY, Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, scrollY + el.getBoundingClientRect().top - top))], top);
      const n = Math.round(seconds * FPS);
      for (let i = 1; i <= n && from !== to; i++) {
        await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), from + (to - from) * ease(i / n));
        await film.frame();
      }
    },
    async point(target, seconds = 0.5) {
      const { height } = page.viewportSize(), b = await boxOf(target);
      if (b.y < 0 || b.y + b.height > height) await this.show(target, height / 2);
      const c = await boxOf(target);
      await this.glide([c.x + c.width / 2, c.y + c.height / 2], seconds);
    },
    async glide(to, seconds) {
      const n = Math.round(seconds * FPS), from = mouse;
      for (let i = 1; i <= n; i++) {
        await page.mouse.move(...(mouse = from.map((v, k) => v + (to[k] - v) * ease(i / n))));
        await film.frame();
      }
    },
    /** Takes the pointer off the window, so that it covers nothing there is to read. */
    async rest() {
      const { width, height } = page.viewportSize();
      await this.glide([width * 0.6, height - 1], 0.3);
      await page.evaluate(() => window.hidePointer());
    },
    async click(target) {
      await target.click({ trial: true }); // waits until it can be clicked
      await this.point(target);
      await page.mouse.down();
      for (let i = 0; i < 3; i++) await film.frame();
      await page.mouse.up();
    },
    async type(target, words) {
      await this.click(target);
      for (const c of words) { await page.keyboard.type(c); await film.frame(); }
    },
  };
};

async function signIn(context) {
  const inside = async () => (await (await context.request.get(new URL('/guardian', args.base).href)).text()).includes('Sign out');
  if (await inside()) return;
  if (!process.env.GUARDIAN_PASSCODE) throw new Error('GUARDIAN_PASSCODE is not set, and this shot needs the guardian');
  const r = await context.request.post(new URL('/api/guardian/login', args.base).href, { data: { passcode: process.env.GUARDIAN_PASSCODE }, headers: { origin: new URL(args.base).origin } });
  if (!r.ok() || !(await inside())) throw new Error(`the guardian could not sign in: ${r.status()}`);
  writeFileSync(SESSION, JSON.stringify(await context.storageState()), { mode: 0o600 });
}

/** The smallest box around the targets that is inside the window, as shares of the window. */
async function around(page, targets) {
  const { width, height } = page.viewportSize();
  const boxes = (await Promise.all(targets.map((t) => boxOf(t.first?.() ?? t)))).map((b) => [Math.max(0, b.x), Math.max(0, b.y), Math.min(width, b.x + b.width), Math.min(height, b.y + b.height)]);
  const [l, t, r, b] = [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...boxes.map((x) => x[i])));
  if (r <= l || b <= t) throw new Error('what to look at is outside the window');
  return [l / width, t / height, (r - l) / width, (b - t) / height].map((v) => +v.toFixed(4));
}

/** 1800x1200 for a gallery. As wide as the film's window, so nothing on the page moves. */
async function still(page, name, width = VIEW.width, from) {
  const y = await page.evaluate(() => scrollY);
  await page.setViewportSize({ width, height: Math.round((width * 2) / 3) });
  await from?.evaluate((el) => scrollTo({ top: el.getBoundingClientRect().top + scrollY - 20, behavior: 'instant' }));
  const picture = await page.screenshot({ style: '#film-hand { display: none }' });
  await page.setViewportSize(VIEW);
  await page.evaluate((top) => scrollTo({ top, behavior: 'instant' }), y);
  mkdirSync(join(HERE, 'work/stills'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', '-', '-vf', 'scale=1800:1200:flags=lanczos', '-q:v', '2', '-frames:v', '1', join(HERE, 'work/stills', `${name}.jpg`)], { input: picture });
}

async function record(browser, shot, index) {
  const name = `shot ${index} (${shot.name})`;
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: SCALE, ...(shot.guardian && existsSync(SESSION) ? { storageState: SESSION } : {}) });
  try {
    if (shot.guardian) await signIn(context);
    const page = await context.newPage();
    page.setDefaultTimeout(180_000); // filming a step takes far longer than the step, and `until` is already listening
    await page.addInitScript(pointer);
    await page.goto(new URL(typeof shot.path === 'function' ? shot.path(known) : shot.path, args.base).href);
    await shot.before?.(page, known);
    await page.evaluate(() => document.fonts.ready);
    for (const [i, need] of (shot.needs?.(page) ?? []).entries()) if (!(await need.count())) throw new Error(`${name}: need ${i} is not on the page: ${need}`);
    if (args.check) return console.log(`${name}: everything it needs is there`);

    const dir = join(HERE, 'work/takes', shot.name), raw = join(dir, 'raw');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(raw, { recursive: true });
    const film = camera(page, raw), hands = handsOn(page, film), events = {}, looks = {};
    await film.frame();
    for (const [i, step] of shot.steps.entries()) {
      try {
        // Listen first, then act, so that something that happens at once is not missed.
        const happened = step.until?.(page, known);
        happened?.catch(() => {});
        await step.do?.(page, hands, known);
        if (happened) await film.wait(happened, step.cut);
        events[step.event] = +film.now.toFixed(3);
        await film.frame();
        await step.then?.(page, known);
        if (step.still) await still(page, step.still, step.wide, step.from?.(page));
        if (step.look) looks[step.event] = await around(page, [await step.look(page, known)].flat());
      } catch (error) {
        throw new Error(`${name}, step ${i} (${step.event}) did not happen: ${String(error.message).split('\n')[0]}`);
      }
    }
    develop(dir, raw, film, { base: args.base, path: new URL(page.url()).pathname, events, looks }, name);
  } finally { await context.close(); }
}

/** Even frames from the pictures and their times. */
function develop(dir, raw, { got, cuts, now }, log, name) {
  const count = Math.ceil((now + TAIL) * FPS);
  mkdirSync(join(dir, 'frames'));
  for (let n = 0, k = 0; n < count; n++) {
    while (k + 1 < got.length && got[k + 1].at <= n / FPS + 1e-6) k++;
    copyFileSync(got[k].file, join(dir, 'frames', `${String(n).padStart(5, '0')}.jpg`));
  }
  rmSync(raw, { recursive: true });
  writeFileSync(join(dir, 'take.json'), JSON.stringify({ ...log, fps: FPS, frames: count, pictures: got.length, cuts: cuts.map((c) => ({ ...c, at: +c.at.toFixed(3) })) }, null, 1));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(dir, 'frames/%05d.jpg'), '-c:v', 'libx264', '-preset', 'veryfast',
    '-crf', '20', '-pix_fmt', 'yuv420p', join(dir, 'take.mp4')], { stdio: ['ignore', 'inherit', 'inherit'] });
  const size = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height,nb_frames', '-of', 'csv=p=0', join(dir, 'take.mp4')]).toString().trim().replace(/,$/, '');
  const want = `${VIEW.width * SCALE},${VIEW.height * SCALE},${count}`;
  if (size !== want) throw new Error(`${name}: the take is ${size}, wanted ${want}`);
  console.log(`${name}: ${size.replace(',', 'x').replace(',', ', ')} frames from ${got.length} pictures, events ${JSON.stringify(log.events)}, waits cut ${JSON.stringify(cuts.map((c) => c.waited))}`);
}

if (!existsSync(args.shots)) throw new Error(`no shot list at ${args.shots}`);
const { default: shots } = await import(pathToFileURL(resolve(args.shots)).href);
const only = args.only?.split(',');
for (const name of only ?? []) if (!shots.some((s) => s.name === name)) throw new Error(`no shot is called ${name}`);
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
try {
  for (const [i, shot] of shots.entries()) {
    if (only && !only.includes(shot.name)) continue;
    await record(browser, shot, i);
    writeFileSync(KNOWN, JSON.stringify(known, null, 1));
  }
} catch (error) {
  // Later shots go on from what this one did, so nothing after it is filmed.
  console.error(error.message);
  process.exitCode = 1;
} finally { await browser.close(); }
