from PIL import Image,ImageFont,ImageDraw
from functools import lru_cache
import math,sys,subprocess as sp
green='#0b201b';cream='#fff5e5';orange='#ff751e';gold='#ffd594'
logo=Image.open('logo.png').convert('RGBA')
dark=Image.new('RGB',(1080,1080),green)
grad=Image.new('L',(1,1080))
grad.putdata([int(226*max(0,1-(y/390)**2.65)**1.8) for y in range(1080)])
grad=grad.resize(dark.size)
@lru_cache(None)
def font(s,it):return ImageFont.truetype('C:/Windows/Fonts/georgiai.ttf' if it else 'brand.ttf',s)
def ease(v):return 1-(1-max(0,min(1,v)))**3
def frame(i):
 t=i/24
 im=Image.composite(dark,Image.open(f'frames/{i+1:04}.png').convert('RGB'),grad) if i<288 else dark.copy()
 def say(text,y,size,at,col=cream,it=False,dur=.4):
  k=ease((t-at)/dur)
  if k<=0:return
  layer=Image.new('RGBA',(1080,176));d=ImageDraw.Draw(layer);f=font(size,it)
  assert d.textlength(text,font=f)<998,text
  d.text((540,79),text,font=f,anchor='mm',fill=col+('%02x'%int(255*k)))
  im.paste(layer,(0,round(y-79+24*(1-k))),layer)
 if i<96:
  say('Remember when she',98,70,-.15)
  say('took him everywhere?',188,78,.36,gold,True)
 elif i<192:
  say('She’s outgrown him.',103,80,3.96)
  say('You haven’t.',204,89,5.65,gold,True)
 elif i<288:
  say('Make room at home.',94,74,7.97)
  say('Keep what matters.',187,81,8.42,gold,True)
 else:
  u=t-12
  w=round(574+18*ease(u/.65))
  m=logo.resize((w,round(w*236/900)),Image.Resampling.LANCZOS)
  im.paste(m,((1080-w)//2,171),m)
  d=ImageDraw.Draw(im)
  for j in range(int(ease(u/1.2)*48)):
   a=j*2*math.pi/48
   def pt(a):return (540+49*math.sin(a)**3,437-3*(13*math.cos(a)-5*math.cos(2*a)-2*math.cos(3*a)-math.cos(4*a)))
   d.line([pt(a),pt(a+.077)],orange,width=5)
  say('Self-storage in Midrand',568,81,12.08)
  say('STOR24 Midpoint',665,49,12.2,gold,True)
  say('Check available units at',820,44,12.5)
  say('stor24.co.za',914,94,12.6,orange)
 return im
if 'test' in sys.argv:
 sheet=Image.new('RGB',(1200,800))
 for j,i in enumerate([27,95,191,223,287,330]):
  sheet.paste(frame(i).resize((400,400)),(j%3*400,j//3*400))
 sheet.save('story.jpg',quality=94)
else:
 out=sp.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1080x1080','-r','24','-i','-','-i','Little Steps.wav','-af','volume=-0.8dB','-c:a','aac','-b:a','192k','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart','STOR24 - First Friend.mp4'],stdin=sp.PIPE)
 for i in range(408):out.stdin.write(frame(i).tobytes())
 out.stdin.close()
 assert out.wait()==0

