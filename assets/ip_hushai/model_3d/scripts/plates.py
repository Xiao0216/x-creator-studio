"""Compose review plates from Cycles PNGs, without retouching any sculpt."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont,ImageOps
import json,shutil
root=Path(__file__).resolve().parent.parent
out=root/'renders';out.mkdir(exist_ok=True)
paper='#F3F1EA';ink='#14283E';muted='#526479';blue='#1D55AE'
brand=Image.open(root/'scripts/watermark_x.png').convert('RGBA')
def stamp(im,w,x,y):
    b=brand.resize((w,round(brand.height*w/brand.width)),Image.Resampling.LANCZOS)
    im.paste(b,(x,y),b)
def font(pt,weight='reg'):
    n={'reg':'Arial','bold':'Arial Bold','cn':'Arial Unicode'}[weight]
    return ImageFont.truetype('/System/Library/Fonts/Supplemental/'+n+'.ttf',pt)
def label(im,pos,s,size=25,c=ink,weight='bold',anchor='lt'):
    ImageDraw.Draw(im).text(pos,s,font=font(size,weight),fill=c,anchor=anchor)
def read(v,key):return Image.open(root/v/(key+'.png')).convert('RGB')
def fit(im,w,h):return ImageOps.fit(im,(w,h),Image.Resampling.LANCZOS)
def doc(w,h,title,note):
    im=Image.new('RGB',(w,h),paper)
    label(im,(44,33),title,42)
    label(im,(44,94),note,22,muted,'reg')
    stamp(im,258,w-305,47)
    return im
for key in ('color','clay','pastel'):
    im=read('v3',key+'_hero')
    assert im.size==(1080,1440)
    stamp(im,218,26,26)
    im.save(out/('v3_'+key+'_hero.png'))
for v in ['v1','v2','v3']:
    for mode in (['color','clay'] if v=='v3' else ['color']):
        images=[read(v,mode+'_'+k) for k in ['front','side','back']]
        w,h=images[0].size
        plate=Image.new('RGB',(w*3+4,h+round(w*.124)),paper)
        for i,(img,tag) in enumerate(zip(images,['FRONT','LEFT PROFILE','BACK'])):
            x=i*(w+2);plate.paste(img,(x,0))
            label(plate,(x+round(w*.051),h+round(w*.061)),f'0{i+1}    {tag}',round(w*.035),ink,'bold','lm')
        stamp(plate,round(w*.402),round(w*2.55),h+round(w*.024))
        file=root/v/('turnaround_'+mode+'.png')
        plate.save(file)
        if v=='v3':shutil.copyfile(file,out/('v3_'+file.name))
details=doc(2104,2633,'Hush-Ai   +   XiaoYi     /     V3','DETAIL STUDIES      •      PAINTED VINYL      /      06 VIEWS')
for i,(key,title) in enumerate([('face','Lids & amber irises'),('hair','Crown & fringe'),('pair','Earbud & wristwatch'),('cargo','Bellows pocket'),('shoe','Laces & sole'),('cat','XiaoYi')]):
    x=44+i%2*1016;y=144+i//2*826
    if key=='pair':
        for j,k in enumerate(['ear','watch']):details.paste(fit(read('v3',k),498,760),(x+j*502,y))
    else:details.paste(read('v3',key),(x,y))
    label(details,(x,y+778),f'0{i+1}   /   {title}',27)
details.save(out/'v3_detail_sheet.png')
evo=doc(2016,2010,'Hush-Ai   +   XiaoYi     /     V1   →   V2   →   V3','SCULPT REVIEW      /      SILHOUETTE      ·      FACE      ·      EYE')
for i,v in enumerate(['v1','v2','v3']):
    x=44+648*i;stat=json.loads((root/v/'stats.json').read_text())
    label(evo,(x,151),v.upper(),38,blue)
    label(evo,(x+82,158),f"{stat['locks']} locks    /    {stat['strands']} strands",25,muted,'reg')
    hero=read(v,'color_hero')
    face=read(v,'face')
    evo.paste(fit(hero,632,845),(x,212))
    evo.paste(fit(face,632,480),(x,1068))
    w,h=face.size
    crop=face.crop((int(.431*w),int(.423*h),int(.872*w),int(.728*h)))
    evo.paste(fit(crop,632,324),(x,1559))
    label(evo,(x,1912),f"{stat['triangles']:,}  triangles",27)
    label(evo,(x,1954),['Initial volumes','Lid and fold pass','Glaze and edge refinement'][i],22,muted,'reg')
evo.save(out/'v1_v2_v3_evolution.png')
for f in sorted(out.glob('*.png')):
    with Image.open(f) as im:
        print(f.name,im.size);im.load();im.thumbnail((920,820));im.save(root/'v3/proof'/(f.stem+'.jpg'),quality=92)
