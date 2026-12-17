import bpy as b
from mathutils import Vector
s=b.context.scene
cam=s.camera
cam.animation_data_clear()
cam.data.animation_data_clear()
s.frame_set(144)
for f,x,y,w in [(145,-4,-5,9.2),(234,2,-3,8.3)]:
 cam.location=(x,y,15)
 cam.rotation_euler=(Vector((0,0,1.5))-cam.location).to_track_quat('-Z','Y').to_euler()
 cam.data.ortho_scale=w
 cam.keyframe_insert('location',frame=f);cam.keyframe_insert('rotation_euler',frame=f);cam.data.keyframe_insert('ortho_scale',frame=f)
s.frame_end=234
s.render.filepath='//overhead/'

