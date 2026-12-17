import bpy as b,math,random
from mathutils import Vector
from pathlib import Path
from math import pi,sin,cos
b.ops.wm.read_factory_settings(use_empty=True)
s=b.context.scene
s.render.engine='BLENDER_WORKBENCH'
s.render.resolution_x=s.render.resolution_y=1080
s.render.resolution_percentage=100
s.render.fps=24
s.frame_end=288
s.display.render_aa='8'
sh=s.display.shading
sh.light='STUDIO'
sh.color_type='MATERIAL'
sh.show_cavity=True
sh.cavity_type='WORLD'
sh.cavity_ridge_factor=.44
sh.cavity_valley_factor=1.65
sh.show_shadows=True
sh.shadow_intensity=.16
s.view_settings.view_transform='Standard'
s.view_settings.exposure=.74
def mat(h):
 m=b.data.materials.new(h);m.diffuse_color=[(v/255)**2.2 for v in bytes.fromhex(h)]+[1];return m
fur,honey,cream,ink,rose,red,green,mint,gold,oak,paper,orange,sky,blue=[mat(h) for h in 'bc7542 f4bc7a fff0d4 301c1a ec9378 b3321e 11453e 93c5ae ffc254 d58d4f e9b574 ff6007 467b80 223f50'.split()]
parent=None
def done(n,m):
 o=b.context.object;o.name=n;o.data.materials.append(m);o.parent=parent;return o
def ball(n,p,d,m):
 b.ops.mesh.primitive_uv_sphere_add(segments=40,ring_count=24,location=p)
 o=done(n,m);o.scale=d
 for f in o.data.polygons:f.use_smooth=True
 return o
def box(n,p,d,m,r=.025):
 b.ops.mesh.primitive_cube_add(size=1,location=p)
 o=done(n,m);o.dimensions=d;b.ops.object.transform_apply(location=False,rotation=False,scale=True)
 if r:
  mod=o.modifiers.new('Soft edges','BEVEL');mod.width=r;mod.segments=4
 return o
def cyl(n,p,r,h,m):
 b.ops.mesh.primitive_cylinder_add(vertices=48,radius=r,depth=h,location=p)
 o=done(n,m);q=o.modifiers.new('Bevel','BEVEL');q.width=min(.023,h*.2);q.segments=3;return o
def key(o,f):o.keyframe_insert('location',frame=f);o.keyframe_insert('rotation_euler',frame=f)
def group(n,p):
 b.ops.object.empty_add(location=p);return b.context.object
peach=mat('f6b59a');plum=mat('7d3540');dark=mat('102c2c');ivory=mat('fff9ed')
def parcel(x,y,z,w,start=0,stop=False):
 global parent
 parent=g=group('Order',(x,y,z))
 h=.72*w
 box('Kraft',(0,0,h/2),(w,.83*w,h),oak,.019)
 box('Packing tape',(0,0,h/2),(.17*w,.835*w,h+.008),orange,.007)
 box('Postage',(-.252*w,-.421*w,h*.56),(.29*w,.012,.242*w),ivory,.004)
 for i in range(9):
  box('Barcode',((-.363+i*.027)*w,-.431*w,h*.59),((.009 if i%3 else .019)*w,.009,.108*w),ink,0)
 box('Line',(-.25*w,-.431*w,h*.45),(.22*w,.009,.014*w),ink,0)
 if start:
  for f,a in [(1,0),(start,0),(start+4,1.04),(start+7,1)]:
   g.scale=(a,a,a);g.keyframe_insert('scale',frame=f)
 if stop:
  g.scale=(1,)*3;g.keyframe_insert('scale',frame=192);g.scale=(0,)*3;g.keyframe_insert('scale',frame=193)
 parent=None
# Dining nook
box('Wall',(0,3,4),(30,.2,20),peach)
box('Oak floor',(0,0,-.12),(50,50,.2),honey)
box('Panelling',(0,2.82,.89),(28,.2,1.78),green)
for i in range(-19,20):box('Trim',(i*.37,2.68,.9),(.048,.1,1.78),green)
box('Rail',(0,2.65,1.77),(22,.22,.105),mint)
for x in [-2.28,2.28]:
 box('Art frame',(x,2.8,3.37),(1.44,.1,1.95),ink)
 box('Art paper',(x,2.728,3.37),(1.32,.06,1.82),cream)
 ball('Sun',(x,2.674,3.62),(.47,.035,.47),orange if x<0 else gold)
 for i in range(3):box('Sea',(x,2.64,3.12-i*.155),(1.04,.035,.115),[green,mint,sky][i])
for sign in [-1,1]:
 x=2.35*sign
 box('Chair seat',(x,0,.81),(.98,1.07,.16),plum,.075)
 box('Chair back',(x+.45*sign,0,1.6),(.145,1.09,1.72),plum,.071)
 for i in [-.37,.37]:
  for j in [-.41,.41]:box('Chair leg',(x+i,j,.4),(.09,.09,.84),ink)
for x in [-1.75,1.75]:
 for y in [-.9,.9]:box('Table leg',(x,y,.69),(.16,.16,1.38),fur)
box('Table',(0,0,1.4),(4.58,2.72,.2),fur,.085)
box('Tabletop',(0,0,1.49),(4.62,2.76,.11),paper,.055)
box('Runner',(0,0,1.55),(1.02,2.75,.024),green)
for x in [-.42,.42]:box('Thread',(x,0,1.564),(.03,2.74,.005),cream,0)
for side in [-1,1]:
 x=3.6*side
 cyl('Plant pot',(x,1.65,.53),.49,1.08,orange)
 for j in range(-3,4):
  ball('Foliage',(x+j*.17,1.64+.1*cos(j),1.58+.28*cos(j)),(.175,.225,.99),[green,mint,dark][j%3]).rotation_euler.y=j*.29
parcel(0,0,1.568,1.04,0,True)
for k in range(3):
 for i,(x,y) in enumerate([(-1,0),(1,0),(0,1),(0,-1),(-1,1),(1,1),(-1,-1),(1,-1),(0,0)]):
  if (not k and i==8) or (k==2 and i in [1,3,6,7]):continue
  parcel(x*1.18,y*.89,1.568+k*.75,1.04,45+k*18+i*2,True)
# Stock shelves
box('Unit floor',(35,0,-.1),(25,24,.2),sky)
box('Unit back',(35,2.5,3),(16,.2,9),dark)
for x in [-2.48,0,2.48]:
 for y in [-.63,1.62]:box('Shelf support',(35+x,y,1.98),(.1,.1,3.96),mint)
for k in range(4):
 box('Shelf',(35,.5,.22+k*.98),(5.15,2.44,.095),cream)
 for j in [-1.82,-.62,.62,1.82]:
  parcel(35+j,.02,.27+k*.98,1.05)
for x in [31.98,38.02]:
 box('Orange rail',(x,-1.35,2.5),(.31,.32,5.1),orange)
 box('Wall',(x+(-3 if x<35 else 3),-1.35,2.5),(5.9,.21,5.2),green)
for i in range(12):box('Shutter',(35,-1.35,4.29+i*.177),(5.86,.2,.175),orange,.02)
# Candlelit supper
parent=meal=group('Dinner for two',(0,0,0))
meal.scale=(0,)*3;meal.keyframe_insert('scale',frame=192);meal.scale=(1,)*3;meal.keyframe_insert('scale',frame=193)
for side in [-1,1]:
 x=1.38*side
 cyl('Mat',(x,0,1.56),.79,.02,plum)
 cyl('Plate',(x,0,1.603),.635,.075,ivory)
 cyl('Rim',(x,0,1.65),.534,.023,gold)
 cyl('Pizza',(x,0,1.7),.495,.098,oak)
 cyl('Cheese',(x,0,1.75),.445,.023,honey)
 for j in range(8):
  a=j*2*pi/8
  cyl('Tomato',(x+.31*cos(a),.31*sin(a),1.78),.084,.024,red)
  ball('Basil',(x+.195*sin(a),.195*cos(a),1.78),(.047,.088,.02),green).rotation_euler.z=a
 for y in [-.92,.92]:
  box('Cutlery',(x,y,1.583),(.83,.073,.046),cream)
  if y*side>0:
   for j in [-1,0,1]:box('Fork',(x-side*.52,y+j*.06,1.586),(.33,.024,.036),cream)
 x=.732*side
 cyl('Stem',(x,.85,1.755),.031,.38,ivory);cyl('Foot',(x,.85,1.588),.151,.04,ivory)
 ball('Goblet',(x,.85,2.027),(.198,.198,.244),plum)
for y,h in [(-.5,.68),(.12,1.08),(.7,.82)]:
 cyl('Brass',(0,y,1.65),.167,.16,gold)
 cyl('Wax',(0,y,1.72+h/2),.094,h,ivory)
 flame=ball('Flame',(0,y,1.82+h),(.059,.059,.144),gold)
 for f in range(193,299,7):flame.rotation_euler.y=.23*sin(f+y);key(flame,f)
parent=None
b.ops.object.camera_add();cam=s.camera=b.context.object;cam.data.type='ORTHO'
for f,x,y,z,tx,tz,w in [(1,-3,-9,5,0,2.32,3.28),(44,-1,-9,5.6,0,2.32,4.45),(95,1,-9,5.5,0,2.98,7.5),(120,2,-9,5.4,0,2.95,7.78),(121,33,-10,4,35,2.65,7.8),(192,35.65,-10,3.1,35,2.64,7.13),(193,-2,-8,8,0,2.42,7.55),(288,1,-7,10,0,2.36,6.56)]:
 cam.location=(x,y,z);cam.rotation_euler=(Vector((tx,0,tz))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.ortho_scale=w;key(cam,f);cam.data.keyframe_insert('ortho_scale',frame=f)
s.render.filepath='//frames/'
s.frame_set(1)
for a in b.context.screen.areas:
 if a.type=='VIEW_3D':a.spaces.active.region_3d.view_perspective='CAMERA';a.spaces.active.overlay.show_overlays=False
b.ops.wm.save_as_mainfile(filepath=str(Path(__file__).resolve().parent/'Dinner for Two.blend'))
