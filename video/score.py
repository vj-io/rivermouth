"""The film's sound, all of it made here: one plucked melody, one note at a time, and the pen on the paper."""
import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

SR = 48000
BEAT = 60 / 66
NOTE = {n: 440 * 2 ** ((m - 69) / 12) for n, m in dict(
    A2=45, D3=50, E3=52, Fs3=54, A3=57, B3=59, C4=60, D4=62, E4=64, F4=65, Fs4=66, G4=67, A4=69, B4=71, C5=72, D5=74).items()}

# Phrases as (note, beats). Minor while the water is in trouble; major from the moment the river has a name.
BEFORE = ['D4 1, F4 .5, G4 .5, A4 2, G4 1, F4 1, D4 3', 'A3 1, D4 1, E4 .5, F4 1.5, E4 1, C4 1, D4 3', 'F4 1, G4 1, A4 1.5, C5 .5, A4 2, G4 1, E4 3']
AFTER = ['D4 1, Fs4 1, A4 2, B4 .5, A4 .5, Fs4 1, E4 3', 'A3 1, D4 .5, E4 .5, Fs4 2, E4 1, D4 1, B3 3', 'Fs4 1, A4 .5, B4 .5, D5 2, B4 1, A4 1, Fs4 3', 'E4 1, Fs4 1, D4 1.5, B3 .5, A3 2, D4 4']
LAST = 'D4 1, Fs4 1, A4 1, D5 2, B4 .5, A4 .5, Fs4 1, E4 1, D4 4'


def pluck(freq, length):
    """A soft string: a few stretched partials, the high ones dying first."""
    t = np.arange(int(length * SR)) / SR
    out = np.zeros_like(t)
    for n in range(1, 9):
        f = freq * n * np.sqrt(1 + 0.00035 * n * n)
        if f < 9000:
            out += np.sin(2 * np.pi * f * t) * np.exp(-t * (0.9 + 0.75 * n) * (freq / 294) ** 0.5) / n ** 1.7 * abs(np.sin(n * np.pi * 0.22))
    return out * np.minimum(1, t / 0.006) * np.minimum(1, (t[-1] - t + 1e-9) / 0.08)


def melody(film):
    """One phrase starts just before each line of the script and stops before the next line's phrase."""
    lines = {}
    for s in film['sentences']:
        lines.setdefault(s['line'], [s['piece'], s['t0'], s['t1']])[2] = s['t1']
    order = list(lines.values())
    out = np.zeros(int((film['duration'] + 4) * SR))
    name = next(i for i, l in enumerate(lines) if l == '3')
    for i, (piece, t0, _) in enumerate(order):
        phrase = LAST if piece == 'end' else BEFORE[i % 3] if i < name else AFTER[(i - name) % 4]
        t = max(0.1, t0 - 0.95)
        stop = order[i + 1][1] - 0.95 if i + 1 < len(order) else film['duration'] + 4
        first = True
        while True:
            for word in phrase.split(', '):
                note, beats = word.split()
                length = float(beats) * BEAT
                if t + 0.6 > stop:
                    break
                ring = min(stop - t, length + (3 if piece == 'end' and beats == '4' else 0.25))
                a, y = int(t * SR), pluck(NOTE[note], ring) * (0.9 if first else 0.72)
                out[a:a + len(y)] += y[:len(out) - a]
                t, first = t + length, False
            t += 2 * BEAT
            if piece == 'end' or t + 2 * BEAT > stop:
                break
            phrase = AFTER[(i + 1) % 4] if i >= name else BEFORE[(i + 1) % 3]
    return out[:int(film['duration'] * SR)]


def pen(samples, fps, length, seed=7):
    """samples: (speed in screen pixels a second, place across the screen from 0 to 1), one a frame."""
    rng = np.random.default_rng(seed)
    n = int(length * SR)
    grid = np.arange(n) / SR * fps
    at = np.arange(len(samples))
    speed = np.interp(grid, at, [s[0] for s in samples])
    pan = np.interp(grid, at, [s[1] for s in samples])
    k = int(0.05 * SR)
    speed = np.convolve(speed, np.ones(k) / k, 'same')
    noise = rng.standard_normal(n)
    low = sosfilt(butter(2, [500, 1700], 'band', fs=SR, output='sos'), noise)
    high = sosfilt(butter(2, [1700, 5200], 'band', fs=SR, output='sos'), noise)
    grain = np.interp(np.arange(n) / SR * 38, np.arange(int(length * 38) + 2), 0.6 + 0.4 * rng.random(int(length * 38) + 2))
    low, high = low / low.std(), high / high.std()
    fast = np.clip(speed / 3200, 0, 1)
    y = (low * (0.8 - 0.4 * fast) + high * (0.2 + 0.3 * fast)) * np.clip(speed / 1800, 0, 1) ** 0.5 * grain
    return np.stack([y * np.cos(pan * np.pi / 2), y * np.sin(pan * np.pi / 2)], 1)


def room(y, seed=3):
    """A small wooden room, so the string is not dry."""
    rng = np.random.default_rng(seed)
    t = np.arange(int(1.1 * SR)) / SR
    out = []
    for _ in range(2):
        ir = sosfilt(butter(1, 3800, fs=SR, output='sos'), rng.standard_normal(len(t))) * np.exp(-t * 6.5)
        out.append(y + 0.16 * fftconvolve(y, ir / np.sqrt((ir ** 2).sum()))[:len(y)])
    return np.stack(out, 1)


def under(voice, depth_db, attack=0.12, release=0.55):
    """Gain that steps back while the voice speaks."""
    k = int(0.02 * SR)
    level = np.sqrt(np.convolve(voice ** 2, np.ones(k) / k, 'same'))[::k]
    talking = (level > 10 ** (-42 / 20)).astype(float)
    g, state = np.empty_like(talking), 0.0
    for i, v in enumerate(talking):
        state += (v - state) * (1 - np.exp(-0.02 / (attack if v > state else release)))
        g[i] = state
    return 10 ** (-depth_db * np.interp(np.arange(len(voice)) / k, np.arange(len(g)), g) / 20)
