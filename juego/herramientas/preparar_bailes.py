"""Build public/bailes/ from the CC0 / CMU sources in fuentes/ (stdlib only).

Usage (from juego/): python3 -I herramientas/preparar_bailes.py ../../fuentes

- ual.glb: the Quaternius UAL1 skeleton with only the clips in UAL_CLIPS, and in them only
  the rotation tracks plus the pelvis translation (the other translation and scale tracks
  restore the adult bone lengths). Meshes, skins, materials and textures are dropped.
- *.bvh: the CMU mocap pieces in BVH_CUTS, cut and resampled by recortar_bvh.py.
"""
import json
import os
import struct
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from recortar_bvh import trim  # noqa: E402

UAL_SRC = 'quaternius-ual/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb'
UAL_CLIPS = ('Dance_Loop',)  # the idle bounce
# (source under fuentes/cmubvh, first frame, last frame (120 fps source frames), output name).
# Each piece loops: its first and last poses were chosen to be alike.
BVH_CUTS: list[tuple[str, int, int, str]] = [
    ('15/15_04.bvh', 14224, 14528, 'meneo.bvh'),  # subject 15 dances "the Twist"
    ('60/60_03.bvh', 1184, 1424, 'vuelta.bvh'),  # salsa basic step (the turn is added in code)
    ('61/61_09.bvh', 312, 504, 'lado.bvh'),  # salsa side steps with open arms
]
OUT_DIR = os.path.join(os.path.dirname(__file__), '..', 'public', 'bailes')
BVH_FPS = 30

COMP_SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
TYPE_N = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def read_glb(path: str) -> tuple[dict, bytes]:
    with open(path, 'rb') as f:
        data = f.read()
    if data[:4] != b'glTF':
        raise SystemExit(f'{path}: not a GLB')
    json_len = struct.unpack('<I', data[12:16])[0]
    g = json.loads(data[20:20 + json_len])
    bin_start = 20 + json_len
    bin_len = struct.unpack('<I', data[bin_start:bin_start + 4])[0]
    return g, data[bin_start + 8:bin_start + 8 + bin_len]


def write_glb(path: str, g: dict, bin_data: bytes) -> None:
    js = json.dumps(g, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    bin_data += b'\0' * (-len(bin_data) % 4)
    total = 12 + 8 + len(js) + 8 + len(bin_data)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(js), b'JSON') + js)
        f.write(struct.pack('<I4s', len(bin_data), b'BIN\0') + bin_data)


def keep_channel(g: dict, ch: dict) -> bool:
    path = ch['target']['path']
    if path == 'rotation':
        return True
    return path == 'translation' and g['nodes'][ch['target']['node']].get('name') == 'pelvis'


def subset_ual(src: str, dst: str) -> None:
    g, bin_in = read_glb(src)
    names = [a['name'] for a in g['animations']]
    missing = [c for c in UAL_CLIPS if c not in names]
    if missing:
        raise SystemExit(f'UAL clips not found: {missing}')

    out_bin = bytearray()
    views: list[dict] = []
    accs: list[dict] = []
    remap: dict[int, int] = {}

    def copy_acc(i: int) -> int:
        if i in remap:
            return remap[i]
        a = dict(g['accessors'][i])
        v = g['bufferViews'][a['bufferView']]
        if v.get('byteStride'):
            raise SystemExit('strided buffer views are not supported')
        size = COMP_SIZE[a['componentType']] * TYPE_N[a['type']] * a['count']
        start = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        while len(out_bin) % 4:
            out_bin.append(0)
        views.append({'buffer': 0, 'byteOffset': len(out_bin), 'byteLength': size})
        out_bin.extend(bin_in[start:start + size])
        a['bufferView'] = len(views) - 1
        a.pop('byteOffset', None)
        accs.append(a)
        remap[i] = len(accs) - 1
        return remap[i]

    anims = []
    for anim in g['animations']:
        if anim['name'] not in UAL_CLIPS:
            continue
        samplers, channels = [], []
        for ch in anim['channels']:
            if not keep_channel(g, ch):
                continue
            s = anim['samplers'][ch['sampler']]
            samplers.append({'input': copy_acc(s['input']), 'output': copy_acc(s['output']),
                             'interpolation': s.get('interpolation', 'LINEAR')})
            channels.append({'sampler': len(samplers) - 1, 'target': ch['target']})
        anims.append({'name': anim['name'], 'samplers': samplers, 'channels': channels})

    # Keep the node tree (the skeleton) but no meshes or skins.
    nodes = []
    for n in g['nodes']:
        n = {k: v for k, v in n.items() if k not in ('mesh', 'skin')}
        nodes.append(n)
    out = {
        'asset': {'version': '2.0', 'generator': 'preparar_bailes.py (from Quaternius UAL1, CC0)'},
        'scene': g.get('scene', 0),
        'scenes': g['scenes'],
        'nodes': nodes,
        'animations': anims,
        'accessors': accs,
        'bufferViews': views,
        'buffers': [{'byteLength': len(out_bin)}],
    }
    write_glb(dst, out, bytes(out_bin))
    print(f'{dst}: {len(anims)} clips, {os.path.getsize(dst) // 1024} KB')


def main(fuentes: str) -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    subset_ual(os.path.join(fuentes, UAL_SRC), os.path.join(OUT_DIR, 'ual.glb'))
    for src, a, b, name in BVH_CUTS:
        dst = os.path.join(OUT_DIR, name)
        n = trim(os.path.join(fuentes, 'cmubvh', src), a, b, dst, BVH_FPS)
        print(f'{dst}: {n} frames, {os.path.getsize(dst) // 1024} KB')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
