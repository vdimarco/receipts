import subprocess, sys, wave
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from functools import lru_cache
W,H=1920,1080
fps=30
duration=35
ink='#101324'; mint='#97f4c6'; coral='#ff947d'; paper='#f9f9f1'; muted='#b9bfd6'
def ease(x):
 x=min(1,max(0,x));return x*x*(3-2*x)
@lru_cache(None)
def font(n,w):
 return ImageFont.truetype(subprocess.check_output(['fc-match','-f','%{file}',{'b':'Inter:style=Bold','r':'Inter','m':'DejaVu Sans Mono'}[w]]).decode(),n)
@lru_cache(200)
def label(s,n,w,c):
 f=font(n,w);a=Image.new('RGBA',(int(f.getlength(s))+30,n*2));ImageDraw.Draw(a).text((10,0),s,font=f,fill=c,anchor='lt');return a
def txt(x,y,s,n,c=paper,w='b'):
 a=label(s,n,w,c);im.paste(a,(int(x)-10,int(y)),a)
def logo(x,y,sz,col,bg):
 d.polygon([(x,y),(x+sz,y),(x+sz,y+sz)]+[(x+sz*i/6,y+sz*(1-.14*(i%2))) for i in range(5,-1,-1)],col)
 d.line([(x+.22*sz,y+.42*sz),(x+.41*sz,y+.6*sz),(x+.78*sz,y+.23*sz)],bg,int(sz*.105),joint='curve')
dust,pranay=[Image.open('docs/screenshots/'+n+'.png').convert('RGB') for n in ('dusts','pranay')]
def frame(t):
 global im,d
 im=Image.new('RGB',(W,H),ink);d=ImageDraw.Draw(im)
 logo(82,65,56,mint,ink);txt(157,70,'Receipts',50)
 txt(1335,86,'X SCREENSHOTS  /  12 DEC 2026',27,muted,'m')
 d.line((82,161,1838,161),'#34384e',2)
 d.line((82,963,1838,963),'#34384e',3)
 d.line((82,963,82+1756*t/duration,963),mint,4)
 txt(82,998,'CHROME EXTENSION',25,muted,'m')
 txt(1500,998,'DATA  /  CoinGecko',27,muted,'m')
 if t>=30.55:
  y=int(45*(1-ease((t-30.55)/.48)))
  logo(848,264+y,224,mint,ink)
  for s,n,yy,col,w in [('Receipts',141,544,paper,'b'),('github.com/vdimarco/receipts',53,762,mint,'m')]:
   txt(960-font(n,w).getlength(s)/2,yy+y,s,n,col,w)
  return im
 scenes=[
 (0,'BTC   /   24 HOURS','+1.7%?','How much did','Bitcoin gain?',paper),
 (4.35,'ON X','Receipts','Look for the marks','inside the post.',mint),
 (8.41,'BTC   /   PRICE','$47,609','Within 1% of the','CoinGecko price.',mint),
 (12.0,'BTC   /   24 HOURS','+1.7%','Hover over the','red number.',coral),
 (13.46,'COINGECKO   /   24H','+5.1%','The post said','+1.7%.',coral),
 (17.1,'HYPE   /   PRICE','$60.28','Hover over the','green price.',mint),
 (22.02,'AT POST TIME','$60.05','The tooltip names','the source.',mint),
 (26.15,'UNDER THE POST','7 sources','Open the list to','see each request.',mint)]
 start,tag,title,line,line2,col=[s for s in scenes if s[0]<=t][-1]
 y=round(32*(1-ease((t-start)/.42)))
 txt(80,310+y,tag,30,col,'m');txt(76,414+y,title,103,col)
 txt(82,595+y,line,46,paper,'r');txt(82,660+y,line2,46,paper,'r')
 txt(82,842,'@DustsCapital' if t<17.1 else '@pranaycrypto',32,muted,'m')
 x=664;top=216
 d.rounded_rectangle((x-36,top-29,x+1170,top+693),28,'white')
 shift=round(1110*ease((t-26.2)/1.42))
 shot=dust if t<17.1 else pranay
 im.paste(shot.crop((0,shift,1134,shift+665)),(x,top))
 # Editorial pointer over original captures
 def pointer(X,Y):
  pts=[(x+X+i,top+Y+j) for i,j in [(0,0),(5,49),(16,37),(26,56),(36,51),(26,32),(43,31),(0,0)]]
  d.polygon(pts,ink);d.line(pts,'white',3)
 if 1.4<t<17.1:
  u=ease((t-1.4)/1.2); v=ease((t-6.7)/1.3)-ease((t-10.7)/1.12)
  pointer(round(930-791*u+92*v),round(483-202*u-49*v))
 if 18.1<t<25.9:
  v=ease((t-18.1)/1.4);pointer(round(980-708*v),round(550-317*v))
 if 27.65<t:
  v=ease((t-27.65)/.84);pointer(round(640-510*v),round(545-184*v))
 return im
if 'preview' in sys.argv:
 a=Image.new('RGB',(1280,1440))
 for i,t in enumerate([3,9,12.5,15,19.8,24,29,33]):a.paste(frame(t).resize((640,360)),(640*(i%2),360*(i//2)))
 a.save('/tmp/proof2.jpg',quality=92);quit()
# Original 96 bpm cue. Soft keys, plucked bass, ticks and a two-note close.
rate=48000
mix=np.zeros(rate*duration)
rng=np.random.default_rng(17)
def note(start,key,vol,length,mode='key'):
 i=int(start*rate);a=mix[i:i+int(length*rate)]
 t=np.arange(len(a))/rate
 f=440*2**((key-69)/12)
 ph=2*np.pi*f*t
 if mode=='key':v=np.sin(ph+.42*np.sin(2*ph)*np.exp(-9*t))+.16*np.sin(2.003*ph)
 if mode=='bass':v=np.sin(ph)+.20*np.sin(2*ph)
 if mode=='kick':v=np.sin(2*np.pi*(53*t+2.7*(1-np.exp(-34*t))))
 if mode=='tick':v=np.diff(rng.standard_normal(len(a)+1))*.31
 a+=vol*v*np.exp(-4*t/length)*np.minimum(1,t*(900 if mode!='key' else 145))*np.minimum(1,(length-t)*60)
for bar in range(14):
 at=2.5*bar
 root,keys=[(38,[57,60,64,65]),(34,[53,57,60,62]),(41,[57,60,64,67]),(36,[55,58,62,64])][bar%4]
 if bar==13:break
 for j,k in enumerate(keys):note(at+.032*j,k,.062,2.8)
 note(at,root,.16,1.9,'bass')
 if 1<bar<12:
  note(at+1.5625,root+7,.108,.82,'bass')
  for beat in [0,1.5625]:note(at+beat,40,.23,.39,'kick')
  for j in range(1,8):note(at+j*.3125,0,.055 if j in (2,6) else .025,.14 if j%2==0 else .075,'tick')
 if bar%2==0:
  for j,k in enumerate([keys[-1],keys[1],keys[2]]):note(at+[.3125,.9375,1.875][j],k+12,.063,1.28)
for a,k in [(6.5,74),(6.68,81),(10,65),(15,76),(20,72),(26.25,79),(30,74),(30.3125,81),(32.5,74)]:
 note(a,k,.087,1.5);note(a,0,.095,.06,'tick')
mix+=.17*np.roll(mix,22500)
mix[-rate*2:]*=np.linspace(1,0,rate*2)
import soundfile as sf
from pathlib import Path
mix*=.22
for j,start in enumerate([.28,4.49,8.56,13.64,17.31,22.24,26.55,30.95]):
 v,sr=sf.read(Path(sys.argv[1])/f'take{j}.wav')
 v=np.interp(np.arange(0,len(v),sr/rate),np.arange(len(v)),v)
 v=np.tanh(v*.162/np.sqrt(np.mean(v*v)))
 a=round(start*rate)
 mix[a:a+len(v)]+=v
with wave.open('/tmp/receipts-score.wav','wb') as wav:
 wav.setparams((1,2,rate,0,'NONE','NONE'));wav.writeframes((mix/max(abs(mix))*27800).astype('<i2').tobytes())
proc=subprocess.Popen('ffmpeg -loglevel error -y -f rawvideo -pix_fmt rgb24 -s 1920x1080 -r 30 -i - -i /tmp/receipts-score.wav -c:v libx264 -preset veryfast -crf 18 -threads 5 -pix_fmt yuv420p -c:a aac -b:a 160k -movflags +faststart docs/Receipts-walkthrough.mp4'.split(),stdin=subprocess.PIPE)
for j in range(duration*fps):
 proc.stdin.write(frame(j/fps).tobytes())
proc.stdin.close()
sys.exit(proc.wait())
