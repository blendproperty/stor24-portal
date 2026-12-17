import numpy as np, wave
rate=48000
rng=np.random.default_rng(792)
audio=np.zeros((18*rate,2))
def add(t,n,v,pan,kind='nylon',d=1.34):
 a=round(t*rate);u=np.arange(min(round(rate*d),len(audio)-a))/rate
 f=440*2**((n-69)/12);x=2*np.pi*f*u
 if kind=='nylon':
  p=rng.uniform(.155,.26)
  y=sum(np.sin(k*np.pi*p)*np.sin(k*x*np.sqrt(1+.000048*k*k)+.15)*np.exp(-(2.48+.54*k)*u)/k**1.12 for k in range(1,15))
  y+=rng.normal(size=len(u))*.044*np.exp(-137*u)
 elif kind=='flute':
  h=x+.073*np.sin(u*31)+.75*np.exp(-43*u)
  y=(np.sin(h)+.155*np.sin(h*2)+.045*np.sin(h*3))*np.sin(np.pi*u/d)**.68
 elif kind=='bass':y=(np.sin(x)+.29*np.sin(2*x))*np.exp(-4*u)
 elif kind=='brush':y=np.diff(rng.normal(size=len(u)),prepend=0)*np.exp(-39*u)
 elif kind=='knock':y=(np.sin(x)+np.sin(1.54*x)+.17*rng.normal(size=len(u)))*np.exp(-36*u)
 y*=np.minimum(1,u*420)*np.clip((d-u)*24,0,1)
 audio[a:a+len(u)]+=v*y[:,None]*[1-pan,1+pan]
for bar,(bass,ch) in enumerate([(43,[55,59,62,67]),(38,[54,57,62,66]),(40,[55,59,64,67]),(36,[55,60,64,67]),(38,[57,62,66,69]),(43,[55,59,62,67]),(36,[55,60,64,67]),(38,[54,57,62,69]),(43,[55,59,62,67])]):
 t=bar*2
 for beat in range(6):
  if bar==4 and beat>=4 or bar==8 and beat>0:break
  at=t+beat/3
  if beat in (0,3):
   add(at,bass if not beat else bass+7,.15,0,'bass')
   for j,n in enumerate(ch):add(at+.019*j,n,.096 if beat==0 else .076,(j-1.4)*.24)
  else:add(at,ch[[0,2,3,1,1,2][beat]],.105,(-1)**beat*.27)
  if bar in (1,2,5,6,7):
   add(at,60,.028 if beat%3 else .055,.35,'brush',.24)
   if beat==3:add(at,67,.054,-.34,'knock',.28)
for t,n,d in [(0,71,.53),(.67,69,.26),(1,67,.8),(2,66,.54),(2.67,69,.28),(3,62,.72),(4,64,.61),(4.67,67,.24),(5,71,.77),(6,72,.84),(7,71,.57),(7.67,67,.265),(8,69,.94),(9,66,.31),(10,71,.53),(10.67,69,.26),(11,67,.8),(12,72,.53),(12.67,71,.26),(13,67,.82),(14,69,.57),(14.67,71,.26),(15,74,.74),(16,79,1.42)]:
 add(t+.03,n,.078,-.15,'flute',d)
 if t>=10:add(t+.075,{71:67,69:66,67:62 if t<12 else 64,72:67,74:69,79:71}[n],.069,.32,'flute',d*.95)
for t,n in [(9.68,72),(9.84,74),(10,79),(10.35,83),(11.67,79),(13.32,76),(15.68,78),(16,79)]:
 add(t,n,.074,.27)
dry=audio.copy()
for j in range(28):
 k=int((.038+.019*j+rng.uniform(0,.011))*rate);audio[k:]+=dry[:-k,::-1]*.082*np.exp(-j/12)
audio*=np.clip((18-np.arange(len(audio))/rate)/1.12,0,1)[:,None]
with wave.open('In Pairs.wav','wb') as w:
 w.setparams((2,2,rate,0,'NONE',''));w.writeframes((audio*27600/np.abs(audio).max()).astype('<i2').tobytes())
