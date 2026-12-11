"""Build public/sonidos from the CC0 sources in fuentes/ (stdlib only).

Usage (from juego/): python3 -I herramientas/preparar_sonidos.py ../../fuentes
Output: 24 kHz mono 16-bit WAVs + manifest.json (paths relative to the manifest).
"""
import array
import json
import math
import os
import struct
import sys
import wave

RATE = 24000
PERC_MAX = 1.5   # seconds, percussion
NOTE_MAX = 3.0   # seconds, pitched notes
FADE = 0.030     # seconds
GATE_DB = -50.0
PEAK_DB = -1.0

VC = 'vcsl/Idiophones/Struck Idiophones/'
VM = 'vcsl/Membranophones/Struck Membranophones/'
BASS = 'sfz-karoryfer-big-little-bass/Samples/big_little_pluck_%s_f_rr1.wav'
FLUTE = 'vsco2ce-flute/Woodwinds/Flute/susNV/LDFlute_susNV_%s.wav'
MAR = VC + 'Marimba/Marimba_hit_Outrigger_%s_med_01.wav'
GLK = VC + 'Glockenspiel/glock_medium_%s_01.wav'

# Exact origin of every file. ARTS: inst -> art -> [(source, max seconds or None)]
ARTS = {
    # VCSL Conga folder: HitN = open tone, Tumba = low drum, Quinto FM = bright slap, Tumba FM = muted/heel
    'conga': {
        'o': [(VM + 'Conga/Conga_HitN_v2_rr1_Sum.wav', None), (VM + 'Conga/Conga_HitN_v2_rr2_Sum.wav', None),
              (VM + 'Conga/Conga_HitN_v3_rr1_Sum.wav', None)],
        'l': [(VM + 'Conga/Tumba_HitN_v3_rr1_Sum.wav', None), (VM + 'Conga/Tumba_HitN_v3_rr2_Sum.wav', None),
              (VM + 'Conga/Tumba_HitN_v2_rr1_Sum.wav', None)],
        's': [(VM + 'Conga/Quinto_HitFM1_v2_rr1_Sum.wav', None), (VM + 'Conga/Quinto_HitFM1_v2_rr2_Sum.wav', None),
              (VM + 'Conga/Quinto_HitFM1_v1_rr1_Sum.wav', None)],
        'h': [(VM + 'Conga/Tumba_HitFM_v3_rr1_Sum.wav', 0.5), (VM + 'Conga/Tumba_HitFM_v3_rr2_Sum.wav', 0.5),
              (VM + 'Conga/Tumba_HitFM_v2_rr1_Sum.wav', 0.5)],
    },
    'tambora': {'x': [(VM + 'Bass Drum 1/BDrumNew_hit_v5_rr1_Sum.wav', None), (VM + 'Bass Drum 1/BDrumNew_hit_v5_rr2_Sum.wav', None),
                      (VM + 'Bass Drum 1/BDrumNew_hit_v3_rr1_Sum.wav', None)]},
    # Tight low thump: soft bass-drum hit cut short
    'zapateo': {'x': [(VM + 'Bass Drum 2/bassdrum_hit_mp1.wav', 0.3), (VM + 'Bass Drum 2/bassdrum_hit_mp2.wav', 0.3),
                      (VM + 'Bass Drum 2/bassdrum_hit_mf1.wav', 0.3)]},
    'claves': {'x': [(VC + 'Claves/Claves1_Hit_v2_rr1_Mid.wav', None), (VC + 'Claves/Claves1_Hit_v3_rr1_Mid.wav', None),
                     (VC + 'Claves/Claves2_Hit_v2_rr1_Mid.wav', None)]},
    'guiro': {'x': [(VC + 'Guiro/Guiro_Hit_rr1_Mid.wav', None), (VC + 'Guiro/Guiro_Hit_rr2_Mid.wav', None)]},
    'palmas': {'x': [(VC + 'Claps/SoloClap_vl2.wav', None), (VC + 'Claps/SoloClap_vl3.wav', None),
                     (VC + 'Claps/SoloClap_vl4.wav', None)]},
    # Small shaker for soft x, large shaker hit for accent X
    'shaker': {
        'x': [(VC + 'Shaker, Small/Mid_ShakerHighFaster_Up_rr1.wav', 0.4), (VC + 'Shaker, Small/Mid_ShakerHighFaster_Down_rr1.wav', 0.4),
              (VC + 'Shaker, Small/Mid_ShakerHighFaster_Up_rr2.wav', 0.4)],
        'X': [(VC + 'Shaker, Large/LShaker_Hit_rr1_Mid.wav', 0.6), (VC + 'Shaker, Large/LShaker_Hit_rr2_Mid.wav', 0.6),
              (VC + 'Shaker, Large/LShaker_Shake1D_rr2_Mid.wav', 0.6)],
    },
}

SEMI = {'c': 0, 'd': 2, 'e': 4, 'f': 5, 'g': 7, 'a': 9, 'b': 11}

def midi_of(name):
    """'ab2' / 'G#6' / 'C4' -> midi number (C4 = 60)."""
    n = name.lower()
    v = SEMI[n[0]]
    rest = n[1:]
    while rest and rest[0] in '#b':
        v += 1 if rest[0] == '#' else -1
        rest = rest[1:]
    return 12 * (int(rest) + 1) + v

BASS_NOTES = ['e2', 'g2', 'bb2', 'db3', 'e3', 'g3', 'bb3', 'db4', 'e4']  # midi 40..64 every 3
FLUTE_NOTES = ['E4', 'A4', 'C5', 'E5', 'A5', 'C6']  # recorded notes 64..84
MARIMBA_NOTES = ['C4', 'G4', 'B4', 'F5', 'C6']
GLOCK_NOTES = ['G4', 'C5', 'G5', 'C6', 'G6', 'C7']

NOTES = {
    'bajo': [(BASS % n, n) for n in BASS_NOTES],
    'flauta': [(FLUTE % (n + '_v1_1'), n) for n in FLUTE_NOTES],
    'marimba': [(MAR % n, n) for n in MARIMBA_NOTES],
    'glock': [(GLK % n, n) for n in GLOCK_NOTES],
}


def read_wav(path):
    """Return (mono float list, rate). Minimal RIFF reader: PCM 8/16/24/32, float32/64, EXTENSIBLE."""
    with open(path, 'rb') as f:
        data = f.read()
    if data[:4] != b'RIFF' or data[8:12] != b'WAVE':
        raise ValueError('not RIFF/WAVE')
    pos, fmt, pcm = 12, None, None
    while pos + 8 <= len(data):
        cid, size = data[pos:pos + 4], struct.unpack('<I', data[pos + 4:pos + 8])[0]
        body = data[pos + 8:pos + 8 + size]
        if cid == b'fmt ':
            tag, ch, rate, _, _, bits = struct.unpack('<HHIIHH', body[:16])
            if tag == 0xFFFE and len(body) >= 26:
                tag = struct.unpack('<H', body[24:26])[0]
            fmt = (tag, ch, rate, bits)
        elif cid == b'data':
            pcm = body
            break
        pos += 8 + size + (size & 1)
    if fmt is None or pcm is None:
        raise ValueError('missing fmt/data')
    tag, ch, rate, bits = fmt
    if tag == 1 and bits == 16:
        a = array.array('h'); a.frombytes(pcm[:len(pcm) // 2 * 2])
        if sys.byteorder == 'big': a.byteswap()
        vals = [x / 32768.0 for x in a]
    elif tag == 1 and bits == 24:
        n = len(pcm) // 3
        vals = [int.from_bytes(pcm[i * 3:i * 3 + 3], 'little', signed=True) / 8388608.0 for i in range(n)]
    elif tag == 1 and bits == 32:
        vals = [x / 2147483648.0 for x in struct.unpack('<%di' % (len(pcm) // 4), pcm[:len(pcm) // 4 * 4])]
    elif tag == 1 and bits == 8:
        vals = [(x - 128) / 128.0 for x in pcm]
    elif tag == 3 and bits == 32:
        vals = list(struct.unpack('<%df' % (len(pcm) // 4), pcm[:len(pcm) // 4 * 4]))
    elif tag == 3 and bits == 64:
        vals = list(struct.unpack('<%dd' % (len(pcm) // 8), pcm[:len(pcm) // 8 * 8]))
    else:
        raise ValueError('unsupported format %r' % (fmt,))
    if ch > 1:
        frames = len(vals) // ch
        vals = [sum(vals[i * ch:(i + 1) * ch]) / ch for i in range(frames)]
    return vals, rate


def resample(x, src, dst):
    if src == dst or not x:
        return x
    step = src / dst
    n = int((len(x) - 1) / step) + 1
    out = []
    last = len(x) - 1
    for i in range(n):
        p = i * step
        j = int(p)
        fr = p - j
        b = x[j + 1] if j < last else x[j]
        out.append(x[j] + (b - x[j]) * fr)
    return out


def process(path, max_sec):
    x, rate = read_wav(path)
    if rate > RATE:  # crude anti-alias: box average before decimating
        k = max(1, int(rate // RATE))
        if k > 1:
            x = [sum(x[i:i + k]) / k for i in range(0, len(x) - k + 1, k)]
            rate = rate / k
    x = resample(x, rate, RATE)
    gate = 10 ** (GATE_DB / 20)
    start = next((i for i, v in enumerate(x) if abs(v) >= gate), None)
    if start is None:
        raise ValueError('silent file')
    x = x[max(0, start - int(0.002 * RATE)):]
    x = x[:int(max_sec * RATE)]
    nf = min(int(FADE * RATE), len(x))
    for i in range(nf):
        x[len(x) - 1 - i] *= i / nf
    peak = max(abs(v) for v in x) or 1.0
    g = 10 ** (PEAK_DB / 20) / peak
    return [max(-32768, min(32767, int(round(v * g * 32767)))) for v in x]


def write_wav(path, samples):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    a = array.array('h', samples)
    if sys.byteorder == 'big': a.byteswap()
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes(a.tobytes())


def main():
    if len(sys.argv) != 2:
        sys.exit('usage: preparar_sonidos.py <fuentes dir>')
    src = os.path.abspath(sys.argv[1])
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'sonidos')
    out = os.path.abspath(out)
    manifest, counts, skipped = {}, {}, []

    def emit(inst, rel, source, max_sec):
        try:
            write_wav(os.path.join(out, rel), process(os.path.join(src, source), max_sec))
        except Exception as e:  # skip unreadable source, keep going
            print('WARN skip %s: %s' % (source, e))
            skipped.append(source)
            return False
        counts[inst] = counts.get(inst, 0) + 1
        return True

    for inst, arts in ARTS.items():
        for art, files in arts.items():
            lst = []
            for i, (source, cap) in enumerate(files):
                # 'X' -> 'acc': x/X would collide on case-insensitive filesystems
                rel = '%s/%s%d.wav' % (inst, 'acc' if art == 'X' else art, i + 1)
                if emit(inst, rel, source, cap or PERC_MAX):
                    lst.append(rel)
            if lst:
                manifest.setdefault(inst, {}).setdefault('arts', {})[art] = lst
    for inst, items in NOTES.items():
        for source, name in items:
            m = midi_of(name)
            rel = '%s/%d.wav' % (inst, m)
            if emit(inst, rel, source, NOTE_MAX):
                manifest.setdefault(inst, {}).setdefault('notes', {})[str(m)] = rel
    if skipped:  # never write a manifest that silently lost variants/notes
        sys.exit('ERROR: %d source(s) skipped, manifest not written' % len(skipped))
    with open(os.path.join(out, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=1)
    total = 0
    for d, _, fs in os.walk(out):
        total += sum(os.path.getsize(os.path.join(d, n)) for n in fs)
    for k in sorted(counts):
        print('%-8s %d files' % (k, counts[k]))
    print('total %.2f MB' % (total / 1e6))


if __name__ == '__main__':
    main()
