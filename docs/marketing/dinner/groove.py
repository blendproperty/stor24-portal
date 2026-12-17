import numpy as np,wave
fs=48000
mix=np.zeros((16*fs,2));rng=np.random.default_rng(8)
def play(at,kind,vol,n=60,pan=0,d=.4):
 a=round(fs*at);t=np.arange(min(int(d*fs),len(mix)-a))/fs
 phase=2*np.pi*t*440*2**((n-69)/12);noise=rng.normal(0,1,len(t))
 if kind=='kick':v=np.sin(2*np.pi*(49*t+2.2*(1-np.exp(-42*t))))*np.exp(-13*t)
 if kind=='hat':v=np.diff(noise,prepend=0)*np.exp(-47*t)*.34
 if kind=='rim':v=(np.sin(phase*2.17)+np.sin(phase*3.16)*.6+.53*noise)*np.exp(-47*t)
 if kind=='bass':v=(np.sin(phase)+.38*np.sin(2*phase)+.09*np.sin(3*phase))*np.exp(-3*t)
 if kind=='pluck':v=(np.sin(phase+1.5*np.exp(-15*t)*np.sin(2*phase))+.27*np.sin(2.003*phase))*np.exp(-6*t)
 if kind=='keys':v=(np.sin(phase+.48*np.exp(-4*t)*np.sin(phase*3))+.48*np.sin(phase*1.004))*np.exp(-2.7*t)
 if kind=='pop':v=np.sin(phase*(1+.5*np.exp(-25*t)))*np.exp(-23*t)
 v*=np.minimum(1,t*600)*np.clip((d-t)*28,0,1)
 mix[a:a+len(t)]+=v[:,None]*[vol*(1-pan),vol*(1+pan)]
for bar,(root,ch) in enumerate([(38,[54,57,61,64]),(35,[54,57,59,62]),(40,[55,59,62,66]),(33,[55,59,61,64]),(38,[54,57,61,64]),(35,[54,57,59,62]),(40,[55,59,62,66]),(38,[54,57,61,64])]):
 st=bar*2
 for off in ([0,.75,1,1.75] if bar not in [4,7] else [0]):
  play(st+off,'kick',.36)
 for off in ([.5,1.5] if bar!=7 else [.5]):
  play(st+off,'rim',.108,54,-.1)
 if bar!=7:
  for j in range(8):play(st+j*.25+.012*(j%2),'hat',.089 if j%2 else .041,pan=.24*(-1)**j)
 for off,shift in ([(0,0),(.76,7),(1.26,12),(1.75,7)] if bar!=7 else [(0,0)]):
  play(st+off,'bass',.226,root+shift,0,.74 if off==0 else .22)
 for off in ([0,.77,1.5] if bar not in [4,7] else [0,1] if bar==4 else [0]):
  for j,n in enumerate(ch):play(st+off+.012*j,'keys',.069,n,(j-1.5)*.23,1.4 if bar in [4,7] else .43)
for i,n in enumerate([69,73,76,78,76,73,71,69,71,74,78,76,73,71,69,64,66,69,73,76,78,81,78,76,74,71,69,64,66,69,74,81]):
 if i>28:break
 at=i*.5+(.24 if i%4==1 else 0)
 play(at,'pluck',.108,n,.15,.72)
 play(at+.375,'pluck',.026,n,-.4,.5)
for j in range(8):play(2+.25*j,'pop',.09,[51,55,58,62][j%4],.28*(-1)**j)
for k in [3179,6453,9202]:mix[k:]+=mix[:-k,::-1]*.065
mix*=np.minimum(1,(16-np.arange(len(mix))/fs)/.72)[:,None]
mix=np.tanh(mix*1.7)
with wave.open('After Hours.wav','wb') as w:
 w.setparams((2,2,fs,0,'NONE',''));w.writeframes((mix*30200).astype('<i2').tobytes())
