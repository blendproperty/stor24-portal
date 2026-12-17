import bpy as b, math, random
from mathutils import Vector
from pathlib import Path
root=Path(__file__).resolve().parent
b.ops.wm.read_factory_settings(use_empty=True)
s=b.context.scene
s.render.engine='BLENDER_WORKBENCH'
s.render.resolution_x=s.render.resolution_y=1080
s.render.resolution_percentage=100
s.render.fps=24
s.frame_end=144
s.display.render_aa='16'
sh=s.display.shading
sh.light='STUDIO'
sh.color_type='MATERIAL'
sh.show_cavity=True
sh.cavity_type='WORLD'
sh.cavity_ridge_factor=0.65
sh.cavity_valley_factor=1.8
sh.show_shadows=True
sh.shadow_intensity=.21
s.view_settings.view_transform='Standard'
s.view_settings.exposure=1.18
def mat(name,h):
 m=b.data.materials.new(name)
 m.diffuse_color=[(i/255)**2.2 for i in bytes.fromhex(h)]+[1]
 return m
orange=mat('Tangerine','ff630e')
pine=mat('Forest','12352d')
milk=mat('Porcelain','fffaf0')
slate=mat('Rubber','253132')
grey=mat('Concrete','c8d2cf')
tan=mat('Kraft','d79e63')
tape=mat('Tape','f6cf94')
sage=mat('Sage','76a893')
def finish(n,m,r=0):
 o=b.context.object;o.name=n;o.data.materials.append(m)
 if r:
  mod=o.modifiers.new('Rounded edges','BEVEL');mod.width=r;mod.segments=3
 return o
def box(n,p,d,m,r=.015):
 b.ops.mesh.primitive_cube_add(size=1,location=p)
 o=b.context.object;o.dimensions=d;b.ops.object.transform_apply(location=False,rotation=False,scale=True)
 return finish(n,m,r)
def rod(a,c,r,m):
 v=Vector(c)-Vector(a)
 b.ops.mesh.primitive_cylinder_add(vertices=24,radius=r,depth=v.length,location=Vector(a)+v/2,rotation=v.to_track_quat('Z','Y').to_euler())
 return finish('Tube',m)
box('Studio',(0,0,-.31),(100,100,.1),milk)
box('Plinth',(0,0,-.13),(4.55,4.55,.26),pine,.07)
box('Floor',(0,0,0),(4.32,4.32,.08),grey)
box('Back',(0,2,1.53),(4.2,.16,3),milk)
box('Coping',(0,2,3.04),(4.34,.22,.09),pine)
for x in [-2,2]:
 box('Side',(x,0,1.53),(.16,4,3),milk)
 box('Coping',(x,0,3.04),(.22,4,.09),pine)
 for y in range(-4,5):
  box('Rib',(x,y*.45,1.5),(.22,.055,2.96),grey)
 box('Jamb',(x,-2,1.51),(.31,.32,3.02),pine)
 box('Guide',(x*.91,-2,1.25),(.08,.14,2.5),grey)
box('Sign',(0,-2,2.82),(4.36,.38,.66),pine,.035)
b.ops.import_curve.svg(filepath=str(root/'logo.svg'))
b.context.view_layer.update()
parts=[o for o in s.objects if o.type=='CURVE']
pts=[o.matrix_world@Vector(p) for o in parts for p in o.bound_box]
lo,hi=[Vector([f(p[i] for p in pts) for i in range(3)]) for f in (min,max)]
scale=1.65/(hi.x-lo.x)
for o in parts:
 o.data.materials.clear();o.data.materials.append(orange if abs((o.matrix_world@Vector(o.bound_box[0])).x/hi.x-.366)<.01 else milk)
 a=(o.location-(lo+hi)/2)*scale
 o.location=(a.x,-2.205,2.82+a.y);o.rotation_euler.x=math.pi/2;o.scale*=scale
for i in range(22):
 z=.1+i*.114
 o=box('Shutter', (0,-2,z),(3.6,.105,.115),orange,.012)
 for f in range(18,75):
  t=(f-18)/56
  o.location.z=min(2.65,z+2.55*t*t*(3-2*t))
  o.keyframe_insert('location',frame=f)
def carton(x,y,z,w):
 box('Moving box',(x,y,z+w/2),(w,w,w),tan,.024)
 box('Packing tape',(x,y,z+w/2),(.14,w+.006,w+.006),tape,.006)
 box('Label',(x-w*.27,y-w/2-.005,z+w*.63),(.18,.012,.13),milk,.004)
 for i in range(3):box('Print',(x-w*.27,y-w/2-.013,z+w*.65-i*.026),(.105,.006,.009),slate,0)
for x,y,w,k in [(-1.28,1.3,1,2),(-.26,1.3,.91,1),(-1.36,.26,.84,2),(-1.22,-.68,.85,1),(-.47,.32,.78,1)]:
 for j in range(k):carton(x,y,.04+w*j,w)
for y in [-1,1]:
 for x in [.42,1.55]:rod((x,y*.38,.04),(x,y*.38,.34),.05,tan)
box('Armchair',(1,0,.44),(1.46,1.15,.39),sage,.16)
box('Backrest',(1,.49,.98),(1.46,.34,1.23),sage,.15)
for x in [.41,1.59]:box('Arm',(x,0,.75),(.3,1.12,.64),sage,.13)
box('Cushion',(1,.15,.97),(.7,.24,.64),orange,.115).rotation_euler.x=-.22
for x in [-.71,.71]:
 b.ops.mesh.primitive_torus_add(major_radius=.382,minor_radius=.045,location=(x,-1.47,.47),rotation=(math.pi/2,0,0))
 finish('Tyre',slate)
 for i in range(10):rod((x,-1.47,.47),(x+.38*math.cos(i*.628),-1.47,.47+.38*math.sin(i*.628)),.009,grey)
p=[(-.71,.47),(-.12,.43),(-.34,1.1),(.53,1.1),(.71,.47),(.45,1.39)]
for i,j in [(0,1),(0,2),(1,2),(1,3),(2,3),(3,4),(3,5)]:
 rod((p[i][0],-1.47,p[i][1]),(p[j][0],-1.47,p[j][1]),.035,orange)
box('Saddle',(-.34,-1.47,1.16),(.33,.19,.091),slate,.04)
rod((.45,-1.77,1.39),(.45,-1.17,1.39),.032,slate)
b.ops.object.camera_add()
cam=s.camera=b.context.object
cam.data.type='ORTHO'
for f,x,z,w in [(1,5,4.7,8.2),(70,0,3.4,6.5),(132,-4.4,8.8,8.5)]:
 cam.location=(x,-11,z);cam.rotation_euler=(Vector((0,0,1.44))-cam.location).to_track_quat('-Z','Y').to_euler()
 cam.data.ortho_scale=w
 cam.keyframe_insert('location',frame=f);cam.keyframe_insert('rotation_euler',frame=f);cam.data.keyframe_insert('ortho_scale',frame=f)
s.render.filepath='//frames/'
s.frame_set(1)
for a in b.context.screen.areas:
 if a.type=='VIEW_3D':a.spaces.active.region_3d.view_perspective='CAMERA';a.spaces.active.overlay.show_overlays=False
b.ops.wm.save_as_mainfile(filepath=str(root/'STOR24.blend'))


