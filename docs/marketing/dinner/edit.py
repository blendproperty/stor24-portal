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
 if i<48:
  say('Your first order!',130,98,-.2)
 elif i<120:
  say('Business took off.',91,87,1.97)
  say('Where do we eat now?',183,73,2.67,gold,True)
 elif i<192:
  say('Give your stock',88,81,4.98)
  say('its own space.',176,82,5.29,gold,True)
 elif i<288:
  say('Get date night back.',130,88,8.02)
 else:
  d=ImageDraw.Draw(im)
  for j in range(8):
   x=round(135*j)
   d.rectangle((x,0,x+134,round(38*ease((t-12-j*.035)*2.5))),orange if j%2 else gold)
  m=logo.resize((584,153),Image.Resampling.LANCZOS)
  im.paste(m,(248,177),m)
  say('Business storage',508,97,12.03)
  say('Midpoint, Midrand',626,70,12.16,gold,True)
  say('Find your unit at',816,49,12.36)
  say('stor24.co.za',916,103,12.45,orange)
 if i<288:
  badge=ImageDraw.Draw(im)
  badge.rounded_rectangle((55,933,293,1021),radius=16,fill=green)
  m=logo.resize((186,49),Image.Resampling.LANCZOS)
  im.paste(m,(81,952),m)
 return im
if 'test' in sys.argv:
 sheet=Image.new('RGB',(1080,720))
 for j,i in enumerate([20,104,155,202,276,329]):
  sheet.paste(frame(i).resize((360,360)),(j%3*360,j//3*360))
 sheet.save('story.jpg',quality=94)
else:
 out=sp.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1080x1080','-r','24','-i','-','-i','After Hours.wav','-af','loudnorm=I=-16:TP=-1.6:LRA=8','-ar','48000','-c:a','aac','-b:a','192k','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart','STOR24 - Dinner for Two.mp4'],stdin=sp.PIPE)
 for i in range(384):out.stdin.write(frame(i).tobytes())
 out.stdin.close()
 assert out.wait()==0


