from PIL import Image,ImageFont,ImageDraw
from functools import lru_cache
import math,sys,subprocess as sp
green='#0b201b';cream='#fff5e5';orange='#ff751e';gold='#ffd594'
logo=Image.open('logo.png').convert('RGBA')
dark=Image.new('RGB',(1080,1080),green)
grad=Image.new('L',(1,1080))
grad.putdata([int(232*max(0,1-(y/342)**2.65)**1.8) for y in range(1080)])
grad=grad.resize(dark.size)
@lru_cache(None)
def font(s,it):return ImageFont.truetype('C:/Windows/Fonts/georgiai.ttf' if it else 'brand.ttf',s)
def ease(v):return 1-(1-max(0,min(1,v)))**3
def frame(i):
 t=i/12
 im=Image.composite(dark,Image.open(f'frames/{i+1:04}.png').convert('RGB'),grad) if i<168 else dark.copy()
 if 42<=i<78:im=im.crop((18,0,1062,1044)).resize((1080,1080),Image.Resampling.LANCZOS)
 def say(text,y,size,at,col=cream,it=False,dur=.4):
  k=ease((t-at)/dur)
  if k<=0:return
  layer=Image.new('RGBA',(1080,176));d=ImageDraw.Draw(layer);f=font(size,it)
  assert d.textlength(text,font=f)<998,text
  d.text((540,79),text,font=f,anchor='mm',fill=col+('%02x'%int(255*k)))
  im.paste(layer,(0,round(y-79+24*(1-k))),layer)
 if i<42:
  say('Funny how a spare room',91,71,-.22)
  say('is never really spare.',182,79,.51,gold,True)
 elif i<78:
  say('We moved our things',92,74,3.45)
  say('to STOR24.',182,84,3.89,gold,True)
 elif i<115:
  say('To make room for one.',114,78,6.48)
 elif i<168:
  say('Make that',91,76,9.67)
  say('two.',192,109,10.68,gold,True)
 else:
  m=logo.resize((507,133),Image.Resampling.LANCZOS)
  im.paste(m,(287,128),m)
  d=ImageDraw.Draw(im)
  for j in range(2):
   k=ease((t-14-.21*j)/.47)
   if not k:continue
   x=470+j*140;y=401;size=43*k
   for a in range(12):
    ang=a*math.pi/6
    d.line([(x+r*size*math.cos(ang),y+r*size*math.sin(ang)) for r in [1.18,1.37]],gold,5)
   d.ellipse((x-size,y-size,x+size,y+size),fill='#ffca56')
   for a in [-1,1]:d.ellipse((x+size*a*.37-3,y-8,x+size*a*.37+3,y),fill=green)
   d.arc((x-size*.29,y-size*.1,x+size*.29,y+size*.39),12,168,green,4)
  say('Room for life’s surprises.',557,74,14.2,gold,True)
  say('Self-storage in Midrand',701,62,14.4)
  say('Find your unit at',835,43,14.58)
  say('stor24.co.za',926,94,14.69,orange)
 if i<168:
  d=ImageDraw.Draw(im)
  d.rounded_rectangle((54,951,263,1026),radius=14,fill=green)
  m=logo.resize((165,43),Image.Resampling.LANCZOS)
  im.paste(m,(76,967),m)
 return im
if 'test' in sys.argv:
 sheet=Image.new('RGB',(1080,720))
 for j,i in enumerate([19,56,95,123,152,197]):
  sheet.paste(frame(i).resize((360,360)),(j%3*360,j//3*360))
 sheet.save('story.jpg',quality=94)
else:
 out=sp.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1080x1080','-r','12','-i','-','-i','In Pairs.wav','-af','loudnorm=I=-16:TP=-1.6:LRA=10','-ar','48000','-c:a','aac','-b:a','192k','-vf','fps=24','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart','STOR24 - Room for Two.mp4'],stdin=sp.PIPE)
 for i in range(216):out.stdin.write(frame(i).tobytes())
 out.stdin.close()
 assert out.wait()==0

