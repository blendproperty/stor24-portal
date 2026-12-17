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
s.render.fps=12;s.frame_end=204
s.display.render_aa='8'
s.view_settings.exposure=.93
walnut=mat('713925');brass=mat('eab767');teal=mat('255057');berry=mat('a94950');lilac=mat('b485ce');hair=mat('291c23');skin=mat('99543a');blush=mat('efaaa4')
def rod(p,q,r,m):
 v=Vector(q)-Vector(p);o=cyl('Detail',(Vector(p)+Vector(q))/2,r,v.length,m);o.rotation_euler=v.to_track_quat('Z','Y').to_euler();return o
def move(o,poses):
 for f,p in poses:o.location=p;key(o,f)
# A single walnut upright travels through three rooms.
parent=piano=group('Sunday upright',(0,0,0))
move(piano,[(1,(0,0,0)),(96,(0,0,0)),(97,(25,0,0)),(144,(25,0,0)),(145,(50,0,0))])
box('Cabinet',(0,.28,1.59),(4.52,.91,3.04),walnut,.055)
box('Soundboard',(0,-.198,1.03),(4.14,.079,1.52),fur)
box('Fallboard',(0,-.247,2.57),(4.25,.18,.92),fur,.055)
for z in [2.19,2.94]:box('Inlay',(0,-.344,z),(4.11,.02,.025),brass)
for x in [-2.17,2.17]:
 box('Pillar',(x,-.642,.92),(.19,.22,1.8),walnut)
 box('Cheek',(x,-.568,1.94),(.16,.81,.32),walnut)
 box('Foot',(x,-.34,.144),(.23,1.42,.205),walnut)
 for z in [.34,1.6]:box('Collar',(x,-.642,z),(.208,.25,.091),brass)
for z,w,d,y in [(3.16,4.68,1.19,.218),(1.823,4.6,1.66,-.09),(.18,4.57,1,.18)]:
 box('Moulding',(0,y,z),(w,d,.136),walnut,.038)
 box('Gold trim',(0,y-d/2,z),(w-.08,.012,.018),brass)
for x in [-.19,0,.19]:box('Pedal',(x,-.46,.15),(.104,.55,.077),brass,.036)
notes=[(0,16),(.5,18),(1,20),(1.75,19),(2.25,18),(3,16),(3.5,15)]
for j in range(42):
 x=(j-20.5)*.098
 o=box('Ivory key',(x,-.644,1.96),(.094,.69,.12),ivory,.007)
 for t,k in notes:
  if j==k:
   for start in [0,12]:
    f=round((t+start)*12)+1
    for a,h in [(-1,0),(0,-.049),(3,-.049),(4,0)]:o.location.z=1.96+h;o.keyframe_insert('location',frame=f+a)
 if j%7 in (0,1,3,4,5):box('Ebony',(x+.049,-.5,2.061),(.058,.396,.091),ink,.008)
box('Music rack',(0,-.401,2.28),(1.85,.17,.07),walnut)
for x in [-.375,.375]:
 box('Sheet',(x,-.401,2.69),(.742,.031,.78),cream)
 for j in range(3):
  for k in range(5):box('Staff',(x,-.419,2.47+j*.207+k*.022),(.605,.005,.006),walnut,0)
  for k in range(5):
   a=x-.247+k*.113;z=2.48+j*.207+.022*((j+k*3)%4)
   ball('Note',(a,-.43,z),(.024,.008,.019),ink)
   box('Stem',(a+.019,-.43,z+.043),(.008,.005,.085),ink,0)
for x in [-.74,.74]:
 for y in [-1.99,-1.45]:box('Leg',(x,y,.52),(.117,.117,1.04),walnut)
box('Bench',(0,-1.72,1.025),(1.78,.78,.18),walnut)
box('Velvet seat',(0,-1.72,1.16),(1.83,.84,.23),berry,.109)
parent=None
def room(x,m):
 box('Plaster',(x,1.97,4),(21,.19,15),m)
 box('Floor',(x,0,-.109),(21,24,.218),paper)
 box('Skirting',(x,1.8,.16),(20,.2,.32),cream)
 for j in [-1,1]:
  a=x+j*3.47
  box('Window',(a,1.8,3.19),(1.78,.19,4.48),cream)
  for k in [-1,1]:
   for z in [2.17,4.22]:box('Light',(a+.402*k,1.68,z),(.723,.08,1.952),gold if x==0 else mint)
  box('Sill',(a,1.55,.976),(2.15,.5,.16),ivory)
  for i in range(4):box('Curtain',(a+j*(.6+i*.18),1.36,2.98),(.294,.29,5.6),berry if not x else green,.13)
 for w,c,z in [(3.44,berry,.012),(3.31,cream,.024),(3.23,teal,.032)]:ball('Woven rug',(x,-1.16,z),(w,2.45,.021),c)
room(0,teal);room(50,peach)
for x in [0,50]:
 parent=v=group('Sunday flowers',(x+1.54,.08,3.24))
 if not x:move(v,[(48,(1.54,.08,3.24)),(49,(1.54,.08,-5))])
 ball('Vase',(0,0,.28),(.245,.245,.32),mint)
 cyl('Neck',(0,0,.566),.11,.26,mint)
 for j in [-1,0,1]:
  a=j*.244;z=1.08+.15*cos(3*j)
  rod((0,0,.617),(a,0,z),.023,green)
  for k in range(6):ball('Petal',(a+.101*cos(k*pi/3),-.023,z+.101*sin(k*pi/3)),(.082,.038,.082),cream)
  ball('Centre',(a,-.064,z),(.076,.044,.076),gold)
 parent=None
parent=pack=group('Moving day',(0,0,-9));move(pack,[(48,(0,0,-9)),(49,(0,0,0)),(96,(0,0,0)),(97,(25,0,0))])
for x,y,z in [(-2.71,-1.51,0),(-2.71,-1.51,1.1),(2.64,-1.71,0),(2.81,-.19,0),(2.81,-.19,1.1)]:
 box('Moving carton',(x,y,z+.55),(1.31,1.18,1.1),oak)
 box('Tape',(x,y,z+.55),(.22,1.19,1.112),paper)
 box('Handhold',(x,y-.603,z+.83),(.38,.025,.087),ink,.035)
parent=None
box('Unit',(25,2,2),(18,.2,10),dark)
box('Floor',(25,0,-.11),(22,24,.22),sky)
for x in [21.3,28.7]:
 box('Guide',(x,-2.6,3),(.25,.3,6),orange)
 box('Wall',(x+(3 if x>25 else -3),-2.58,3),(5.92,.17,6),green)
for j in range(17):box('Door',(25,-2.61,4.24+j*.155),(7.3,.15,.151),orange)
# Child pianist, viewed from behind
parent=group('Granddaughter',(50,-1.69,1.27))
ball('Dress',(0,0,.49),(.449,.33,.598),lilac)
ball('Skirt',(0,0,.133),(.61,.494,.201),lilac)
for side in [-1,1]:
 a=side*.365
 ball('Sleeve',(a,.05,.76),(.189,.21,.21),blush)
 rod((a,.07,.784),(a*1.33,.383,.54),.089,skin)
 rod((a*1.33,.383,.54),(a,.862,.814),.084,skin)
 hand=ball('Hand',(a,.877,.815),(.129,.154,.091),skin)
 for t,k in notes:
  if (k-18)*side>=0:
   f=145+round(t*12)
   for off,z in [(-1,.834),(0,.791),(3,.832)]:hand.location.z=z;hand.keyframe_insert('location',frame=f+off)
 rod((a*.73,.14,.119),(a*.73,.599,.093),.137,skin)
 rod((a*.73,.599,.093),(a*.73,.707,-.63),.105,skin)
 ball('Shoe',(a*.73,.804,-.671),(.134,.224,.117),berry)
ball('Neck',(0,0,1),(.19,.19,.216),skin)
kid=parent;parent=group('Listening',(0,0,0));parent.parent=kid
for f,rot in [(145,-.043),(157,.026),(171,-.034),(183,.03),(204,0)]:parent.rotation_euler.y=rot;key(parent,f)
ball('Head',(0,.04,1.417),(.47,.46,.509),skin)
ball('Curls',(0,-.071,1.51),(.525,.504,.536),hair)
for j in range(12):
 a=j*pi/6;ball('Curl',(.414*cos(a),-.05+.37*sin(a),1.437+.082*sin(a)),(.137,.151,.17),hair)
for side in [-1,1]:
 x=.429*side
 ball('Puff',(x,-.14,1.866),(.308,.291,.304),hair)
 for j in range(8):ball('Curl',(x+.233*cos(j*pi/4),-.194,1.866+.223*sin(j*pi/4)),(.106,.137,.12),hair)
 for j in [-1,1]:ball('Ribbon',(x+.088*j,-.431,1.799),(.11,.045,.084),gold)
 ball('Knot',(x,-.471,1.8),(.05,.035,.057),orange)
parent=None
b.ops.object.camera_add();cam=s.camera=b.context.object;cam.data.type='ORTHO'
for f,x,y,z,tx,tz,w in [(1,-3,-7,6,0,2.54,3.7),(48,-1,-9,5,0,2.58,5.84),(49,-1,-9,5,0,2.58,5.84),(96,2,-10,4,0,2.46,8.68),(97,24,-11,3,25,2.54,9.15),(144,25.5,-10,3,25,2.45,7.98),(145,54,-8,6,50,2.44,5.17),(204,50,-10,4.6,50,2.56,6.82)]:
 cam.location=(x,y,z);cam.rotation_euler=(Vector((tx,-.55,tz))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.ortho_scale=w;key(cam,f);cam.data.keyframe_insert('ortho_scale',frame=f)
s.render.filepath='//frames/'
s.frame_set(1)
for a in b.context.screen.areas:
 if a.type=='VIEW_3D':a.spaces.active.region_3d.view_perspective='CAMERA';a.spaces.active.overlay.show_overlays=False
b.ops.wm.save_as_mainfile(filepath=str(Path(__file__).resolve().parent/'Sundays.blend'))

