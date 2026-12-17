import numpy as np,wave
fs=48000
rng=np.random.default_rng(195)
mix=np.zeros((fs*17,2))
def note(start,n,d,level,pan,kind='celeste'):
 a=round(fs*start);t=np.arange(min(len(mix)-a,int(fs*d)))/fs
 f=440*2**((n-69)/12)
 x=2*np.pi*f*t
 if kind=='celeste':
  q=(np.sin(x)+.30*np.sin(x*2.008)*np.exp(-4*t)+.15*np.sin(x*3.992)*np.exp(-7*t)+.095*np.sin(x*6.84)*np.exp(-14*t))*(1-np.exp(-480*t))*np.exp(-2.17*t)
  q+=.008*rng.normal(size=len(t))*np.exp(-110*t)
 elif kind=='felt':
  q=sum(c*np.sin(x*i*(1+i*.00018))*np.exp(-t*(.9+i*.28)) for i,c in enumerate([0,1,.34,.18,.07,.019]) if i)*(1-np.exp(-95*t))
 else:
  q=sum(np.sin(x*k+.06*np.sin(t*29))*v for k,v in [(1,.51),(.996,.32),(1.004,.32),(2,.11),(3,.055)])
  q*=np.sin(np.pi*t/d)**1.35
 q*=np.clip((d-t)*7,0,1)
 mix[a:a+len(t)]+=level*q[:,None]*np.sqrt([1-pan,1+pan])
for i,ch in enumerate([[50,57,62,66,69],[45,52,61,64,69],[47,54,59,62,66],[43,50,59,62,66],[43,50,57,59,62],[45,52,57,61,64],[50,57,62,66,69],[38,50,57,62,66]]):
 st=2*i
 for j,n in enumerate(ch):
  if i>=2:note(st+.028*j,n,3.05,.052 if j else .094,(j-2)*.28,'pad')
  if i>0 or j>1:note(st+[0,.49,1,1.49,1.75][j],n,2.4,.093 if j==0 else .056,(j-2)*.26,'felt')
for t,n in [(0,78),(.5,81),(1.25,85),(2,83),(2.75,81),(3.5,76),(4,78),(4.5,74),(5.25,73),(6,71),(7.25,74),(7.5,76),(8,78),(8.5,81),(9.25,86),(10,85),(10.75,83),(11.25,81),(12,78),(12.5,81),(13,85),(14,86),(14.5,81),(15,78)]:
 note(t+.035,n,2.8,.117 if t%1==0 else .081,.29*np.sin(t*2))
for i in range(12):
 delay=int(fs*(.054+.053*i+rng.uniform(0,.021)))
 mix[delay:]+=mix[:-delay,::-1]*.068*np.exp(-i/9)
mix*=np.clip((17-np.arange(len(mix))/fs)/1.43,0,1)[:,None]**2
mix=.79*mix/np.max(np.abs(mix))
with wave.open('Little Steps.wav','wb') as w:
 w.setparams((2,2,fs,0,'NONE',''));w.writeframes((mix*32767).astype('<i2').tobytes())
