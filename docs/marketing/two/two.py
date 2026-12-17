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
s.render.fps=12;s.frame_end=168
s.view_settings.exposure=.88
sea=mat('69aba8');coral=mat('e77555');butter=mat('ffce63');pink=mat('ea9b90');slate=mat('2a4248')
def tube(n,pts,m,r):
 c=b.data.curves.new(n,'CURVE');c.dimensions='3D';c.bevel_depth=r;c.bevel_resolution=3
 sp=c.splines.new('POLY');sp.points.add(len(pts)-1)
 for q,v in zip(sp.points,pts):q.co=(*v,1)
 o=b.data.objects.new(n,c);s.collection.objects.link(o);o.parent=parent;c.materials.append(m);return o
def arc(x,y,z,r,m,w):
 tube('Rainbow',[(x+r*cos(j*pi/64),y,z+r*sin(j*pi/64)) for j in range(65)],m,w)
def cloud(x,y,z,k):
 for j in [-1,0,1]:
  ball('Cloud',(x+j*.39*k,y,z+(.11 if not j else 0)*k),(.39*k,.14*k,(.46 if not j else .32)*k),ivory)
def room(x):
 box('Wall',(x,2.56,4),(20,.2,12),sea)
 box('Floor',(x,0,-.12),(20,30,.22),paper)
 box('Skirting',(x,2.39,.178),(18,.09,.37),ivory)
 for w,c,z in [(3.52,cream,.005),(3.34,butter,.018),(3.19,cream,.029)]:ball('Rug',(x,-.25,z),(w,w*.71,.025),c)
 for i in range(6):
  box('Drape',(x-3.94+.23*i,1.76,3.1),(.325,.45,6.18),cream if i%2 else ivory,.155)
 for i in range(7):
  a=i*2*pi/7
  ball('Leaf',(x+3.21+.36*cos(a),1.17+.28*sin(a),1.52+.14*sin(a*3)),(.19,.22,.89),[green,mint,dark][i%3]).rotation_euler.y=.76*cos(a)
 cyl('Pot',(x+3.21,1.17,.54),.502,1.03,coral)
 cyl('Rim',(x+3.21,1.17,.99),.56,.149,coral)
room(0);room(50)
def carton(x,y,z,w):
 h=.83*w
 box('Box',(x,y,z+h/2),(w,w*.84,h),oak)
 box('Tape',(x,y,z+h/2),(.2*w,w*.85,h+.012),paper)
 box('Grip',(x,y-w*.431,z+.64*h),(.36*w,.023,.097),slate,.036)
def case(x,y,z,c):
 box('Suitcase',(x,y,z+.9),(1.37,.78,1.74),c,.155)
 for i in [-1,1]:
  box('Leather strap',(x+i*.417,y,z+.9),(.097,.803,1.756),fur,.042)
  box('Brass clasp',(x+i*.417,y-.411,z+1.24),(.145,.048,.189),gold,.025)
 tube('Handle',[(x-.24,y,z+1.76),(x-.24,y,z+1.95),(x+.24,y,z+1.95),(x+.24,y,z+1.76)],slate,.055)
 for i in [-1,1]:ball('Wheel',(x+i*.5,y,z+.071),(.11,.16,.107),ink)
parent=stuff=group('From home to storage',(0,0,0));key(stuff,42);stuff.location=(25,0,0);key(stuff,43)
for x,y,w,k in [(-1.9,.8,1.22,2),(-.55,.79,1.37,3),(.84,.8,1.33,2),(1.99,.8,.93,2),(-.91,-.66,1.17,1),(1.86,-.77,1,1)]:
 for j in range(k):carton(x,y,.055+j*.83*w,w)
case(.59,-.75,.056,coral);case(-2.16,-.47,.052,butter)
for i in range(4):box('Book',(-.92,-.61,1.11+i*.151),(.864,.64,.144),[plum,ivory,green,butter][i]).rotation_euler.z=.15*cos(i*3)
ball('Football',(1.86,-.77,1.27),(.39,)*3,ivory)
for i in range(5):ball('Patch',(1.86+.304*cos(i*1.257),-.986,1.27+.304*sin(i*1.257)),(.094,.06,.1),slate)
parent=None
box('Unit floor',(25,0,-.09),(22,100,.25),mint)
box('Unit back',(25,2,3),(18,.2,10),slate)
for x in [21.98,28.02]:
 box('Rail',(x,-1.78,2.89),(.24,.35,5.8),orange)
 box('Cladding',(x+(3 if x>25 else -3),-1.77,3),(5.9,.26,6),dark)
parent=door=group('Rolling door',(25,-1.76,4.5))
for i in range(34):box('Slat',(0,0,.16*i),(5.81,.18,.16),orange,.022)
box('Pull',(0,-.13,.17),(.78,.2,.093),slate)
for f,z in [(43,4.5),(62,4.15),(78,.13)]:door.location.z=z;key(door,f)
parent=None
for i,m in enumerate([coral,peach,butter,cream,mint]):arc(50,2.28,1.63,2.38-.216*i,m,.112)
for x,z,k in [(47.73,1.7,1.13),(52.27,1.7,1.12),(47,3.81,.69),(52.77,3.46,.83)]:cloud(x,2.03,z,k)
for side in [-1,1]:
 x=50+1.58*side;c=coral if side<0 else sea
 for dx in [-1.27,1.27]:
  for y in [-.85,.85]:box('Post',(x+dx,y,.873),(.128,.128,1.74),oak,.045)
  for z in [.44,1.656]:box('Side rail',(x+dx,0,z),(.126,1.78,.118),ivory)
  for i in range(7):box('Spindle',(x+dx,-.634+i*.212,1.03),(.067,.061,1.15),ivory)
 for y in [-.85,.85]:
  for z in [.455,1.67]:box('Rail',(x,y,z),(2.58,.132,.121),ivory,.043)
  for i in range(11):box('Spindle',(x-1.085+i*.217,y,1.044),(.067,.068,1.16),ivory,.025)
 box('Fitted sheet',(x,0,.655),(2.403,1.536,.299),c,.089)
 # ceiling decoration
 shaft=group('Turning mobile',(x,0,3.31));parent=shaft
 for f,a in [(79,-.82*side),(168,.85*side)]:shaft.rotation_euler.z=a;key(shaft,f)
 cyl('Thread',(0,0,1.66),.011,3.45,cream)
 tube('Hoop',[(.715*cos(j*pi/36),.715*sin(j*pi/36),0) for j in range(73)],oak,.026)
 for i in range(5):
  a=i*2*pi/5;u=.715*cos(a);v=.715*sin(a);h=.28+i%2*.15
  tube('Silk',[(0,0,.51),(u,v,0),(u,v,-h)],cream,.009)
  ball('Bead',(u,v,-h),(.096,)*3,[coral,butter,ivory,sea,peach][i])
 parent=None
 ball('Sun',(x,-.012,2.401),(.337,.129,.337),butter)
 for j in range(12):
  a=j*pi/6
  ball('Ray',(x+.412*cos(a),0,2.401+.412*sin(a)),(.059,.036,.027),gold).rotation_euler.y=-a
 for j in [-1,1]:
  ball('Eye',(x+.112*j,-.141,2.436),(.023,.02,.034),ink)
  ball('Blush',(x+.184*j,-.122,2.356),(.051,.014,.029),pink)
 tube('Smile',[(x+.067*cos(j*pi/12),-.145,2.377-.053*sin(j*pi/12)) for j in range(13)],ink,.012)
b.ops.object.camera_add();cam=s.camera=b.context.object;cam.data.type='ORTHO'
for f,x,y,z,tx,tz,w in [(1,-2.7,-10,4.86,0,1.98,6.68),(42,.4,-10,4,0,2.04,7.87),(43,25.4,-10,4,25,2.04,7.87),(78,25,-10,2.55,25,2,6.85),(79,48.42,-10,4,48.29,1.84,3.52),(113,48.44,-10,4,48.29,1.85,3.54),(138,50,-10,4.6,50,2.13,7.77),(168,50.82,-10,4.66,50,2.12,8.26)]:
 cam.location=(x,y,z);cam.rotation_euler=(Vector((tx,0,tz))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.ortho_scale=w;key(cam,f);cam.data.keyframe_insert('ortho_scale',frame=f)
s.render.filepath='//frames/'
s.frame_set(1)
for a in b.context.screen.areas:
 if a.type=='VIEW_3D':a.spaces.active.region_3d.view_perspective='CAMERA';a.spaces.active.overlay.show_overlays=False
b.ops.wm.save_as_mainfile(filepath=str(Path(__file__).resolve().parent/'Room for Two.blend'))


