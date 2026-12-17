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
def thread(pts,m,r=.012):
 c=b.data.curves.new('Cord','CURVE');c.dimensions='3D';c.bevel_depth=r;c.bevel_resolution=3
 sp=c.splines.new('POLY');sp.points.add(len(pts)-1)
 for q,v in zip(sp.points,pts):q.co=(*v,1)
 o=b.data.objects.new('Cord',c);s.collection.objects.link(o);o.parent=parent;c.materials.append(m)
def group(n,p):
 b.ops.object.empty_add(location=p);o=b.context.object;o.name=n;o.parent=parent;return o
def key(o,f):o.keyframe_insert('location',frame=f);o.keyframe_insert('rotation_euler',frame=f)
def heart(x,y,z,size):
 pts=[(x+size*sin(i*pi/32)**3,y,z+size*(13*cos(i*pi/32)-5*cos(i*pi/16)-2*cos(3*i*pi/32)-cos(i*pi/8))/16) for i in range(64)]
 mesh=b.data.meshes.new('Applique');mesh.from_pydata(pts,[],[list(range(64))]);o=b.data.objects.new('Heart',mesh);s.collection.objects.link(o);o.parent=parent;mesh.materials.append(red)
 for a in range(0,64,4):thread([(x+(u-x)*.79,v-.006,z+(w-z)*.79) for u,v,w in pts[a:a+3]],cream,.004)
bear=group('Pip',(0,0,.105));parent=bear
ball('Tummy',(0,0,.82),(.7,.51,.83),fur)
ball('Bib',(0,-.36,.77),(.5,.19,.55),honey)
heart(0,-.56,.8,.205)
for side in [-1,1]:
 x=.56*side
 ball('Paw',(x,-.47,.39),(.39,.46,.39),fur)
 ball('Sole',(x,-.865,.38),(.276,.085,.25),honey)
 for j in [-1,0,1]:ball('Toe',(x+j*.115,-.934,.46-abs(j)*.03),(.038,.024,.05),fur)
 ball('Arm',(.685*side,-.1,.945),(.245,.29,.51),fur).rotation_euler.y=-side*.42
ball('Scarf',(0,0,1.36),(.655,.55,.17),green)
ball('Knot',(.4,-.47,1.32),(.15,.13,.14),green)
ball('Scarf end',(.48,-.49,1.115),(.106,.067,.24),green).rotation_euler.y=-.35
head=group('Head',(0,0,1.97));parent=head
ball('Face',(0,0,0),(.872,.68,.797),fur)
for side in [-1,1]:
 x=.69*side
 ball('Ear',(x,0,.565),(.355,.232,.36),fur)
 ball('Inner ear',(x,-.177,.565),(.229,.081,.234),rose)
 x=.351*side
 ball('Eye',(x,-.633,.04),(.088,.071,.102),ink)
 ball('Glint',(x-.023,-.7,.077),(.023,.01,.023),cream)
 ball('Blush',(side*.535,-.52,-.125),(.118,.04,.062),rose).rotation_euler.z=side*.53
ball('Muzzle',(0,-.624,-.226),(.367,.17,.27),honey)
ball('Nose',(0,-.803,-.126),(.143,.073,.085),ink)
thread([(0,-.8,-.14),(0,-.799,-.288)],ink,.014)
for side in [-1,1]:thread([(side*.17*t/12,-.794+.031*(t/12)**2,-.288-.041*sin(t*pi/12)+.03*t/12) for t in range(13)],ink,.013)
for i in range(6):
 a=.32+.096*i;thread([(0,-.689*cos(t),.8*sin(t)) for t in [a,a+.048]],honey,.009)
for f,a in [(1,-.13),(90,.045),(173,-.1),(193,.11),(288,-.08)]:head.rotation_euler.y=a;key(head,f)
parent=None
key(bear,192);bear.location=(20,0,.36);key(bear,193)
# Nursery
for i in range(-24,5):box('Floorboard',(0,i*.76,-.08),(32,.758,.16),paper,.012)
box('Wall',(0,3,4),(16,.2,8),sky)
box('Skirting',(0,2.84,.19),(16,.18,.38),cream)
for i in range(-8,9):
 for j in range(6):
  x=i*.85+j%2*.42;z=.93+j*.85
  for a in [0,pi/2]:ball('Sparkle',(x,2.887,z),(.036,.024,.126),gold if i%3==0 else mint).rotation_euler.y=a
for r,z,m in [(3,.03,green),(2.91,.05,mint),(2.74,.062,cream),(2.67,.075,mint)]:ball('Rug',(0,0,z),(r,r,.031),m)
for x in [1.62,4.44]:
 for y in [.4,2.42]:box('Cot leg',(x,y,1.076),(.155,.155,2.15),cream,.06)
for y in [.4,2.42]:
 for z in [.54,2.04]:box('Cot rail',(3.03,y,z),(2.95,.145,.17),cream)
 for i in range(10):box('Spindle',(1.84+i*.26,y,1.3),(.071,.08,1.4),cream)
box('Mattress',(3.04,1.41,.76),(2.74,1.95,.36),rose,.14)
for i in range(5):box('Storybook',(-2.24,1,.16+i*.227),(1.32,1,.21),[red,gold,green,cream,orange][i],.055).rotation_euler.z=.13*sin(7*i)
ball('Ball',(-2.2,1,1.6),(.47,)*3,gold)
train=group('Toy train',(-1.43,-1.42,.098));parent=train
box('Engine',(0,0,.345),(1.32,.55,.25),green,.056)
box('Cab',(-.355,0,.711),(.54,.51,.58),red,.05)
box('Roof',(-.355,0,1.033),(.68,.67,.115),gold)
box('Window',(-.355,-.265,.76),(.29,.04,.26),cream)
box('Boiler',(.26,0,.53),(.66,.45,.32),gold,.1)
box('Funnel',(.4,0,.827),(.168,.17,.32),red)
for x in [-.415,0,.415]:
 for y in [-.29,.29]:
  ball('Wheel',(x,y,.2),(.2,.076,.2),blue);ball('Hub',(x,y*1.22,.2),(.085,.03,.085),cream)
train.rotation_euler.z=.22
parent=None
# Keepsake carton in storage
box('Concrete',(20,0,-.12),(40,40,.24),mint)
box('Cladding',(20,2.8,4),(14,.2,8),green)
for i in range(-12,13):box('Rib',(20+i*.5,2.68,4),(.067,.08,8),green)
for x in [17.28,22.72]:
 box('Door jamb',(x,-1.75,2.7),(.32,.45,5.4),orange)
 for j in range(3):
  x1=20+(x-20)*.71
  box('Stored carton',(x1,1.42,.598+j*1.2),(1.35,1.18,1.19),oak,.03)
  box('Tape',(x1,1.42,.598+j*1.2),(.23,1.19,1.2),cream)
  box('Label',(x1-.36,.817,.67+j*1.2),(.37,.02,.21),paper)
for j in range(8):box('Orange shutter',(20,-1.75,4.18+j*.195),(5.25,.16,.194),orange,.02)
for x in [18.83,21.17]:
 box('Carton side',(x,0,.68),(.06,2.02,1.36),oak)
 box('Flap',(x+(x-20)*.33,0,1.217),(.85,2,.055),paper).rotation_euler.y=(x-20)*.31
for y in [-1,1]:box('Keepsake carton',(20,y,.68),(2.39,.068,1.36),paper)
box('Tag',(20,-1.048,.7),(.88,.036,.66),cream,.018)
heart(20,-1.076,.73,.26)
b.ops.object.camera_add()
cam=s.camera=b.context.object;cam.data.type='ORTHO'
for f,x,y,z,tx,tz,w in [(1,-1,-10,3,0,2.38,3.12),(91,1,-10,3.6,0,2.12,4.5),(192,2.6,-10,4.5,0,1.98,6.72),(193,18,-10,4.6,20,2.02,4.8),(288,20.6,-10,3.2,20,2.13,7.2)]:
 cam.location=(x,y,z);cam.rotation_euler=(Vector((tx,0,tz))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.ortho_scale=w;key(cam,f);cam.data.keyframe_insert('ortho_scale',frame=f)
s.render.filepath='//frames/'
s.frame_set(1)
for a in b.context.screen.areas:
 if a.type=='VIEW_3D':a.spaces.active.region_3d.view_perspective='CAMERA';a.spaces.active.overlay.show_overlays=False
b.ops.wm.save_as_mainfile(filepath=str(Path(__file__).resolve().parent/'First Friend.blend'))

