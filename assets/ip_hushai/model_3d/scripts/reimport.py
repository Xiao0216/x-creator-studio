"""Smoke-test the exported binary via the native glTF importer."""
import bpy,json
from pathlib import Path
root=Path(__file__).resolve().parent.parent
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(root/'viewer/models/hushai_xiaoyi_v3.glb'))
objs=[o for o in bpy.context.scene.objects if o.type=='MESH']
tri=sum(len(o.data.loop_triangles) for o in objs)
assert tri==json.loads((root/'v3/stats.json').read_text())['triangles']
def bounds(objects):
    pts=[o.matrix_world@v.co for o in objects for v in o.data.vertices]
    return [[round(f(p[i] for p in pts),5) for i in range(3)] for f in (min,max)]
body=bounds([o for o in objs if o.name.startswith('HushAi_')])
kitten=bounds([o for o in objs if o.name.startswith('XiaoYi_')])
info={'triangles':tri,'meshes':len(objs),'hushai_bounds':body,'xiaoyi_bounds':kitten,'height_ratio':(kitten[1][2]-kitten[0][2])/(body[1][2]-body[0][2])}
print('REIMPORT',info)
(root/'v3/reimport.json').write_text(json.dumps(info,indent=2))
