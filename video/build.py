"""Builds the Rivermouth film. Run it with the brag-scaled Python:

    PLAYWRIGHT_BROWSERS_PATH=~/.cache/brag-scaled/ms-playwright ~/.claude/brag-scaled-venv/bin/python video/build.py all

'all' runs voice, titles, middle, score, captions, film and extras (a file under 10 MB, a thumbnail and the title as
a still). Each can be run alone, and so can heard
(two transcribers check the voice) and time (writes the times into the OpenMotion project and checks it).
OPENMOTION names a clone of OpenMotion; see docs/opendesign.md.
Every time in the film comes from the measured narration (work/film.json). Nothing else holds a time.
"""
import json, math, os, re, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORK = HERE / 'work'
OM = HERE.parent / 'design' / 'openmotion'
FPS = 30
PLUGIN = max((Path.home() / '.claude/plugins/cache/brag-scaled/brag-scaled').iterdir(),
             key=lambda p: [int(n) for n in re.findall(r'\d+', p.name)])
SKILLS = PLUGIN / 'skills'

# Silences, in seconds. The voice sets every other length.
OPEN = 1.0          # the pen runs before the first word
SENTENCE = 0.5      # between sentences of one line
LINE = 1.35         # between lines
TITLES_TAIL = 1.3   # the name is held, then the line runs flat into the middle
MIDDLE_HEAD = 0.5
MIDDLE_TAIL = 0.7   # the line runs flat out of the last board
END_HEAD = 0.9
END_HOLD = 3.6      # the end card is held to be read


def run(*cmd, **kw):
    print('$', ' '.join(str(c) for c in cmd), flush=True)
    return subprocess.run([str(c) for c in cmd], check=True, **kw)


def frame(t):
    return round(t * FPS)


def script():
    return json.loads((HERE / 'script.json').read_text())


def text(sentence, which):
    return ''.join(p if isinstance(p, str) else p[which] for p in sentence)


def narrate(lines, out, *flags, voice, speed):
    src = WORK / f'{out}.script.json'
    src.write_text(json.dumps(lines))
    run(sys.executable, SKILLS / 'narrate/scripts/narrate.py', src, '--voice', voice, '--speed', speed,
        '--out', WORK / f'{out}.wav', '--timings', WORK / f'{out}.json', *flags)
    got = json.loads((WORK / f'{out}.json').read_text())
    got = got['lines'] if isinstance(got, dict) else got
    assert [g['text'] for g in got] == [l['text'] for l in lines], 'narrate returned the lines in another order'
    return got


def voice():
    """Measure each sentence, place it, and write work/film.json, the only clock in the film."""
    s = script()
    WORK.mkdir(exist_ok=True)
    say = [(l, i, x) for l in s['lines'] for i, x in enumerate(l['say'])]
    opts = dict(voice=s['voice'], speed=s['speed'])
    durs = [g['dur'] for g in narrate([{'t': n * 0.01, 'text': text(x, 0)} for n, (_, _, x) in enumerate(say)],
                                      'measure', '--measure-only', **opts)]

    pieces, t, prev = {}, 0.0, None
    sentences = []
    for (line, i, x), dur in zip(say, durs):
        piece = line['piece']
        if piece != prev:
            if prev:
                # The piece ends on a whole frame, so the joins can be cut by frame number.
                pieces[prev]['end'] = frame(t + {'titles': TITLES_TAIL, 'middle': MIDDLE_TAIL}[prev])
                t = pieces[prev]['end'] / FPS
            pieces[piece] = {'start': frame(t)}
            t += {'titles': OPEN, 'middle': MIDDLE_HEAD, 'end': END_HEAD}[piece]
        elif i == 0:
            t += LINE
        else:
            t += SENTENCE
        t += line.get('pause', 0) if i == 0 else 0
        sentences.append({'id': line['id'] + 'abcdefgh'[i], 'line': line['id'], 'piece': piece,
                          't0': round(t, 3), 't1': round(t + dur, 3), 'spoken': text(x, 0), 'printed': text(x, 1),
                          'burn': line.get('burn', True)})
        t += dur + (line.get('hold', 0) if i == len(line['say']) - 1 else 0)
        prev = piece
    pieces[prev]['end'] = frame(t + END_HOLD)

    got = narrate([{'t': x['t0'], 'text': x['spoken']} for x in sentences], 'voice', **opts)
    for g, x in zip(got, sentences):
        assert abs(g['t'] - x['t0']) < 0.002 and abs(g['dur'] - (x['t1'] - x['t0'])) < 0.02, (g, x)
    film = {'fps': FPS, 'frames': pieces[prev]['end'], 'duration': pieces[prev]['end'] / FPS,
            'pieces': pieces, 'sentences': sentences}
    (WORK / 'film.json').write_text(json.dumps(film, indent=1))
    words = sum(len(x['spoken'].split()) for x in sentences)
    print(f"film {film['duration']:.2f} s, {len(sentences)} sentences, {words} words, "
          f"{words / film['duration'] * 60:.0f} words a minute overall")
    for l in s['lines']:
        xs = [x for x in sentences if x['line'] == l['id']]
        print(f"  line {l['id']:>2}  {xs[0]['t0']:7.2f} to {xs[-1]['t1']:7.2f}  {xs[-1]['t1'] - xs[0]['t0']:5.2f} s")
    return film


def cue_clock(piece, film):
    """Turns '1a@0.6+0.2' into seconds on the piece's own clock: 60% through sentence 1a, plus 0.2 s."""
    start = film['pieces'][piece]['start'] / FPS
    length = (film['pieces'][piece]['end'] - film['pieces'][piece]['start']) / FPS
    say = {x['id']: (x['t0'] - start, x['t1'] - start) for x in film['sentences'] if x['piece'] == piece}

    def at(cue):
        m = re.fullmatch(r'(?:(end)|(\w+)@([\d.]+)|([\d.]+))([+-][\d.]+)?', cue)
        assert m, f'cannot read the cue {cue}'
        end, sid, share, plain, plus = m.groups()
        base = length if end else float(plain) if plain else say[sid][0] + (say[sid][1] - say[sid][0]) * float(share)
        return base + float(plus or 0)
    return at, say, length


def course():
    """The real course, flattened to a plane at its own latitude and scaled to one unit wide."""
    m = json.loads((HERE.parent / 'config/river-lines.json').read_text())['maumee']
    lat0 = sum(p[1] for p in m['line']) / len(m['line'])
    k = math.cos(math.radians(lat0))
    xy = [(p[0] * k, -p[1]) for p in m['line']]
    x0, y0 = min(p[0] for p in xy), min(p[1] for p in xy)
    w = max(p[0] for p in xy) - x0
    unit = lambda p: [round((p[0] - x0) / w, 5), round((p[1] - y0) / w, 5)]
    dist = [0]
    for a, b in zip(xy, xy[1:]):
        dist.append(dist[-1] + math.dist(a, b))
    along = lambda km: xy[min(range(len(xy)), key=lambda i: abs(dist[i] / dist[-1] * m['lengthKm'] - km))]
    fort_wayne = (-85.133 * k, -41.083)  # where the St. Marys and the St. Joseph meet and the Maumee begins
    data = {'points': [unit(p) for p in xy], 'height': round((max(p[1] for p in xy) - y0) / w, 5),
            'fortWayne': unit(min(xy, key=lambda p: math.dist(p, fort_wayne))),
            'waterville': unit(along(m['gauges'][0]['km'])), 'source': m['source']}
    return ('// Generated by video/build.py from config/river-lines.json: the USGS main-stem course of the Maumee.\n'
            f'window.RIVERMOUTH_COURSE = {json.dumps(data)};\n'
            'window.RIVERMOUTH_COURSE.at = function (x, y, w) {\n'
            '  const put = (p) => [x + p[0] * w, y + p[1] * w];\n'
            '  return { points: this.points.map(put), fortWayne: put(this.fortWayne), waterville: put(this.waterville),\n'
            '    box: { x, y, w, h: this.height * w } };\n'
            '};\n')


def openmotion():
    root = os.environ.get('OPENMOTION')
    assert root and (Path(root) / 'scripts/lint-project.mjs').exists(), \
        'set OPENMOTION to a clone of OpenMotion with its dependencies installed; see docs/opendesign.md'
    return Path(root)


def engine_env(om):
    """Only the engine gets this: a home of its own, no telemetry, and OpenMotion's own capture fix."""
    shells = sorted((Path.home() / 'Library/Caches/ms-playwright').glob('chromium_headless_shell-*/*/chrome-headless-shell'))
    home = WORK / 'engine-home'
    home.mkdir(exist_ok=True)
    return {**os.environ, 'HOME': str(home), 'HYPERFRAMES_NO_TELEMETRY': '1', 'DO_NOT_TRACK': '1',
            'HYPERFRAMES_NO_UPDATE_CHECK': '1', 'HYPERFRAMES_NO_AUTO_INSTALL': '1',
            'NODE_OPTIONS': f'--import={(om / "shared/hyperframes-capture-fix.mjs").as_uri()}',
            'HYPERFRAMES_BROWSER_PATH': os.environ.get('HYPERFRAMES_BROWSER_PATH') or str(shells[-1])}


def time_titles():
    """Writes the measured times into the OpenMotion project, then refreshes and checks its package."""
    film = json.loads((WORK / 'film.json').read_text())
    timing = {}
    for name, piece in (('titles', 'titles'), ('endcard', 'end')):
        at, say, length = cue_clock(piece, film)
        timing[name] = {'duration': round(length, 4), 'say': {k: [round(a, 3), round(b, 3)] for k, (a, b) in say.items()}}
        page = OM / 'compositions' / f'{name}.html'

        def clip(m):
            tag = m.group(0)
            a, b = (at(re.search(rf'data-{k}="([^"]+)"', tag).group(1)) for k in ('in', 'out'))
            assert 0 <= a < b <= length + 1e-6, (tag, a, b)
            return re.sub(r'data-start="[^"]*" data-duration="[^"]*"', f'data-start="{a:.3f}" data-duration="{b - a:.3f}"', tag)
        page.write_text(re.sub(r'<div [^>]*data-in="[^>]*>', clip, page.read_text()))
    (OM / 'assets/timing.js').write_text('// Generated by video/build.py from the measured narration, in seconds on each scene\'s own clock.\n'
                                         f'window.RIVERMOUTH = {json.dumps(timing, indent=1)};\n')
    (OM / 'assets/course.js').write_text(course())
    (OM / 'DESIGN.md').write_text((HERE.parent / 'design/DESIGN.md').read_text())
    a, b = timing['titles']['duration'], timing['endcard']['duration']
    index = (OM / 'index.html').read_text()
    cut = math.floor(a * 1000) / 1000  # rounded down, so the end card is on by its first frame and not one frame late
    for host, start, length in (('film', 0, a + b), ('titles', 0, cut), ('endcard', cut, a + b - cut)):
        index, n = re.subn(rf'(<div id="{host}" .*?data-start=")[^"]*(" data-duration=")[^"]*', rf'\g<1>{start:g}\g<2>{length:g}', index)
        assert n == 1, host
    (OM / 'index.html').write_text(index)
    om = openmotion()
    run('node', om / 'packages/motion-package/cli.mjs', 'lock', OM)
    run('node', om / 'packages/motion-package/cli.mjs', 'check', OM)
    run('node', om / 'scripts/lint-project.mjs', om, OM)


def titles(quality='delivery'):
    """Renders the OpenMotion project with the engine version OpenMotion pins."""
    time_titles()
    om = openmotion()
    run('node', om / 'node_modules/hyperframes/dist/cli.js', 'render', OM, '--output', WORK / 'titles.mp4',
        '--fps', FPS, '--quality', quality, '--workers', os.environ.get('WORKERS', '4'), '--quiet', env=engine_env(om))
    film = json.loads((WORK / 'film.json').read_text())['pieces']
    want = film['titles']['end'] - film['titles']['start'] + film['end']['end'] - film['end']['start']
    assert frames(WORK / 'titles.mp4') == want, f'the engine wrote {frames(WORK / "titles.mp4")} frames, wanted {want}'


def middle_data():
    """Times and boards for video/film, on the middle's own clock."""
    film = json.loads((WORK / 'film.json').read_text())
    piece = film['pieces']['middle']
    start = piece['start'] / FPS
    boards = []
    for l in script()['lines']:
        if l['piece'] != 'middle':
            continue
        say = [[round(x['t0'] - start, 3), round(x['t1'] - start, 3)] for x in film['sentences'] if x['line'] == l['id']]
        boards.append({k: l.get(k) for k in ('id', 'shot', 'shows', 'motif', 'card')} | {'say': say, 'end': round(say[-1][1] + l.get('hold', 0), 3), 'footage': footage(l, say)})
    gauge = {k: v['values'] for k, v in json.loads((HERE / 'film/gauge.json').read_text())['series'].items()}
    data = {'duration': (piece['end'] - piece['start']) / FPS, 'boards': boards, 'gauge': gauge}
    (WORK / 'middle.js').write_text(f'window.MIDDLE = {json.dumps(data)};\n')
    return boards


def footage(line, say):
    """A line of the script gets footage by naming a take and pairing cues with its events:
    "footage": {"take": "letter", "warp": [["4a@0", "form"], ["4c@1", "sent"]], "look": [["4a@0", "form"], ["4c@1", null]]}.
    A pair says when an event is on screen. "look" moves in on what the take marked at an event; null is the whole window. Without footage the board is a stand-in."""
    if 'footage' not in line:
        return None
    want = line['footage']
    take = WORK / 'takes' / want['take']
    log = json.loads((take / 'take.json').read_text())
    def at(cue):  # '5c@0.6+0.2': 60% through the third sentence, plus 0.2 s
        i, share, plus = re.fullmatch(r'\w+([a-h])@([\d.]+)([+-][\d.]+)?', cue).groups()
        a, b = say['abcdefgh'.index(i)]
        return a + (b - a) * float(share) + float(plus or 0)
    warp = [[round(at(cue), 3), log['events'][event] if isinstance(event, str) else event] for cue, event in want['warp']]
    for (a, b), (c, d) in reversed(list(zip(warp, warp[1:]))):
        assert c > a and d >= b, f"{want['take']}: the film and the clip must both move forward"
        if d - b < c - a:  # never slowed down: the picture waits, then plays at its own speed and is there on the cue
            warp.insert(warp.index([c, d]), [round(c - (d - b), 3), b])
    look = [[round(at(cue), 3), log['looks'][event] if event else None] for cue, event in want.get('look', [])]
    return {'path': f"../work/takes/{want['take']}/frames", 'fps': log['fps'], 'frames': log['frames'], 'warp': warp, 'look': look, 'cuts': log['cuts']}


def fastrender(*args):
    run(sys.executable, SKILLS / 'fast-render/scripts/fastrender.py', *args,
        env={**os.environ, 'PLAYWRIGHT_BROWSERS_PATH': str(Path.home() / '.cache/brag-scaled/ms-playwright')})


def middle():
    middle_data()
    fastrender(HERE / 'film/index.html', '--out', WORK / 'middle.mp4', '--fps', FPS, '--workers', os.environ.get('WORKERS', '4'))
    piece = json.loads((WORK / 'film.json').read_text())['pieces']['middle']
    assert frames(WORK / 'middle.mp4') == piece['end'] - piece['start']


def browser(play):
    os.environ['PLAYWRIGHT_BROWSERS_PATH'] = str(Path.home() / '.cache/brag-scaled/ms-playwright')
    b = play.chromium.launch()
    return b, b.new_page(viewport={'width': 1920, 'height': 1080})


def pen_track(film):
    """How fast the pen crosses the screen, and where it is, in every frame of the film. Read from the pages themselves."""
    from playwright.sync_api import sync_playwright
    out = []
    with sync_playwright() as play:
        b, page = browser(play)
        for piece, scene in (('titles', 'titles'), ('middle', 'middle'), ('end', 'endcard')):
            if piece == 'middle':
                page.goto((HERE / 'film/index.html').as_uri())
                page.evaluate('window.ready')
            else:
                page.goto((OM / 'index.html').as_uri())
                page.evaluate("""(html) => {
                    const t = document.createElement('div'); t.innerHTML = html;
                    const body = t.querySelector('template').content; const code = body.querySelector('script').textContent;
                    document.getElementById('film').replaceChildren(body); (0, eval)(code); }""",
                              (OM / f'compositions/{scene}.html').read_text())
            n = film['pieces'][piece]['end'] - film['pieces'][piece]['start']
            out += page.evaluate("""([scene, n, fps]) => { const { line, cam } = window.OneLine[scene];
                return Array.from({ length: n }, (_, i) => { const p = line.pen(i / fps), c = cam.at(i / fps), x = 0.5 + (p.x - c.x) * c.z / 1920;
                  return [Math.abs(x - 0.5) < 0.52 ? p.v * c.z : 0, Math.min(1, Math.max(0, x))]; }); }""", [scene, n, FPS])
        b.close()
    assert len(out) == film['frames']
    return out


def score():
    """One melody and the pen, stepping back under the voice. Writes work/mix.wav at the level the film ships with."""
    import numpy as np, soundfile as sf
    from scipy.signal import resample_poly
    sys.path.insert(0, str(HERE))
    import score as S
    film = json.loads((WORK / 'film.json').read_text())
    n = int(film['duration'] * S.SR)
    say, sr = sf.read(WORK / 'voice.wav', dtype='float64')
    say = resample_poly(say if say.ndim == 1 else say.mean(1), S.SR, sr)
    say = np.pad(say, (0, max(0, n - len(say))))[:n]
    line = S.room(S.melody(film))
    line *= 0.16 / np.abs(line).max()
    pen = S.pen(pen_track(film), FPS, film['duration'])[:n]
    pen *= 0.045
    fade = np.clip((film['duration'] - np.arange(n) / S.SR) / 1.2, 0, 1)[:, None]
    bed = (line[:n] * S.under(say, 7)[:, None] + pen * S.under(say, 9)[:, None]) * fade
    for name, y in (('score', bed), ('premix', bed + say[:, None])):
        sf.write(WORK / f'{name}.wav', y, S.SR, subtype='FLOAT')
    # Speech has tall peaks, so a gentle press comes before the level is set; then two passes to -14 LUFS.
    press = 'acompressor=threshold=-20dB:ratio=2.5:attack=8:release=160:makeup=2'
    first = subprocess.run(['ffmpeg', '-hide_banner', '-i', str(WORK / 'premix.wav'), '-af', f'{press},loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json',
                            '-f', 'null', '-'], capture_output=True, text=True, check=True).stderr
    m = json.loads(first[first.rindex('{'):first.rindex('}') + 1])
    run('ffmpeg', '-v', 'error', '-y', '-i', WORK / 'premix.wav', '-af',
        f"{press},loudnorm=I=-14:TP=-1.5:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
        f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}", '-ar', S.SR, WORK / 'mix.wav')
    for name in ('voice', 'score', 'mix'):
        print(f'{name}: {loudness(WORK / f"{name}.wav")}')


def loudness(path):
    said = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', str(path), '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
                          capture_output=True, text=True, check=True).stderr
    said = said[said.rindex('Summary:'):]
    i, lra, tp = (re.search(rf'{k}:\s+(-?[\d.]+|-inf)', said).group(1) for k in ('I', 'LRA', 'Peak'))
    return f'{i} LUFS integrated, range {lra} LU, true peak {tp} dBTP'


CAP_TOP, CAP_H = 916, 150  # the strip the captions live in; the middle's boards stay above it


def captions():
    """One caption a sentence, in the film's own type, and the same words as a .vtt."""
    from html import escape
    from playwright.sync_api import sync_playwright
    film = json.loads((WORK / 'film.json').read_text())
    out = WORK / 'captions'
    out.mkdir(exist_ok=True)
    for old in out.glob('*.png'):
        old.unlink()
    clock = lambda t: f'{int(t // 60):02d}:{t % 60:06.3f}'
    cues, vtt = [], ['WEBVTT', '']
    for i, x in enumerate(film['sentences']):
        after = film['sentences'][i + 1]['t0'] if i + 1 < len(film['sentences']) else film['duration']
        a, b = x['t0'] - 0.08, min(x['t1'] + 0.45, after - 0.12)
        vtt += [f'{clock(a)} --> {clock(b)}', x['printed'], '']
        if x['burn']:
            cues.append({'id': x['id'], 'from': frame(a), 'to': frame(b)})
    (WORK / 'captions.vtt').write_text('\n'.join(vtt))
    with sync_playwright() as play:
        b, page = browser(play)
        page.goto((HERE / 'film/captions.html').as_uri())
        words = {x['id']: x['printed'] for x in film['sentences']}
        for c in cues:
            page.evaluate('async (html) => { document.querySelector("#cue span").innerHTML = html; await document.fonts.ready; }', escape(words[c['id']]))
            box = page.evaluate('(() => { const r = document.getElementById("cue").getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, r.height]; })()')
            assert box[0] >= 120 and box[1] >= CAP_TOP and box[3] <= CAP_TOP + CAP_H, (c, box)
            page.screenshot(path=str(out / f"{c['id']}.png"), omit_background=True, clip={'x': 0, 'y': CAP_TOP, 'width': 1920, 'height': CAP_H})
        b.close()
    (out / 'cues.json').write_text(json.dumps(cues))
    print(f'{len(cues)} burned captions, {len(film["sentences"])} in the .vtt')


def film():
    """Joins the pieces by frame number, lays the captions on, and adds the sound."""
    from PIL import Image
    f = json.loads((WORK / 'film.json').read_text())
    standins = [b['shot'] for b in middle_data() if not b['footage'] and not b['card']]
    out = WORK / ('rivermouth-animatic-stand-in.mp4' if standins else 'rivermouth-film.mp4')
    cut = f['pieces']['titles']['end']
    graph = (f'[0:v]split[a][b];[a]trim=end_frame={cut},setpts=PTS-STARTPTS[t];[b]trim=start_frame={cut},setpts=PTS-STARTPTS[e];'
             f'[t][1:v][e]concat=n=3:v=1:a=0,fps={FPS}[v];[v][2:v]overlay=0:{CAP_TOP}:eof_action=pass,format=yuv420p[o]')
    cmd = ['ffmpeg', '-v', 'error', '-y', '-i', WORK / 'titles.mp4', '-i', WORK / 'middle.mp4',
           '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', f'1920x{CAP_H}', '-r', FPS, '-i', '-', '-i', WORK / 'mix.wav',
           '-filter_complex', graph, '-map', '[o]', '-map', '3:a', '-c:v', 'libx264', '-crf', '17', '-preset', 'medium', '-g', '60',
           '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
           '-c:a', 'aac', '-b:a', '256k', '-t', f['duration'], '-movflags', '+faststart', out]
    print('$', ' '.join(str(c) for c in cmd), flush=True)
    blank = bytes(1920 * CAP_H * 4)
    strips = [(c['from'], c['to'], Image.open(WORK / f"captions/{c['id']}.png").convert('RGBA').tobytes())
              for c in json.loads((WORK / 'captions/cues.json').read_text())]
    p = subprocess.Popen([str(c) for c in cmd], stdin=subprocess.PIPE)
    for n in range(f['frames']):
        p.stdin.write(next((s for a, b, s in strips if a <= n < b), blank))
    p.stdin.close()
    assert p.wait() == 0
    assert frames(out) == f['frames'], (frames(out), f['frames'])
    (out.with_suffix('.vtt')).write_text((WORK / 'captions.vtt').read_text())
    print(f"{out}\n{f['duration']:.2f} s, {frames(out)} frames, {out.stat().st_size / 1e6:.1f} MB, {loudness(out)}")
    if standins:
        print(f'{len(standins)} stand-in boards: ' + ', '.join(standins))


def extras():
    """What a submission form asks for beside the film. The other stills come from the recorder."""
    f, src = json.loads((WORK / 'film.json').read_text()), WORK / 'rivermouth-film.mp4'
    small, log = WORK / 'rivermouth-film-small.mp4', WORK / 'twopass'
    rate = int(9.4e6 * 8 / f['duration'] - 136e3)  # what a file of 9.4 MB leaves beside the sound
    for n in (1, 2):
        run('ffmpeg', '-v', 'error', '-y', '-i', src, '-c:v', 'libx264', '-preset', 'slow', '-b:v', rate, '-pass', n, '-passlogfile', log,
            *(('-an', '-f', 'null', os.devnull) if n == 1 else ('-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', small)))
    assert small.stat().st_size < 10e6, small.stat().st_size
    # The copy to upload: AV1 keeps the thin rules and the small print that H.264 smears at this size. The small H.264 file is for a site that refuses AV1.
    upload = WORK / 'rivermouth-film-upload.mp4'
    run('ffmpeg', '-v', 'error', '-y', '-i', src, '-c:v', 'libsvtav1', '-preset', '6', '-crf', '49', '-g', '150', '-pix_fmt', 'yuv420p10le',
        '-af', 'alimiter=limit=0.72:level=false:attack=2:release=60', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', upload)
    assert upload.stat().st_size < 9.8e6, upload.stat().st_size
    named = next(s['t1'] for s in f['sentences'] if s['id'] == '3a') - 0.15  # the name is written, and the camera has not left it
    (WORK / 'stills').mkdir(exist_ok=True)
    thumb, title = WORK / 'thumbnail.png', WORK / 'stills/title.jpg'
    for out, fit in ((thumb, 'scale=1280:720:flags=lanczos'),
                     (title, 'scale=1800:-2:flags=lanczos,pad=1800:1200:0:(oh-ih)/2:white')):
        run('ffmpeg', '-v', 'error', '-y', '-ss', f'{named:.3f}', '-i', WORK / 'titles.mp4', '-vf', fit, '-q:v', '2', '-frames:v', '1', out)
    from PIL import Image, ImageDraw, ImageFont
    picture, font = Image.open(thumb).convert('RGB'), ImageFont.truetype(str(OM / 'assets/fonts/Archivo-VF.ttf'), 54)
    font.set_variation_by_axes([600, 100])  # weight, width
    ImageDraw.Draw(picture).text((100, 540), 'We gave a river an email address.', font=font, fill='#10262B')
    picture.save(thumb)
    for out in (thumb, title):
        print(f'{out} {out.stat().st_size / 1e6:.2f} MB')
    for out in (small, upload):
        print(f'{out} {out.stat().st_size / 1e6:.2f} MB, {loudness(out)}')


def frames(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-count_packets', '-show_entries',
                          'stream=nb_read_packets', '-of', 'csv=p=0', str(path)], check=True, capture_output=True, text=True)
    return int(out.stdout.strip().strip(','))


def heard():
    """Two transcribers listen to each sentence on its own. Kept by the sound's hash, so only new sentences are heard."""
    import hashlib
    import numpy as np, soundfile as sf
    from faster_whisper import WhisperModel
    from scipy.signal import resample_poly
    film = json.loads((WORK / 'film.json').read_text())
    snd, sr = sf.read(WORK / 'voice.wav', dtype='float32')
    snd = snd if snd.ndim == 1 else snd.mean(1)
    store = WORK / 'heard.json'
    known = json.loads(store.read_text()) if store.exists() else {}
    models = {}
    plain = lambda s: re.sub(r'[^a-z0-9 ]', '', s.lower().replace('-', ' ')).split()
    for x in film['sentences']:
        clip = snd[int(x['t0'] * sr):int((x['t1'] + 0.1) * sr)]
        key = hashlib.sha256(x['spoken'].encode() + str(len(clip)).encode()).hexdigest()[:16]
        got = known.setdefault(key, {})
        for name in ('small.en', 'base.en'):
            if name not in got:
                models[name] = models.get(name) or WhisperModel(name, device='cpu', compute_type='int8', cpu_threads=2)
                c = resample_poly(np.pad(clip, sr // 4), 16000, sr).astype('float32')
                got[name] = ' '.join(s.text.strip() for s in models[name].transcribe(c, language='en')[0])
                store.write_text(json.dumps(known, indent=1))
        same = [plain(got[m]) == plain(x['printed']) for m in ('small.en', 'base.en')]
        print(f"{x['id']:>4} {'both' if all(same) else 'one ' if any(same) else 'NONE'}  {x['printed']}")
        if not all(same):
            print(f"            small.en: {got['small.en']}\n            base.en:  {got['base.en']}")


def main():
    stages = {'voice': voice, 'heard': heard, 'time': time_titles, 'titles': titles, 'middle-data': middle_data, 'middle': middle,
              'score': score, 'captions': captions, 'film': film, 'extras': extras}
    for name in sys.argv[1:] or ['all']:
        for stage in (('voice', 'titles', 'middle', 'score', 'captions', 'film', 'extras') if name == 'all' else [name]):
            stages[stage]()


if __name__ == '__main__':
    main()
