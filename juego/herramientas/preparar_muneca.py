"""Build public/modelos/muneca.glb from the CC0 Quaternius UBC body in fuentes/ (stdlib only).

Usage (from juego/): python3 -I herramientas/preparar_muneca.py ../../fuentes
Keeps the skeleton and bone names untouched (they match the UAL animations).
Drops the large body/hair textures and the unused UV/colour sets; embeds only the
small brown eye texture. Proportions, colours, hair and dress are done in code (src/scene/doll.ts).
"""
import json
import os
import struct
import sys

SRC = ('quaternius-ubc/Universal Base Characters[Standard]/Base Characters/Godot - UE/'
       'Superhero_Female_FullBody.gltf')
EYE_PNG = 'T_Eye_Brown.png'
KEEP_ATTRS = ('POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0')
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'modelos', 'muneca.glb')

COMP_SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
TYPE_N = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def pad4(b: bytes, fill: bytes = b'\0') -> bytes:
    return b + fill * (-len(b) % 4)


def main(fuentes: str) -> None:
    src_path = os.path.join(fuentes, SRC)
    src_dir = os.path.dirname(src_path)
    with open(src_path) as f:
        g = json.load(f)
    with open(os.path.join(src_dir, g['buffers'][0]['uri']), 'rb') as f:
        bin_in = f.read()

    out_bin = bytearray()
    out_views = []
    out_accs = []
    remap = {}

    def add_view(data: bytes, target=None) -> int:
        nonlocal out_bin
        while len(out_bin) % 4:  # 4-byte alignment for every view
            out_bin += b'\0'
        view = {'buffer': 0, 'byteOffset': len(out_bin), 'byteLength': len(data)}
        if target:
            view['target'] = target
        out_bin += data
        out_views.append(view)
        return len(out_views) - 1

    def copy_acc(i: int) -> int:
        if i in remap:
            return remap[i]
        a = dict(g['accessors'][i])
        v = g['bufferViews'][a['bufferView']]
        if v.get('byteStride'):
            raise SystemExit('strided buffer views are not supported')
        size = COMP_SIZE[a['componentType']] * TYPE_N[a['type']] * a['count']
        start = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        a['bufferView'] = add_view(bin_in[start:start + size], v.get('target'))
        a.pop('byteOffset', None)
        out_accs.append(a)
        remap[i] = len(out_accs) - 1
        return remap[i]

    for mesh in g['meshes']:
        for prim in mesh['primitives']:
            prim['attributes'] = {k: copy_acc(v) for k, v in prim['attributes'].items() if k in KEEP_ATTRS}
            prim['indices'] = copy_acc(prim['indices'])
            prim.pop('targets', None)
    for skin in g['skins']:
        skin['inverseBindMatrices'] = copy_acc(skin['inverseBindMatrices'])

    with open(os.path.join(src_dir, EYE_PNG), 'rb') as f:
        eye_view = add_view(f.read())

    # Flat materials; only the eyes keep a (small) colour texture.
    for m in g['materials']:
        m.pop('normalTexture', None)
        pbr = m.setdefault('pbrMetallicRoughness', {})
        pbr.pop('metallicRoughnessTexture', None)
        if m['name'] == 'MI_Eyes':
            pbr['baseColorTexture'] = {'index': 0}
        else:
            pbr.pop('baseColorTexture', None)
            pbr['roughnessFactor'] = 0.8
    g['images'] = [{'mimeType': 'image/png', 'name': 'T_Eye_Brown', 'bufferView': eye_view}]
    g['textures'] = [{'sampler': 0, 'source': 0}]
    g['accessors'] = out_accs
    g['bufferViews'] = out_views
    while len(out_bin) % 4:
        out_bin += b'\0'
    g['buffers'] = [{'byteLength': len(out_bin)}]
    g['asset'] = {'version': '2.0', 'generator': 'candi-games preparar_muneca.py',
                  'copyright': 'Quaternius Universal Base Characters (CC0)'}

    js = pad4(json.dumps(g, separators=(',', ':')).encode(), b' ')
    total = 12 + 8 + len(js) + 8 + len(out_bin)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A) + js)
        f.write(struct.pack('<II', len(out_bin), 0x004E4942) + bytes(out_bin))
    print(f'{os.path.normpath(OUT)}: {total / 1024:.0f} KB')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
