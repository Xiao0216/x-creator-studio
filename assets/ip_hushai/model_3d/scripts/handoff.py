"""Record loader targets and linear RGB finish recipes from the validated GLB."""
import json,struct
from pathlib import Path
root=Path(__file__).resolve().parent.parent
directory=root/'viewer/models'
file=directory/'hushai_xiaoyi_v3.glb'
verified=json.loads((root/'v3/verification.json').read_text())['glb']
with file.open('rb') as f:
    header=struct.unpack('<4sIIII',f.read(20))
    doc=json.loads(f.read(header[3]))
def rgb(h):
    return [round(x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4,7) for x in [int(h[i:i+2],16)/255 for i in (0,2,4)]]
materials={}
for mat in doc['materials']:
    k=mat['name']
    c=mat.get('pbrMetallicRoughness',{}).get('baseColorFactor',[1,1,1,1])[:3]
    shade=.36 if k in ['Pupil','Lash','Lip','Deep','Vent'] else .60 if k in ['Honey','Iris','Sapphire','Sky','Gold','Fold','Brow'] else 1
    pastel=[x*.58+.42*y for x,y in zip(c,rgb('F6E7D7'))] if k not in ['Pupil','Lash','Lip','Deep','Brow'] else [x*.81+.035 for x in c]
    materials[k]={'color':c,'pastel':pastel,'clay':[shade*x for x in rgb('E1D3C2')]}
data={'model':file.name,'space':'glTF right-handed, +Y up, +Z toward viewer. RGB linear. orthoHeight in model units.',
      'presets':{'hero':[[.33,4.47,0],9.61],'face':[[.19,7.1,.64],2.36],'eyes':[[.195,6.94,.905],1.06],'hair':[[.12,7.99,.3],2.69],'xiaoyi':[[2.115,1.275,.14],2.88],'sneakers':[[0,.485,.283],1.86]},
      'groups':verified['groups'],'materials':materials,'clay':{'vertexColors':False,'roughness':.62,'metalness':0,'clearcoat':0}}
(directory/'hushai_xiaoyi_v3.presets.json').write_text(json.dumps(data,indent=2,ensure_ascii=False))
