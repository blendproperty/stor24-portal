from PIL import Image,ImageFont,ImageDraw
from functools import lru_cache
import math,sys,subprocess as sp
green='#0b201b';cream='#fff5e5';orange='#ff751e';gold='#ffd594'
logo=Image.open('logo.png').convert('RGBA')
dark=Image.new('RGB',(1080,1080),green)
grad=Image.new('L',(1,1080))
grad.putdata([int(232*max(0,1-(y/390)**2.65)**1.8) for y in range(1080)])
grad=grad.resize(dark.size)
@lru_cache(None)
def font(s,it):return ImageFont.truetype('C:/Windows/Fonts/georgiai.ttf' if it else 'brand.ttf',s)
def ease(v):return 1-(1-max(0,min(1,v)))**3
def frame(i):
 t=i/12
 im=Image.composite(dark,Image.open(f'frames/{i+1:04}.png').convert('RGB'),grad) if i<204 else dark.copy()
 def say(text,y,size,at,col=cream,it=False,dur=.4):
  k=ease((t-at)/dur)
  if k<=0:return
  layer=Image.new('RGBA',(1080,176));d=ImageDraw.Draw(layer);f=font(size,it)
  assert d.textlength(text,font=f)<998,text
  d.text((540,79),text,font=f,anchor='mm',fill=col+('%02x'%int(255*k)))
  im.paste(layer,(0,round(y-79+24*(1-k))),layer)
 if i<48:
  say('Every Sunday, Mum',97,74,-.18)
  say('played this song.',193,85,.44,gold,True)
 elif i<96:
  say('After we lost Mum,',91,75,4.02)
  say('we sold her house.',188,80,4.86,gold,True)
 elif i<144:
  say('I stored her piano',96,77,8)
  say('until I had room.',190,82,8.59,gold,True)
 elif i<204:
  say('This Sunday,',94,77,12.14)
  say('my daughter played it.',190,76,13.04,gold,True)
 else:
  m=logo.resize((523,137),Image.Resampling.LANCZOS)
  im.paste(m,(279,135),m)
  d=ImageDraw.Draw(im)
  for j in range(29):
   x=206+23*j
   d.rounded_rectangle((x,370,x+19,438),radius=2,fill=orange if j in [9,11,13,12,10] and j<=9+(t-17)*5 else cream)
  for j in range(28):
   if j%7 in (0,1,3,4,5):
    x=220+23*j;d.rectangle((x,366,x+13,407),green)
  say('Room for what matters.',553,77,17.05,gold,True)
  say('Self-storage in Midrand',697,61,17.18)
  say('Find your unit at',841,43,17.36)
  say('stor24.co.za',931,94,17.46,orange)
 if i<204:
  d=ImageDraw.Draw(im)
  d.rounded_rectangle((54,951,263,1026),radius=14,fill=green)
  m=logo.resize((165,43),Image.Resampling.LANCZOS)
  im.paste(m,(76,967),m)
  fade=min([1]+[abs(i-x)/5 for x in (48,96,144,204)])
  im=Image.blend(dark,im,.3+.7*fade)
 return im
if 'test' in sys.argv:
 sheet=Image.new('RGB',(1080,720))
 for j,i in enumerate([12,78,110,153,193,229]):
  sheet.paste(frame(i).resize((360,360)),(j%3*360,j//3*360))
 sheet.save('story.jpg',quality=94)
else:
 out=sp.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1080x1080','-r','12','-i','-','-i','Her Song.wav','-af','loudnorm=I=-16:TP=-1.6:LRA=10','-ar','48000','-c:a','aac','-b:a','192k','-vf','fps=24','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart','STOR24 - Sundays.mp4'],stdin=sp.PIPE)
 for i in range(252):out.stdin.write(frame(i).tobytes())
 out.stdin.close()
 assert out.wait()==0
