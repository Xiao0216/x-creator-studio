"""Hush-Ai & XiaoYi • procedural collectible. Z up, face toward -Y, model units = 1/9 height."""
import bpy,sys,math,json,argparse
from pathlib import Path
from math import sin,cos,pi,sqrt,exp,radians,atan2
from mathutils import Vector as V, Matrix as M, Euler
ROOT=Path(__file__).resolve().parent.parent
def options():
    p=argparse.ArgumentParser()
    p.add_argument('--version',choices=['v1','v2','v3'],default='v3')
    p.add_argument('--shots',default='all')
    p.add_argument('--scale',type=float,default=1)
    p.add_argument('--samples',type=int,default=0)
    return p.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
def rgb(h):
    return tuple((x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4) for x in [int(h[i:i+2],16)/255 for i in (0,2,4)])
palette={
'Skin':'FFCFAB','Ear':'E79B84','Lip':'873E35','Sclera':'FFF6ED','Lash':'19152A','Fold':'B36A58','Brow':'182542','Iris':'4A2C1D','Honey':'7C482B','Gold':'C7854C','Pupil':'100E1C','Glint':'FFFFFF',
'Roots':'122347','Navy':'183469','Azure':'174A9C','Light':'3988F5',
'Jersey':'2160D3','Rib':'2457BB','Thread':'18469D','Cargo':'343A46','Flap':'3E4452','Seam':'212634','Band':'232733','Steel':'777F94','Dial':'172032','Porcelain':'FAFBFF','Vent':'30313A',
'Sole':'F4F3F1','Leather':'FFFFFF','Trim':'CCD5E3','Blue':'1E56C5','Tread':'193C88',
'Cream':'FFF4E4','Peach':'F29A87','Rose':'D97368','Whisker':'E8D8C6','Sapphire':'1A5BD6','Sky':'5CC4FF','Deep':'142F66'}
def material(k):
    m=bpy.data.materials.new(k);m.use_nodes=True
    b=m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value=(*rgb(palette[k]),1)
    b.inputs['Roughness'].default_value=(.16 if k in 'Glint Pupil Iris Honey Sky Sapphire Deep Dial Gold'.split() else .28 if k in ['Steel','Porcelain'] else .66 if k in ['Jersey','Cargo','Rib','Flap'] else .45)
    if k in ['Sky','Pupil','Iris','Sapphire','Honey','Glint','Deep','Gold','Sclera']:
        b.inputs['Coat Weight'].default_value=.55;b.inputs['Coat Roughness'].default_value=.095
    if k=='Steel': b.inputs['Metallic'].default_value=.64
    m.diffuse_color=(*rgb(palette[k]),1);m['swatch']=palette[k]
    return m
def transform(x=0,y=0,z=0,rx=0,ry=0,rz=0):
    return M.Translation((x,y,z)) @ Euler(tuple(map(radians,(rx,ry,rz)))).to_matrix().to_4x4()
I=M.Identity(4)
def group(name,mat=I):
    global coll,T
    T=mat;coll=collections[name]
def mesh(name,k,pts,faces,colors=None):
    d=bpy.data.meshes.new(name);d.from_pydata([T@V(p) for p in pts],[],faces);d.update()
    d.materials.append(materials[k])
    d.polygons.foreach_set('use_smooth',[True]*len(faces))
    if colors:
        # A separate shader preserves per-vertex glaze on the two faces in Cycles and GLB.
        tinted=materials[k].copy();tinted.name=k+' • blush';materials[tinted.name]=tinted
        tree=tinted.node_tree
        att=tree.nodes.new('ShaderNodeVertexColor');att.layer_name='COLOR_0'
        mix=tree.nodes.new('ShaderNodeMixRGB');mix.blend_type='MULTIPLY';mix.inputs[0].default_value=1
        mix.inputs[1].default_value=(*rgb(palette[k]),1)
        tree.links.new(att.outputs[0],mix.inputs[2]);tree.links.new(mix.outputs[0],tree.nodes.get('Principled BSDF').inputs['Base Color'])
        d.materials[0]=tinted
        layer=d.color_attributes.new(name='COLOR_0',type='FLOAT_COLOR',domain='POINT')
        layer.data.foreach_set('color',[v for c in colors for v in (*c,1)])
    ob=bpy.data.objects.new(coll.name+' | '+name,d);coll.objects.link(ob);return ob
def grid(name,k,n,m,fn,closed=True,caps=True,shade=None,flip=False):
    pts=[];fa=[];colors=[];N=n if closed else n+1
    for j in range(m+1):
        for i in range(N):
            p=fn(i/n,j/m);pts.append(p)
            if shade: colors.append(shade(p,i/n,j/m))
            if j and i<n:
                a=(j-1)*N+i;b=(j-1)*N+(i+1)%N
                fa.append((a,b,b+N,a+N))
    if caps and closed:
        fa.extend([tuple(reversed(range(n))),tuple(range(n*m,n*(m+1)))])
    if flip:fa=[f[::-1] for f in fa]
    return mesh(name,k,pts,fa,colors or None)
def ball(name,k,pos,r,rot=(0,0,0),n=24,m=14):
    mat=transform(*pos,*rot)
    def point(u,v):
        a=u*2*pi;b=(v-.5)*(pi-.002)
        return mat@V((r[0]*sin(a)*cos(b),-r[1]*cos(a)*cos(b),r[2]*sin(b)))
    return grid(name,k,n,m,point)
def cubic(seq,t):
    t=max(0,min(1,t))*(len(seq)-1);i=min(int(t),len(seq)-2);t-=i
    a,b,c,d=[seq[min(len(seq)-1,max(0,j))] for j in (i-1,i,i+1,i+2)]
    return [y+.5*t*(z-x+t*(2*x-5*y+4*z-w+t*(3*(y-z)+w-x))) for x,y,z,w in zip(a,b,c,d)]
def loft(name,k,rows,n=44,sub=3,deform=None,shape=1):
    def f(u,v):
        z,w,d,x,y=cubic(rows,v);a=2*pi*u
        p=[x+w*sp(sin(a),shape),y-d*sp(cos(a),shape),z]
        return deform(p,a,v) if deform else p
    return grid(name,k,n,(len(rows)-1)*sub,f)
def sp(x,p):return math.copysign(abs(x)**p,x)
def samples(path,count):
    return [V(cubic(path,i/count)[:3]) for i in range(count+1)]
def frames(path,count,axis=None):
    pts=samples(path,count);out=[]
    for i,p in enumerate(pts):
        t=(pts[min(count,i+1)]-pts[max(0,i-1)]).normalized()
        if axis is not None:normal=V(axis(p) if callable(axis) else axis)
        elif i==0:normal=V((0,0,1)) if abs(t.z)<.88 else V((0,-1,0))
        a=normal.cross(t).normalized()
        if a.length<.01:a=t.orthogonal().normalized()
        normal=t.cross(a).normalized();out.append((p,a,normal))
    return out
def cord(name,k,path,r=.01,depth=1,axis=None,n=8,sub=3,shape=1):
    m=(len(path)-1)*sub;fr=frames(path,m,axis)
    def fn(u,v):
        p,a,b=fr[round(v*m)];ang=2*pi*u
        w=cubic(path,v)[3] if len(path[0])>3 else r
        return p+w*(sp(cos(ang),shape)*a+depth*sp(sin(ang),shape)*b)
    return grid(name,k,n,m,fn)
def patch(name,k,c,size,bevel,rot=(0,0,0)):
    mat=transform(*c,*rot);r=[s/2 for s in size]
    # Rounded rectangular shell sampled along bevels
    def f(u,v):
        a=2*pi*u;b=(v-.5)*(pi-.0001)
        return mat@V([sp(val,.25)*(dim-bevel)+val*bevel for val,dim in zip((sin(a)*cos(b),-cos(a)*cos(b),sin(b)),r)])
    return grid(name,k,32,16,f)
def G(x,w):return exp(-(x/w)**2)
def face_y(x,z):
    h=(z-7.31)/1.205
    w=1.12*(1+.085*h-.12*G(h+1,.22))
    return .015-1.025*max(.0001,1-abs(h)**2.25-(x/w)**2)**.5 + facial(x,z)
def facial(x,z):
    a=abs(x)
    return (.093*G(a-.46,.34)*G(z-6.93,.2)-.073*G(a-.48,.38)*G(z-6.68,.21)
        -.103*G(x,.081)*G(z-6.70,.079)-.048*G(x,.105)*G(z-6.81,.19)-.064*G(x,.35)*G(z-6.44,.14))
def blush(p,cat):
    x,y,z=p
    f=(.31*G(abs(x)-.375,.134)*G(z-1.685,.082) if cat else .42*G(abs(x)-.569,.255)*G(z-6.713,.128)+.29*G(x,.102)*G(z-6.69,.082))
    f*=min(1,max(0,-y*2))
    return 1,1-f*.78,1-f*.97
def head():
    group('HushAi_Head',HEAD)
    def fn(u,v):
        a=2*pi*u;h=sin((v-.5)*(pi-.004));z=7.31+1.205*h
        w=1.12*(1+.085*h-.12*G(h+1,.22));r=sqrt(1-abs(h)**2.25)
        x=w*r*sin(a)
        return (x,.015-1.025*r*cos(a)+facial(x,z)*max(0,cos(a))**.25,z)
    grid('01 • sculpt / cheek + orbital depressions','Skin',168,114,fn,shade=lambda p,u,v:blush(p,False))
    for s in (-1,1):
        ball('Auricle','Skin',(s*1.062,-.035,6.815),(.188,.135,.29),(5,s*20,s*25))
        ball('Concha','Ear',(s*1.108,-.153,6.835),(.114,.05,.19),(0,s*18,s*27))
        cord('Helix ridge','Skin',[(s*x,y,z,w) for x,y,z,w in [(1.03,-.17,6.74,.02),(1.01,-.173,6.96,.033),(1.12,-.168,7.057,.035),(1.216,-.133,7,.032),(1.218,-.146,6.86,.025),(1.15,-.175,6.73,.014)]])
        group('HushAi_Accessories',HEAD)
        ball('AirPods Pro • bud','Porcelain',(s*1.115,-.237,6.815),(.089,.084,.114),(0,s*20,0))
        cord('AirPods Pro • stem','Porcelain',[(s*1.133,-.268,6.826,.052),(s*1.135,-.296,6.66,.044),(s*1.117,-.311,6.39,.04)],n=16)
        ball('Microphone','Vent',(s*1.117,-.311,6.385),(.035,.033,.013),(0,s*15,0))
        ball('Acoustic grille','Vent',(s*1.16,-.302,6.841),(.023,.014,.044),(0,s*16,s*30))
        group('HushAi_Head',HEAD)
    cord('Closed smile','Lip',[(x,face_y(x,z)-.002,z,r) for x,z,r in [(-.22,6.5,.002),(-.175,6.481,.009),(-.05,6.478,.007),(.105,6.477,.008),(.172,6.489,.009),(.217,6.518,.001)]],sub=6)
    group('HushAi_Eyes',HEAD)
    for s in (-1,1):eye(s)
def eye(s,cat=False):
    cx,cz,rx,h=(.253,1.835,.157,.096) if cat else (.464,6.945,.286,.126)
    surf=cat_y if cat else face_y
    def bounds(t):
        l=max(.00001,1-t*t)**(.55 if cat else .61)
        mid=cz+(.022 if cat else .04)*t
        return mid+h*l*(1.08-.12*t),mid-h*l*(.91+.12*t)
    def point(t,z,d=0):
        x=s*(cx+rx*t);up,lo=bounds(t)
        bulge=max(0,(up-z)*(z-lo)/h**2)
        return (x,surf(x,z)-.011-(.033 if cat else .078)*bulge-d,z)
    def lens(u,v):
        t=-cos(pi*u);hi,lo=bounds(t)
        return point(t,lo+(hi-lo)*v)
    grid('Convex sclera','Sclera',36,14,lens,False,False,flip=s<0)
    # Iris discs are trimmed to the eyelid margins
    for j,(mat,r) in enumerate(zip((['Deep','Sapphire','Sky','Pupil'] if cat else ['Brow','Iris','Honey','Pupil']),[1,.92,.79,.46])):
        def disc(u,v):
            a=2*pi*u;rad=(.112 if cat else .143)*r*(.001+.999*v)
            t=(-.09 if cat else -.065)+rad*cos(a)/rx
            hi,lo=bounds(t)
            z=max(lo+.002,min(hi-.002,cz+rad*1.1*sin(a)+(.013 if j==3 else -.016 if j==2 else .004)))
            return point(t,z,.003+.002*j)
        grid('Inset iris • '+mat,mat,40,8,disc,True,False,flip=s>0)
    for j in range(7):
        a=pi*(1.302+.061*j)
        path=[]
        for i in range(4):
            rad=(.112 if cat else .143)*(.55+.054*i)
            t=(-.09 if cat else -.065)+rad*cos(a)/rx
            hi,lo=bounds(t)
            path.append((*point(t,max(lo+.012,cz+rad*sin(a)),.009),.0008 if i in [0,3] else .0027))
        cord('Radial fleck','Sky' if cat else 'Gold',path,sub=1,n=5)
    for t,dz,r in [(-s*.24,.046,.036),(s*.13,-.053,.012)]:
        p=point(t-.06,cz+dz,.014);r*=.7 if cat else 1
        ball('Catchlight','Glint',p,(r,r*.53,r),n=12,m=8)
    for upper in (True,False):
        rail=[]
        for i in range(21):
            t=-cos(pi*i/20);z=bounds(t)[int(not upper)]
            w=(.009+(.031 if upper else .0005)*sin(i*pi/20)**.65 + (.024 if upper else 0)*(i/20)**4)*(.67 if cat else 1)
            rail.append((*point(t,z,.01),w))
        if upper:
            x,y,z,w=rail[-1];rail.append((x+s*rx*.28,y+.038,z+.042,.001))
        cord('Upper wing' if upper else 'Lower contour','Lash' if upper else 'Fold',rail,axis=(0,-1,0),depth=.63,sub=2)
    # Raised skin over the upper lid with a parallel crease
    for line in range(2):
        path=[]
        for j in range(17):
            t=-.975+j*.121;z=bounds(t)[0]+(.041+line*.033)*(.67 if cat else 1)*sin(pi*(j+.1)/16.3)**.54
            x=s*(cx+rx*t);r=(.0045 if line else .048)*(.59 if cat else 1)*sin(pi*(j+.1)/16.3)**.56
            path.append((x,surf(x,z)-(.004 if line else .002),z,r))
        cord('Crease' if line else 'Orbital shelf',('Fold' if line else 'Skin') if not cat else 'Cream',path,depth=.64,axis=(0,-1,0),n=10,sub=2)
    if cat:return
    brow=[]
    for t,z,w in [(-.99,7.136,.004),(-.68,7.205,.049),(.03,7.281,.055),(.68,7.304,.044),(1.1,7.256,.002)]:
        x=s*(cx+t*rx);brow.append((x,face_y(x,z)-.028,z,w))
    cord('Angled brow','Brow',brow,depth=.53,axis=(0,-1,0),n=12,sub=6,shape=.72)
    for j in range(4):
        strand=[]
        for i in range(11):
            v=.082+.836*i/10;x,y,z,r=cubic(brow,v)
            strand.append((x,y-.455*r,z+(j-1.5)*.34*r+.009*sin(v*4+j*.65),.004*sin(pi*v)))
        cord('Brow relief','Brow',strand,sub=1,n=5)
def lock(path,normal,key='Navy',kind='Sweep'):
    global locks,strands
    locks+=1
    m=(len(path)-1)*7
    fr=frames(path,m,normal)
    def surface(u,v,lift=0):
        p,a,b=fr[round(v*m)];w=max(.0006,cubic(path,v)[3])
        ripple=.032*sin(12*u+.9*sin(pi*v))+.021*sin(19*u-.83*v)
        return p+w*(cos(u)*a+(.61+ripple)*sin(u)*b)+lift*b
    grid('%s • %03d'%(kind,locks),key,40,m,lambda u,v:surface(2*pi*u,v))
    for j in range(LINES):
        angle=.39+(j+.5)*2.36/LINES
        rail=[]
        for i in range(1+j%3,m-1,2):
            t=i/m
            w=cubic(path,t)[3];r=min(.0105,w*.08)*sin(pi*t)**.55
            rail.append((*surface(angle+.13*sin(t*pi*1.5+j*.9),t,-r*.25),r))
        cord('Striation %03d.%d'%(locks,j),'Light' if j==2 and locks%4==1 and key!='Roots' else 'Azure' if j==1 and key=='Navy' else key,rail,n=6,sub=1);strands+=1
def hair():
    group('HushAi_Hair',HEAD)
    def scalp(u,v):
        a=2*pi*u;limit=1.89-.52*cos(a)-.18*cos(a)**2
        t=limit*(1-v)+.002
        return (1.246*sin(a)*sin(t),.075-1.156*cos(a)*sin(t),7.422+1.19*cos(t))
    grid('Fitted scalp','Roots',68,32,scalp)
    bangs=[
    [(.32,-.91,8.21,.109),(.10,-1.104,8.23,.21),(-.11,-1.21,7.93,.222),(-.112,-1.215,7.43,.155),(.05,-1.15,7.075,.002)],
    [(.33,-.93,8.13,.099),(.42,-1.148,7.984,.17),(.51,-1.185,7.61,.137),(.415,-1.146,7.223,.003)],
    [(.29,-.97,8.235,.052),(.53,-1.044,8.178,.188),(.735,-1.063,7.85,.201),(.762,-.957,7.407,.13),(.632,-.903,7.09,.002)],
    [(.279,-.83,8.394,.07),(-.131,-.968,8.385,.209),(-.436,-1.112,8.11,.233),(-.663,-1.006,7.744,.155),(-.982,-.97,7.567,.001)],
    [(-.137,-.88,8.25,.06),(-.527,-.996,7.91,.239),(-.62,-1.036,7.531,.16),(-.552,-1.016,7.105,.001)],
    [(.32,-.84,8.26,.05),(.714,-.842,8.155,.208),(.917,-.845,7.79,.182),(1.123,-.704,7.567,.11),(1.31,-.637,7.61,.003)],
    [(.29,-.881,8.345,.035),(.034,-1.029,8.51,.164),(-.318,-1.02,8.476,.148),(-.622,-.94,8.573,.002)]]
    bangs.extend([
        [(.205,-1.093,8.068,.016),(.121,-1.178,7.858,.085),(.11,-1.184,7.595,.091),(.174,-1.159,7.338,.002)],
        [(-.121,-1.02,8.26,.012),(-.323,-1.101,7.964,.119),(-.369,-1.176,7.601,.092),(-.285,-1.144,7.27,.002)],
        [(.335,-1.06,8.178,.028),(.14,-1.24,8.191,.135),(-.044,-1.32,8.032,.112),(-.134,-1.335,7.817,.051),(-.115,-1.336,7.641,.002)],
        [(.454,-1.004,8.269,.014),(.744,-1.03,8.128,.118),(.928,-.971,7.868,.113),(1.084,-.879,7.76,.053),(1.203,-.759,7.77,.002)]])
    for j,p in enumerate(bangs):lock(p,(0,-1,.12),'Navy' if j%3 else 'Azure','Fringe')
    for s in (-1,1):
        for j in range(4):
            h=.268*j
            lock([(s*(.41+.162*j),-.41+.054*j,8.483-h,.04),
                  (s*(.794+.118*j),-.622+.079*j,8.444-h,.179),
                  (s*(1.06+.083*j),-.559+.085*j,8.305-h,.144),
                  (s*(1.315+.05*j),-.372+.074*j,8.264-h,.084),
                  (s*(1.432+.067*j),-.277+.058*j,8.424-h,.001)],(.66*s,-1,.33),'Navy' if j%2 else 'Azure','Flick')
        for j,p in enumerate([
        [(.47,-.56,8.26,.08),(.845,-.77,7.918,.25),(.96,-.79,7.443,.21),(.937,-.684,7.03,.14),(.805,-.642,6.801,.001)],
        [(.754,-.352,8.11,.025),(1.106,-.504,7.77,.221),(1.184,-.447,7.329,.169),(1.149,-.371,7.075,.1),(1.215,-.336,6.892,.002)],
        [(.362,-.594,8.422,.051),(.754,-.703,8.28,.24),(1.088,-.576,8.032,.213),(1.341,-.381,7.873,.137),(1.535,-.246,7.974,.001)],
        [(.242,-.423,8.563,.06),(.596,-.496,8.604,.18),(.935,-.465,8.455,.149),(1.128,-.34,8.42,.091),(1.238,-.2,8.49,.001)]
        ]):
            lock([(s*x,y,z+(.07*s if j>1 else 0),w) for x,y,z,w in p],(.42*s,-1,.16),'Azure' if j==2 else 'Navy','Temple')
    for row,(start,end,r0,r1,bow,num,width) in enumerate([(8.27,7.52,.66,1.57,.16,12,.263),(7.965,7.08,1.003,1.445,.171,13,.244),(7.55,6.511,1.127,.963,.159,13,.215),(7.19,6.105,1.077,.419,.124,13,.189)]):
        for i in range(num):
            edge=[.94,1.06,1.66,1.766][row]
            a=edge+(2*pi-2*edge)*i/(num-1)+.037*cos(i*7.2+row*2.6)
            side=1 if a<pi else -1
            path=[]
            for t,w in [(0,.16),(.28,.91),(.55,1),(.84,.48),(1,.008)]:
                b=a+side*((.48+.126*sin(i*2.1))*(1-t)+.094*sin(7*i+row+t*pi))
                r=r0+(r1-r0)*t+bow*sin(t*pi)+.033*cos(6*a+row)
                if row>=2:
                    # Preserve a sightline to both stems in the back view.
                    r-=.169*abs(sin(b))**6*t**2
                z=start+(end-start)*t+.169*sin(3.7*i+row)*t+(.246 if t==1 and row<2 else 0)
                path.append((r*sin(b),.115-r*.943*cos(b),z,w*width))
            lock(path,(sin(a),-cos(a),.25),'Roots' if row==3 or i%3==1 else 'Navy','Nape' if row>1 else 'Cascade')
    for s in [-1,1]:
        for i in range(3):
            h=.242*i
            lock([(s*.975,.022,7.919-h,.052),(s*1.199,-.175,7.753-h,.153),
                  (s*1.258,-.262,7.479-h,.101),(s*1.395,-.237,7.332-h,.065),
                  (s*1.527,-.189,7.361-h,.001)],(.849*s,-.62,.01),'Navy','Temple wing')
    for i in range(13):
        a=2*pi*i/13
        path=[]
        for t,r,z,w in [(0,.04,8.485,.038),(.24,.414,8.61,.212),(.57,.836,8.446,.247),(.86,1.162,8.15,.146),(1,1.36,8.247,.001)]:
            b=a+.54*(1-t)
            path.append((r*sin(b)+.243*(1-t),.056-r*.92*cos(b)-.324*(1-t),z+.097*sin(3*a+t),w))
        lock(path,(.51*sin(a),-.51*cos(a),1),'Azure' if i%4==1 else 'Navy','Crown')
    lock([(.28,-.719,8.293,.079),(.334,-.67,8.658,.141),(.133,-.477,8.864,.13),(-.163,-.35,8.912,.071),(-.32,-.302,8.853,.001)],(0,-1,.3),'Azure','Cowlick')
    lock([(.27,-.728,8.342,.059),(.03,-.761,8.675,.148),(-.321,-.637,8.717,.116),(-.607,-.52,8.755,.062),(-.709,-.451,8.879,.002)],(0,-1,.48),'Navy','Cowlick')
def torso():
    group('HushAi_Head')
    loft('Neck','Skin',[(5.53,.274,.252,0,0),(5.996,.216,.231,.035,.014),(6.23,.244,.23,.058,.015),(6.49,.419,.36,.061,.03)])
    group('HushAi_Clothes',BODY)
    def shirt(p,a,v):
        x,y,z=p
        A=sin(3*a+.26);d=sin(10*a+1.1*z)*.021+.013*sin(7*a-2*z)
        z+=.079*A*(1-v)+.045*x*(1-v)
        z-=.082*max(0,cos(a))**2*max(0,1-(1-v)*5)
        d*=min(1,5*(1-v))
        front=max(cos(a),0)**.65
        z+=front*.075*sin(4*x-1.71)*G(z-4.04,.35)
        d+=front*(.059*G(z-4.08-.14*x,.068)-.052*G(z-4.16-.14*x,.05)
                  +.046*G(z-3.954+.23*x,.062)-.029*G(z-4.02+.23*x,.052)
                  +.046*G(x+.45-.21*(z-4),.087)-.047*G(x-.442-.22*(z-4),.079)
                  +.025*sin(15*x+3.1*z)*G(z-4.76,.77))
        d+=.009*sin(18*a+1.44*z)*G(z-5.24,.38)+.029*G(z-4.694-1.44*x,.149)*front
        d+=.049*sin(13*z-3*x)*G(z-4.079,.221)*front
        return (x+d*sin(a),y-d*cos(a),z)
    loft('Drop shoulder tee','Jersey',[(3.795,.734,.518,0,0),(3.857,.78,.565,0,0),(3.981,.715,.508,.02,0),(4.122,.757,.542,.017,0),(4.36,.68,.48,.015,.01),(4.81,.669,.449,0,.024),(5.254,.717,.437,0,.05),(5.48,.806,.393,0,.05),(5.634,.716,.336,0,.026),(5.777,.401,.296,0,.016),(5.785,.292,.26,0,0)],96,9,shirt)
    for step in [0,.1]:
        edge=[]
        for j in range(97):
            a=j*pi/48
            z,w,d,x,y=cubic([(3.795,.734,.518,0,0),(3.857,.78,.565,0,0),(3.981,.715,.508,.02,0)],step*6)
            edge.append(shirt([x+w*sin(a),y-d*cos(a),z+.006],a,step))
        cord('Turned hem','Rib',edge,.012 if step else .019,n=7,sub=1)
    loft('Rib knit crew neck','Rib',[(5.722,.424,.368,0,.003),(5.776,.417,.352,0,.003),(5.853,.334,.295,0,.003),(5.854,.271,.241,0,.003),(5.81,.252,.219,0,.003)],52,3,lambda p,a,t:(p[0],p[1],p[2]-.069*max(0,cos(a))))
    for i in range(84):
        a=2*pi*i/84
        cord('Collar rib','Rib',[(w*sin(a),.003-d*cos(a),z-.069*max(0,cos(a))) for w,d,z in [(.418,.355,5.775),(.388,.331,5.809),(.339,.296,5.849)]],.004,n=5,sub=2)
    for s in [-1,1]:
        cord('Pocket pose • arm','Skin',[(s*.784,.042,4.95,.205),(s*.899,-.013,4.586,.189),(s*.914,-.029,4.319,.185),(s*.874,-.12,4.079,.174),(s*.801,-.209,3.855,.143),(s*.707,-.183,3.673,.141),(s*.571,-.122,3.437,.096)],n=28,sub=5)
        group('HushAi_Clothes',BODY@transform(s*.964,.026,4.601,1,-s*18,0))
        def sleeve(p,a,v):
            x,y,z=p
            d=.018*sin(5*a+z*2)+.016*cos(7*a-1.5*z)
            return (x+d*sin(a),y-d*cos(a),z+.013*cos(3*a))
        loft('Draped sleeve','Jersey',[(.006,.333,.335,0,0),(.086,.357,.362,0,0),(.52,.307,.325,0,0),(.79,.307,.318,-.021*s,0),(.948,.258,.266,-.046*s,0),(1.062,.137,.146,-.085*s,0),(1.101,.023,.062,-.127*s,0)],48,4,sleeve)
        loft('Hem • sleeve','Rib',[(-.009,.339,.343,0,0),(.006,.367,.374,0,0),(.111,.367,.372,0,0),(.122,.348,.356,0,0)],48,3,sleeve)
        group('HushAi_Clothes',BODY)
    group('HushAi_Accessories',BODY@transform(.804,-.204,3.885,24,-19,42))
    loft('Watch band','Band',[(-.071,.166,.17,0,0),(-.059,.179,.181,0,0),(.062,.179,.181,0,0),(.074,.166,.17,0,0)],32,2)
    for k,y,r,d in [('Steel',-.171,.132,.051),('Band',-.203,.119,.033),('Dial',-.228,.093,.015)]:
        ball('Chronograph • '+k,k,(0,y,0),(r,d,r),n=32)
    for i in range(12):
        a=i*pi/6
        cord('Dial index','Porcelain' if i%3==0 else 'Steel',[(sin(a)*r,-.241,cos(a)*r) for r in [.064,.079]],.0036,n=6,sub=1)
    ball('Winding crown','Steel',(.133,-.171,0),(.019,.024,.023),n=14,m=8)
    for x,z in [(.035,.048),(-.053,.02)]:cord('Hand','Porcelain',[(0,-.244,0),(x,-.245,z)],.005)
def trousers():
    group('HushAi_Clothes',BODY)
    for s in [-1,1]:
        rows=[(.702,.404,.344,.666,.044),(.792,.467,.427,.666,.025),(.863,.445,.413,.648,0),(1.018,.545,.511,.637,0),(1.14,.551,.507,.611,0),(1.241,.46,.449,.611,0),(1.421,.508,.468,.609,0),(1.742,.484,.448,.588,.018),(2.216,.505,.461,.549,.025),(2.74,.484,.464,.486,.025),(3.02,.449,.47,.457,.016),(3.166,.456,.484,.428,.008),(3.445,.463,.507,.391,.021),(3.734,.436,.498,.371,.012),(3.89,.368,.427,.345,.021)]
        def leg(u,v):
            a=u*2*pi;z,w,d,x,y=cubic(rows,v)
            f=min(1,max(0,(z-3.012)/.378));f=f*f*(3-2*f)
            k=sin(a);q=cos(a)
            # Quarter pattern easing into an unbroken half seat above the inseam
            angle=(a+pi/2)%(2*pi)
            nx=sin(min(angle*(2/3),pi))
            ny=-cos(min(angle*(2/3),pi))
            if angle>1.5*pi:ny=1-2*(angle-1.5*pi)/(.5*pi)
            px=(x+w*sp(k,.88))*(1-f)+(w+x)*nx*f
            py=y+d*((-sp(q,.88))*(1-f)+ny*f)
            z+=.071*sin(2*a+10*z+s)*G(z-1.156,.49)+.051*sin(3*a+s)*G(z-1.61,.42)
            ripple=.019*sin(5*a+z*2.4+s)+.046*G(z-1.65-.49*k,.116)-.046*G(z-1.788-.49*k,.108)+.022*sin(7*a-2*z)*G(z-2.39,.705)
            ripple+=.034*sin(8*a+z)*G(z-3.812,.33)-.051*G(z-3.145-.215*k,.061)*max(0,q)
            return (s*(px+ripple*k*(1-f)),py-ripple*q*(1-f),z)
        grid('Cut cargo • L' if s>0 else 'Cut cargo • R','Cargo',64,84,leg,flip=s<0)
        cord('Outseam','Seam',[leg(.25,i/84) for i in range(3,73)],.009,n=7,sub=1)
        cord('Pocket mouth','Cargo',[(s*x,y,z,w) for x,y,z,w in [(.544,-.385,3.871,.021),(.611,-.381,3.735,.039),(.732,-.344,3.562,.045),(.804,-.156,3.433,.015)]],n=10)
        def back(x,z):
            return (s*x,.021+.507*sqrt(1-(x/.853)**2)+.01,z)
        cord('Back patch pocket','Flap',[back(x,z) for x,z in [(.211,3.766),(.187,3.545),(.211,3.36),(.412,3.294),(.593,3.397),(.615,3.601),(.592,3.776)]],.015,sub=4)
        cord('Back welt','Flap',[back(x,3.752) for x in [.183,.271,.374,.461,.541,.609]],.032,n=10)
        group('HushAi_Clothes',BODY@transform(s*1.01,-.105,2.629,0,-s*7,s*68))
        patch('Bellows pouch','Flap',(0,0,0),(.699,.249,.918),.083)
        patch('Pocket flap','Cargo',(0,-.148,.339),(.72,.083,.277),.031,(-12,0,0))
        cord('Utility strap','Flap',[(0,-.087,-.364,.074),(.017,-.115,-.592,.074),(.041,-.215,-.938,.074)],depth=.245,axis=(0,-1,0),n=12,shape=.32)
        for edge in (-1,1):
            cord('Accordion gusset','Cargo',[(edge*.273,-.102,.341,.021),(edge*.297,-.116,.126,.032),(edge*.314,-.143,-.265,.037),(edge*.239,-.124,-.403,.019)],n=9)
        cord('Pleat','Cargo',[(0,-.109,.334,.049),(0,-.144,.013,.067),(.016,-.139,-.319,.065),(0,-.115,-.435,.037)],depth=.265,axis=(0,-1,0),shape=.36,n=12)
        cord('Flap topstitch','Seam',[(-.311,-.164,.407),(-.302,-.207,.264),(-.258,-.211,.233),(.253,-.211,.233),(.302,-.201,.265),(.31,-.17,.409)],.008,sub=3)
        for edge in (-1,1):
            for i in range(10):
                v=i*.052
                cord('Pocket stitch','Seam',[(edge*(.263+.032*sin(v*5)),-.152,.176-v),(edge*(.263+.032*sin(v*5+.091)),-.152,.152-v)],.0047,n=5,sub=1)
        patch('Tab' ,'Seam',(0,-.161,.161),(.136,.046,.119),.018)
        group('HushAi_Clothes',BODY)
    cord('Fly seam','Seam',[(.105,-.504,3.815),(.11,-.511,3.486),(.071,-.48,3.315),(0,-.446,3.266)],.009)
def shoes():
    for s in (-1,1):
        group('HushAi_Sneakers',transform(s*.665,-.01,0,0,0,23*s+6))
        def sole(p,a,v):
            x,y,z=p
            return (x*(1-.106*sin(3*y)),y,z+.075*G(y+1.124,.172)+.054*G(y+.09,.13)*(1-v))
        for name,k,l,h,w in [('Rubber tread','Tread',.004,.083,.448),('Foam midsole','Sole',.067,.229,.461),('Foxing','Trim',.212,.256,.446)]:
            loft(name,k,[(l,w-.032,.769,0,-.324),(l+.012,w,.798,0,-.324),(h-.012,w,.789,0,-.324),(h,w-.016,.763,0,-.324)],52,2,sole,.607)
        rows=[(-1.1,.05,.27),(-1.043,.261,.376),(-.878,.403,.443),(-.609,.433,.489),(-.411,.403,.602),(-.141,.374,.767),(.166,.375,.79),(.379,.305,.751),(.448,.113,.62)]
        def upper(u,v):
            a=2*pi*u;y,w,h=cubic(rows,v)
            return (w*sp(sin(a),.76),y,.19+(h-.19)*(.5+.5*sp(cos(a),.65)))
        grid('Leather upper','Leather',44,40,upper)
        for k,indices in [('Blue',(0,.291)),('Blue',(.749,1))]:
            def overlay(u,v):
                x,y,z=upper(u,indices[0]+(indices[1]-indices[0])*v)
                return (x*1.033,y-.012 if y<0 else y+.008,z+.011)
            grid('Heel and toe panels',k,44,12,overlay,True,False)
        for i in range(9):
            a=pi*(i-4)*.13
            y=-.327-.795*sp(cos(a),.607);x=.462*sp(sin(a),.607)*(1-.106*sin(3*y))
            cord('Tread notch','Trim',[(x,y,.038),(x*.999,y,.116)],.011,n=6)
        for side in (-1,1):
            cord('Heel yoke','Trim',[upper((.25 if side==1 else .75)+side*.012,v) for v in [.54,.59,.64,.69,.74,.79,.84,.89]],.014,n=7)
            cord('Quarter piping','Trim',[upper((.158 if side==1 else .842),v) for v in [.33,.399,.47,.53,.59,.64,.71,.78,.83]],.016,n=7)
            cord('Eyestay','Trim',[(side*.259,-.704,.435,.036),(side*.252,-.499,.541,.049),(side*.225,-.256,.682,.04)],axis=(side*.45,0,1),depth=.49)
            for j in range(4):
                ball('Eyelet','Trim',(side*.214,-.711+.112*j,.456+.058*j),(.042,.04,.021),(30,0,0),n=12,m=7)
        ball('Tongue' ,'Blue',(0,-.455,.551),(.221,.303,.081),(32,0,0))
        for b in [-1,1]:
            cord('Quarter overlay','Blue',[(b*.421,-.624,.234,.076),(b*.413,-.519,.361,.066),(b*.301,-.434,.524,.084),(b*.215,-.328,.631,.066)],depth=.3,axis=(b,-.1,.53),n=12)
            for j in range(4):
                y=-.711+.112*j;z=.5+.058*j
                cord('Cross lace','Leather',[(b*.213,y,z-.047),(b*.091,y+.035,z+.019),(-b*.106,y+.076,z+.048),(-b*.209,y+.095,z+.017)],.022,sub=4)
            cord('Bow','Leather',[(0,-.494,.693),(b*.173,-.529,.769),(b*.301,-.563,.737),(b*.269,-.591,.652),(b*.106,-.546,.676),(0,-.494,.693)],.02,sub=5)
            cord('Lace tips','Leather',[(0,-.494,.696),(b*.124,-.57,.665),(b*.171,-.695,.565)],.018)
        ball('Knot','Leather',(0,-.498,.698),(.057,.047,.046))
def cat_y(x,z):
    h=(z-1.807)/.496
    return -.112-.503*sqrt(max(.0001,1-h*h-(x/(.585*(1-.071*h)))**2))+.034*G(abs(x)-.25,.15)*G(z-1.833,.12)-.044*G(x,.193)*G(z-1.68,.114)
def cat():
    global T
    group('XiaoYi_Cat',CAT)
    loft('Seated kitten','Cream',[(.072,.261,.314,.077,.146),(.185,.39,.389,.085,.15),(.505,.471,.43,.084,.158),(.766,.424,.411,.031,.079),(1.059,.384,.379,0,-.036),(1.351,.258,.267,0,-.013),(1.516,.351,.332,0,-.02)],44,4)
    for s in [-1,1]:
        ball('Haunch','Cream',(s*.321+.085,.099,.407),(.289,.339,.364),(11,-s*15,0))
        cord('Foreleg','Cream',[(s*.139,-.104,1.193,.085),(s*.189,-.229,.98,.155),(s*.204,-.292,.829,.162),(s*.166,-.367,.474,.123),(s*.152,-.436,.146,.106)],n=28,sub=6)
        ball('Front paw','Cream',(s*.15,-.487,.098),(.141,.181,.099))
        for i in [-1,0,1]:ball('Toe','Cream',(s*.15+i*.074,-.613,.08),(.061,.081,.078),n=16,m=10)
    cord('Curled tail' ,'Cream',[(.182,.373,.302,.106),(.636,.471,.231,.117),(.895,.283,.176,.109),(.906,-.126,.118,.103),(.679,-.443,.112,.108),(.436,-.525,.113,.114)],n=20,sub=7)
    ball('Tail tip','Cream',(.436,-.525,.113),(.114,.113,.113))
    T=CAT@transform(0,0,1.8,-3,-4,-5)@transform(0,0,-1.8)
    def surface(u,v):
        a=2*pi*u;h=sin((v-.5)*(pi-.002));z=1.807+.496*h
        x=.585*sqrt(1-h*h)*sin(a)*(1-.071*h)
        return (x,cat_y(x,z) if cos(a)>0 else -.112-.503*sqrt(1-h*h)*cos(a),z)
    grid('XiaoYi • face','Cream',102,60,surface,shade=lambda p,u,v:blush(p,True))
    for s in [-1,1]:
        # Closed ear profile: convex shell, raised rim and a concave pink bowl.
        def ear(u,v):
            a=2*pi*u
            rx,d=cubic([(.001,.102),(.76,.075),(1,0),(.922,-.088),(.733,-.122),(.612,-.109),(.39,-.066),(.002,-.049)],v)
            h=rx*cos(a)
            return (s*(.398+.163*h+rx*.221*sin(a)*(1-.389*h)),-.096+d+.056*h,2.217+.302*h)
        pinna=grid('Recessed pinna','Cream',40,28,ear,flip=s>0)
        pinna.data.materials.append(materials['Peach'])
        for poly in pinna.data.polygons:
            if 16*40<=poly.index<28*40:poly.material_index=1
        for i in range(3):
            cord('Ear down','Cream',[(s*.292,-.191,2.167-.038*i,.037),(s*.361,-.221,2.208-.043*i,.023),(s*.435,-.215,2.237-.06*i,.001)],n=8)
        for i in range(3):
            cord('Cheek tuft','Cream',[(s*.393,-.275,1.818-.058*i,.083),(s*.502,-.21,1.79-.071*i,.075),(s*(.599-i*.011),-.177,1.819-.093*i,.001)],depth=1.46,axis=(0,-1,0),n=12)
        eye(s,True)
        for j in range(3):
            cord('Whisker','Whisker',[(s*.259,-.558,1.67-j*.024,.006),(s*.502,-.549,1.733-.064*j,.005),(s*.795,-.479,1.735-.111*j,.001)],sub=6,n=6)
        cord('Muzzle smile','Lip',[(0,-.645,1.647,.007),(s*.05,-.611,1.608,.006),(s*.102,-.584,1.608,.001)],sub=4)
    ball('Rose nose','Rose',(0,-.656,1.701),(.053,.036,.033))
    cord('Philtrum','Lip',[(0,-.661,1.695),(0,-.645,1.647)],.005)
def build(version):
    if version in ['v1','v2'] and Path(__file__).parent.name=='scripts':
        import runpy
        base=runpy.run_path(str(ROOT/version/'build_model.py'))
        stats=base['build'](version)
        globals().update({k:base['build'].__globals__[k] for k in ['materials','collections']})
        return stats
    global VAR,materials,collections,HEAD,BODY,CAT,locks,strands,LINES
    VAR=int(version[-1]);locks=strands=0;LINES=[0,1,4,6][VAR]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    materials={k:material(k) for k in palette}
    collections={}
    for k in ('HushAi_Hair','HushAi_Head','HushAi_Eyes','HushAi_Accessories','HushAi_Clothes','HushAi_Sneakers','XiaoYi_Cat'):
        c=collections[k]=bpy.data.collections.new(k);bpy.context.scene.collection.children.link(c)
    HEAD=transform(.118,-.028,7.28,0,5,6)@transform(0,0,-7.28)
    BODY=transform(0,0,0,0,0,-5);CAT=transform(2.117,-.045,0,0,0,-9)
    head();hair();torso();trousers();shoes();cat()
    for obj in bpy.context.scene.objects:
        obj['part']=obj.users_collection[0].name
    stats={'version':version,'locks':locks,'strands':strands,'collections':{}}
    for k,c in collections.items():
        stats['collections'][k]={'triangles':sum(len(o.data.loop_triangles) for o in c.objects),'objects':len(c.objects)}
    for k in ('triangles','objects'):stats[k]=sum(v[k] for v in stats['collections'].values())
    (ROOT/version/'stats.json').write_text(json.dumps(stats,indent=2))
    print('MODEL',stats,flush=True)
    return stats
if __name__=='__main__':
    opt=options();build(opt.version)
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/opt.version/'sculpt.blend'),compress=True)
