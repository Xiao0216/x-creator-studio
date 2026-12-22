"""Run with Blender -b -P scripts/render_and_export.py -- --version v3."""
import sys,os,bpy,math
from pathlib import Path
from mathutils import Vector, Matrix
sys.path.insert(0,str(Path(__file__).resolve().parent))
import build_model as model
from build_model import ROOT,options,rgb
args=options();version=args.version;final=version=='v3';folder=ROOT/version
model.build(version)
scene=bpy.context.scene; bpy.context.preferences.filepaths.save_version=0
scene.render.engine='CYCLES'
prefs=bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type='METAL';prefs.refresh_devices()
for device in prefs.devices:device.use=device.type=='METAL'
assert any(d.use for d in prefs.devices),'Metal device missing'
print('CYCLES',[(d.name,d.type) for d in prefs.devices if d.use],flush=True)
scene.cycles.device='GPU';scene.cycles.use_denoising=True;scene.cycles.max_bounces=5
scene.cycles.diffuse_bounces=2;scene.cycles.glossy_bounces=2
scene.cycles.samples=args.samples or (40 if final else 6)
scene.cycles.adaptive_threshold=.035
scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGB'
scene.view_settings.view_transform='AgX';scene.view_settings.look='AgX - Medium High Contrast'
scene.view_settings.exposure=-.78 if final else -.72
scene.world=bpy.data.worlds.new('Soft tent');scene.world.use_nodes=True
bg=scene.world.node_tree.nodes['Background'];bg.inputs[0].default_value=(.53,.645,.88,1);bg.inputs[1].default_value=.27
studio=bpy.data.collections.new('Studio • excluded from GLB');scene.collection.children.link(studio)
def aim(obj,target):
    obj.rotation_euler=(Vector(target)-obj.location).to_track_quat('-Z','Y').to_euler()
def light(name,loc,power,size,tint):
    d=bpy.data.lights.new(name,'AREA');o=bpy.data.objects.new(name,d);studio.objects.link(o)
    d.energy=power;d.shape='DISK';d.size=size;d.color=tint
    o.location=loc;aim(o,(0,0,4.6))
light('Key • softbox',(-4.4,-6.5,11.6),1180,4.6,(1,.876,.788))
light('Fill • silk',(5,-5.5,6.8),525,5.6,(.805,.88,1))
light('Rim',(2.7,3.2,10.5),1850,4.2,(.689,.826,1))
light('Kicker',(-5,2,6),710,3.8,(.699,.795,1))
light('Face card',(0,-5,4.4),86,3,(1,.844,.731))
lights=[(ob,ob.location.copy()) for ob in studio.objects if ob.type=='LIGHT']
cam=bpy.data.objects.new('Portrait',bpy.data.cameras.new('Orthographic'));studio.objects.link(cam);scene.camera=cam;cam.data.type='ORTHO'
# Seamless turntable studio, with a curved wall that follows camera azimuth.
back=bpy.data.meshes.new('Sweep');vertices=[];faces=[]
rows=[(-42,0),(3.2,0)]+[(3.2+4*math.sin(i*math.pi/40),4-4*math.cos(i*math.pi/40)) for i in range(1,21)]+[(7.2,40)]
for j,(y,z) in enumerate(rows):
    vertices.extend([(-45,y,z),(45,y,z)])
    if j:faces.append((2*j-2,2*j-1,2*j+1,2*j))
back.from_pydata(vertices,[],faces);back.update()
for p in back.polygons:p.use_smooth=True
sweep=bpy.data.objects.new('Cyclorama',back);studio.objects.link(sweep)
sm=bpy.data.materials.new('Slate • studio');sm.use_nodes=True;back.materials.append(sm)
nt=sm.node_tree;b=nt.nodes.get('Principled BSDF');b.inputs['Roughness'].default_value=.91
tex=nt.nodes.new('ShaderNodeNewGeometry');sep=nt.nodes.new('ShaderNodeSeparateXYZ');ramp=nt.nodes.new('ShaderNodeValToRGB');scale=nt.nodes.new('ShaderNodeMath');scale.operation='MULTIPLY';scale.inputs[1].default_value=.107
ramp.color_ramp.elements[0].color=(*rgb('546C85'),1);ramp.color_ramp.elements[1].color=(*rgb('324962'),1)
for a,o,c,i in [(tex,'Position',sep,0),(sep,'Z',scale,0),(scale,0,ramp,0),(ramp,0,b,'Base Color')]:nt.links.new(a.outputs[o],c.inputs[i])
def finish(mode):
    for k,m in model.materials.items():
        b=m.node_tree.nodes.get('Principled BSDF');sw=rgb(m['swatch'])
        if 'rough' not in m:m['rough']=b.inputs['Roughness'].default_value
        if mode=='clay':
            value=.36 if k in ['Pupil','Lash','Lip','Deep','Vent'] else .60 if k in ['Honey','Iris','Sapphire','Sky','Gold','Fold','Brow'] else 1
            sw=[x*value for x in rgb('E1D3C2')]
        elif mode=='pastel':
            sw=[x*.58+.42*y for x,y in zip(sw,rgb('F6E7D7'))] if k not in ['Pupil','Lash','Lip','Deep','Brow'] else [x*.81+.035 for x in sw]
        if 'blush' in k:
            mix=next(n for n in m.node_tree.nodes if n.type=='MIX_RGB')
            mix.inputs[1].default_value=(*sw,1);mix.inputs[0].default_value={'color':1,'pastel':.59,'clay':0}[mode]
        if 'coat' not in m:m['coat']=b.inputs['Coat Weight'].default_value
        b.inputs['Coat Weight'].default_value=0 if mode=='clay' else m['coat']
        tree=m.node_tree
        ao=tree.nodes.get('Ivory AO')
        if mode=='clay' and final:
            if not ao:
                ao=tree.nodes.new('ShaderNodeAmbientOcclusion');ao.name='Ivory AO';ao.samples=4
                ao.inputs['Distance'].default_value=.245
            ao.inputs['Color'].default_value=(*sw,1)
            tree.links.new(ao.outputs['Color'],b.inputs['Base Color'])
        elif ao:
            tree.nodes.remove(ao)
            if 'blush' in k:tree.links.new(mix.outputs[0],b.inputs['Base Color'])
        m.diffuse_color=(*sw,1);b.inputs['Base Color'].default_value=(*sw,1)
        b.inputs['Roughness'].default_value=.62 if mode=='clay' else m['rough']
        b.inputs['Metallic'].default_value=.64 if k=='Steel' and mode!='clay' else 0
def shot(name,mode,target,az,el,span,w,h,save=False):
    if final:
        scene.world.node_tree.nodes['Background'].inputs[1].default_value=.205 if mode=='clay' else .33
        bpy.data.lights['Key • softbox'].energy=1450 if mode=='clay' else 1360
        bpy.data.lights['Fill • silk'].energy=462 if mode=='clay' else 665
        bpy.data.lights['Rim'].energy=2150
        bpy.data.lights['Face card'].energy=111
    finish(mode);a,e=map(math.radians,[az,el]);cam.location=Vector(target)+22*Vector((math.sin(a)*math.cos(e),-math.cos(a)*math.cos(e),math.sin(e)))
    for lamp,base in lights:
        lamp.location=Matrix.Rotation(a if name.endswith(('_side','_back')) else 0,3,'Z')@base
        aim(lamp,(0,0,4.6))
    aim(cam,target);cam.data.ortho_scale=span;sweep.rotation_euler.z=a
    scene.render.resolution_x=round(w*args.scale);scene.render.resolution_y=round(h*args.scale)
    scene.render.filepath='//../'+version+'/'+name+'.png'
    if save:
        bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'blend'/('hushai_xiaoyi_v3_'+mode+'.blend')),compress=True,relative_remap=False)
    scene.render.filepath=str(folder/(name+'.png'))
    isolated=final and name in ('cargo','shoe','cat')
    if isolated:
        for part,c in model.collections.items():c.hide_render=(part=='XiaoYi_Cat')!=(name=='cat')
    print('SHOT',name,flush=True);bpy.ops.render.render(write_still=True)
    if isolated:
        for c in model.collections.values():c.hide_render=False
def export():
    finish('color')
    # Join only like-material small parts for the web; the source blends remain editable.
    import collections
    batches=collections.defaultdict(list)
    for part,c in model.collections.items():
        for ob in c.objects:
            if len(ob.data.materials)==1 and not ob.data.color_attributes:
                batches[(part,ob.data.materials[0].name)].append(ob)
            if ob.data.color_attributes:
                mat=ob.data.materials[0]
                mat.node_tree.links.remove(mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].links[0])
    bpy.ops.object.select_all(action='DESELECT')
    for (part,material),objects in batches.items():
        for ob in objects:ob.select_set(True)
        active=objects[0];bpy.context.view_layer.objects.active=active
        if len(objects)>1:bpy.ops.object.join()
        active.name=active.data.name=part+' | '+material
        active.select_set(False)
    for o in scene.objects:o.select_set(o.type=='MESH' and o!=sweep)
    dest=ROOT/'viewer/models/hushai_xiaoyi_v3.glb'
    bpy.ops.export_scene.gltf(filepath=str(dest),export_format='GLB',export_extras=True,export_vertex_color='ACTIVE',use_selection=True,export_yup=True,export_texcoords=False,export_normals=True,export_materials='EXPORT',export_cameras=False,export_lights=False)
    print('GLB',dest.stat().st_size,flush=True)
shots=args.shots.split(',')
def do(k):return k in shots or 'all' in shots
if do('hero'):
    for mode in (['color','clay','pastel'] if final else ['color','clay']):
        shot(mode+'_hero',mode,(.33,0,4.47),16,4,9.61,1080,1440,final and mode!='pastel')

if do('turn'):
    for mode in (['color','clay'] if final else ['color']):
        for name,az,cx in [('front',0,.58),('side',90,0),('back',180,-.58)]:
            offset=Vector((0,2.12,0)) if name=='side' else Vector((-4.41 if name=='back' else 0,0,0))
            for obj in model.collections['XiaoYi_Cat'].objects:obj.location+=offset
            shot(mode+'_'+name,mode,(cx,.621 if name=='side' else 0,4.47),az,3,9.74,680,1120)
            for obj in model.collections['XiaoYi_Cat'].objects:obj.location-=offset
for name,center,az,el,span in [
    ('face',(.19,-.64,7.10),7,3,2.94),('hair',(.1,-.33,7.99),-21,23,3.48),
    ('ear',(1.121,-.164,6.686),49,2,1.17),('watch',(.79,-.323,3.845),48,12,1.04),
    ('cargo',(.967,-.094,2.552),38,7,2.16),('shoe',(.812,-.399,.471),44,14,1.866),
    ('cat',(2.114,-.14,1.275),-4,5,3.78)]:
    if do(name) and (version!='v1' or name=='face'):shot(name,'color',center,az,el,span,1000,760)

if do('export') and final:export()
