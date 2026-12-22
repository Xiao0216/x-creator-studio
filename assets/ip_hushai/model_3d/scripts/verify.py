"""Re-open saved Blender projects and independently inspect GLB buffers and labels."""
import bpy,json,math,struct
from pathlib import Path
root=Path(__file__).resolve().parent.parent
stats=json.loads((root/'v3/stats.json').read_text())
results={}
for mode in ['color','clay']:
    path=root/'blend'/('hushai_xiaoyi_v3_'+mode+'.blend')
    bpy.ops.wm.open_mainfile(filepath=str(path))
    scene=bpy.context.scene
    groups={k:sum(len(o.data.loop_triangles) for o in bpy.data.collections[k].objects) for k in stats['collections']}
    assert sum(groups.values())==stats['triangles']
    assert (scene.render.resolution_x,scene.render.resolution_y)==(1080,1440)
    assert bool(bpy.data.materials['Jersey'].node_tree.nodes.get('Ivory AO'))==(mode=='clay')
    assert scene.cycles.device=='GPU'
    results[mode]={'collections':groups,'bytes':path.stat().st_size,'samples':scene.cycles.samples}
g=(root/'viewer/models/hushai_xiaoyi_v3.glb').read_bytes()
magic,version,size,js,ident=struct.unpack_from('<4sIIII',g)
assert magic==b'glTF' and version==2 and size==len(g) and size<=35000000 and ident==0x4E4F534A
j=json.loads(g[20:20+js]);start=28+js
assert not j.get('images') and not j.get('cameras')
access=j['accessors']
def data(idx):
    a=access[idx];b=j['bufferViews'][a['bufferView']]
    offset=start+b.get('byteOffset',0)+a.get('byteOffset',0)
    fmt='<'+{'VEC3':'3','SCALAR':''}[a['type']]+{5121:'B',5123:'H',5125:'I',5126:'f'}[a['componentType']]
    stride=b.get('byteStride',struct.calcsize(fmt))
    for i in range(a['count']):yield struct.unpack_from(fmt,g,offset+stride*i)
tri=0;parts=set();tint=[];norms=0
for n in j['nodes']:
    if 'mesh' not in n:continue
    part=n.get('extras',{}).get('part',n['name'].split(' | ')[0]);parts.add(part)
    for p in j['meshes'][n['mesh']]['primitives']:
        d=p['attributes'];sizev=access[d['POSITION']]['count']
        assert p.get('mode',4)==4 and access[d['NORMAL']]['count']==sizev
        assert max(a[0] for a in data(p['indices']))<sizev
        assert all(math.isfinite(v) for row in data(d['POSITION']) for v in row)
        assert all(math.isfinite(v) for row in data(d['NORMAL']) for v in row)
        norms+=sizev
        tri+=access[p['indices']]['count']//3
        if 'COLOR_0' in d:tint.append(n['name'])
assert tri==stats['triangles'] and set(stats['collections'])==parts and len(tint)==2
results['glb']={'triangles':tri,'vertices':norms,'meshes':len(j['meshes']),'materials':[m['name'] for m in j['materials']],'groups':sorted(parts),'vertex_color':tint,'bytes':size}
print('VALIDATED',results)
(root/'v3/verification.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
