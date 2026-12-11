"""Cut frames [a, b] out of a BVH file and write a new, smaller BVH (stdlib only).

Usage (from juego/):
  python3 -I herramientas/recortar_bvh.py SRC.bvh A B OUT.bvh [--fps 30]

A and B are frame numbers of the source (0-based, both included; B = -1 means the last frame).
The motion is resampled to --fps by keeping every n-th frame (n = source fps / fps, rounded),
and the numbers are rounded so the pieces stay small. The hierarchy is copied unchanged.
"""
import sys

DECIMALS = 3


def read_bvh(path: str) -> tuple[list[str], float, list[list[str]]]:
    """Returns (hierarchy lines, frame time, frames as lists of number strings)."""
    with open(path) as f:
        lines = f.read().splitlines()
    try:
        motion = next(i for i, line in enumerate(lines) if line.strip() == 'MOTION')
    except StopIteration:
        raise SystemExit(f'{path}: no MOTION section')
    header = lines[:motion]
    count_line = lines[motion + 1].split()
    time_line = lines[motion + 2].split()
    if count_line[0] != 'Frames:' or time_line[:2] != ['Frame', 'Time:']:
        raise SystemExit(f'{path}: unexpected MOTION header')
    frame_time = float(time_line[2])
    frames = [line.split() for line in lines[motion + 3:] if line.strip()]
    if len(frames) != int(count_line[1]):
        raise SystemExit(f'{path}: expected {count_line[1]} frames, found {len(frames)}')
    return header, frame_time, frames


def cut(frames: list[list[str]], frame_time: float, a: int, b: int, fps: float) -> tuple[list[list[str]], float]:
    """Frames a..b (inclusive) every `step` frames; returns (frames, new frame time)."""
    if b < 0:
        b = len(frames) - 1
    if not 0 <= a < b < len(frames):
        raise SystemExit(f'bad range [{a}, {b}] for {len(frames)} frames')
    step = max(1, round(1 / (frame_time * fps)))
    picked = frames[a:b + 1:step]
    return picked, frame_time * step


def fmt(value: str) -> str:
    s = f'{float(value):.{DECIMALS}f}'.rstrip('0').rstrip('.')
    return '0' if s in ('-0', '') else s


def write_bvh(path: str, header: list[str], frame_time: float, frames: list[list[str]]) -> None:
    out = header + ['MOTION', f'Frames: {len(frames)}', f'Frame Time: {frame_time:.6f}']
    out += [' '.join(fmt(v) for v in fr) for fr in frames]
    with open(path, 'w') as f:
        f.write('\n'.join(out) + '\n')


def trim(src: str, a: int, b: int, dst: str, fps: float = 30) -> int:
    header, frame_time, frames = read_bvh(src)
    picked, new_time = cut(frames, frame_time, a, b, fps)
    write_bvh(dst, header, new_time, picked)
    return len(picked)


def main(argv: list[str]) -> None:
    fps = 30.0
    if '--fps' in argv:
        i = argv.index('--fps')
        fps = float(argv[i + 1])
        argv = argv[:i] + argv[i + 2:]
    if len(argv) != 4:
        raise SystemExit(__doc__)
    src, a, b, dst = argv
    n = trim(src, int(a), int(b), dst, fps)
    print(f'{dst}: {n} frames at {fps:g} fps')


if __name__ == '__main__':
    main(sys.argv[1:])
