from PIL import Image,ImageFont,ImageDraw
import subprocess as sp
from pathlib import Path
from functools import lru_cache
D=Path('../stor24-self-storage-2026-12-15/assets')
green='#0b1915'; orange='#ff630e'; cream='#fcf9f3'
mark=Image.open('mark.png').convert('RGBA')
@lru_cache(None)
def font(size):return ImageFont.truetype(str(D/'Satoshi-Variable.ttf'),size)
def label(x,y,txt,size,c=cream,anchor='lm'):
 d.text((x,int(y)),txt,font=font(size),fill=c,anchor=anchor,stroke_width=1 if size>=80 else 0,stroke_fill=c)
def logo(x,y,w):
 m=mark.resize((w,round(w*mark.height/mark.width)),Image.Resampling.LANCZOS)
 im.paste(m,(x,y),m)
def ease(t):return 1-(1-max(0,min(1,t)))**3
def shade(vals):
 g=Image.new('L',(1,1080));g.putdata(vals)
 return g.resize((1080,1080))
grad=shade([int(20+209*max(0,(y-365)/715)**.8+115*max(0,1-y/300)) for y in range(1080)])
end=shade([int(98+147*(y/1080)**.8) for y in range(1080)])
dark=Image.new('RGB',(1080,1080),green)
raw=['-f','rawvideo','-pix_fmt','rgb24']
out=sp.Popen(['ffmpeg','-v','error','-y',*raw,'-s','1080x1080','-r','30','-i','-', '-i',str(D/'score-v2.m4a'),'-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-c:a','copy','-movflags','+faststart','STOR24-Moving-Home.mp4'],stdin=sp.PIPE)
for name,count in [('hero-tape',51),('household',99),('frames',180),('overhead',90),('precinct-close',180)]:
 model=name in ['frames','overhead']
 if not model:src=sp.Popen(['ffmpeg','-v','error','-i',str(D/(name+'.mp4')),'-vf','fps=30,crop=ih:ih,scale=1080:1080','-frames:v',str(count),*raw,'-'],stdout=sp.PIPE)
 for i in range(count):
  lift=30*(1-ease(i/12))
  if model:
   n=1+i*24//30 if name=='frames' else 145+i
   obj=Image.open(f'{name}/{n:04}.png').convert('RGB')
   im=Image.new('RGB',(1080,1080),obj.getpixel((5,5)))
   size=862 if name=='overhead' else 932
   x=(1080-size)//2
   obj=obj.resize((size,size),Image.Resampling.LANCZOS)
   im.paste(obj,(x,148))
   im.paste(obj.crop((0,0,1,size)).resize((x,size)),(0,148))
   im.paste(obj.crop((size-1,0,size,size)).resize((x,size)),(1080-x,148))
   if size==862:im.paste(im.crop((0,1009,1080,1010)).resize((1080,70)),(0,1010))
   d=ImageDraw.Draw(im)
   d.rectangle((0,0,1080,149),green)
   d.rectangle((0,145,int(1080*ease(i/27)),149),orange)
   label(540,73+lift,'Self-storage in Midrand' if name=='frames' else 'From boxes to bikes',68,cream,'mm')
   label(540,1027,'Illustrative unit',26,green,'mm')
  else:
   im=Image.frombytes('RGB',(1080,1080),src.stdout.read(1080*1080*3))
   closing=name=='precinct-close'
   im=Image.composite(dark,im,end if closing else grad)
   d=ImageDraw.Draw(im)
   if closing:
    logo(308,152,464)
    label(540,533+lift,'Midpoint, Midrand',89,cream,'mm')
    label(540,630+lift,'162 Tonetti Street, Halfway House',45,cream,'mm')
    if i>=10:
     y=835+60*(1-ease((i-10)/14))
     label(540,y-80,'Check available units at',49,cream,'mm')
     label(540,y+21,'stor24.co.za',106,orange,'mm')
   else:
    logo(70,65,238)
    d.rectangle((73,748,73+int(147*ease((i+2)/12)),758),orange)
    if name=='hero-tape':label(67,875+lift,'Moving home?',124)
    else:
     label(67,830+lift,'Packed up but still',90)
     label(67,933+lift,'waiting for the keys?',90)
  out.stdin.write(im.tobytes())
 if not model:assert src.wait()==0
out.stdin.close()
assert out.wait()==0

