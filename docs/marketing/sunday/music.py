import numpy as np, wave
sr=48000
buf=np.zeros((21*sr,2));rng=np.random.default_rng(341)
def tone(t,n,vol,d=3.6,bow=False):
 a=round(t*sr);u=np.arange(min(len(buf)-a,round(d*sr)))/sr;f=440*2**((n-69)/12);x=2*np.pi*f*u
 pan=(n-60)/80
 if not bow:
  y=np.zeros_like(u)
  for k,amp in enumerate([1,.48,.24,.122,.072,.048,.026,.018,.01,.006],1):
   h=x*k*np.sqrt(1+.000115*k*k)
   y+=amp*(np.sin(h)+.4*np.sin(h*1.00114)+.32*np.sin(h*.9991))*np.exp(-u*(.65+.013*(n-45)+.173*k))
  y*=1-np.exp(-210*u)
  y+=.014*rng.normal(size=len(x))*np.exp(-63*u)
 else:
  h=x+.29*np.sin(2*np.pi*4.7*u)*np.minimum(1,u*1.5)
  y=sum((np.sin(k*h)+.67*np.sin(k*h*.997+1.3)+.44*np.sin(k*h*1.0035))/(k**1.56) for k in range(1,10))
  y*=np.sin(np.pi*u/d)**1.32
 y*=np.clip((d-u)/.33,0,1)
 buf[a:a+len(u)]+=vol*y[:,None]*[1-pan,1+pan]
phrase=[(0,64),(.5,67),(1,71),(1.75,69),(2.25,67),(3,64),(3.5,62)]
for t,n in phrase:
 tone(t,n,.133 if t in [0,1,3] else .094,2.6)
 tone(t+12,n,.138,3.5)
for t,n in [(0,48),(.05,55),(1.76,50),(2.26,57),(3,43),(6.65,40),(7.23,47),(8,45),(8.74,52),(9.24,60),(10,41),(10.5,48),(11.1,55),(12,48),(12.52,55),(13.28,60),(13.75,45),(14.2,52),(15,41),(15.52,48),(16,43),(16.49,50),(17,36),(17.06,48),(17.15,55),(17.27,64),(18,67),(18.76,72)]:
 tone(t,n,.066 if t<12 else .074)
for t,ch,d in [(5.25,[40,47],4),(7.3,[45,52,60],3.5),(9.34,[41,48,57],3.6),(11.45,[48,55,64],3.3),(13.18,[45,52,60],3.5),(14.8,[41,48,57],2.4),(15.86,[43,50,59],2),(16.8,[36,48,55,64],4.18)]:
 for j,n in enumerate(ch):tone(t+.045*j,n,.036 if j else .054,d,True)
for t,n in [(16,62),(16.48,59),(17,60)]:tone(t,n,.1)
dry=buf.copy()
for k in range(64):
 delay=round(sr*(.031+.017*k+rng.uniform(0,.012)))
 buf[delay:]+=dry[:-delay,::-1]*rng.uniform(.045,.105)*np.exp(-k/17)
buf*=np.clip((21-np.arange(len(buf))/sr)/1.22,0,1)[:,None]**2
buf=.83*buf/np.max(np.abs(buf))
with wave.open('Her Song.wav','wb') as w:
 w.setparams((2,2,sr,0,'NONE',''));w.writeframes((buf*32767).astype('<i2').tobytes())
