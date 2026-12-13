"""Run from repository root. Requires Python, Playwright, Chromium, Pillow, numpy, ffmpeg and Inter."""
import os
import json, subprocess, wave, math, sys
from pathlib import Path
from functools import lru_cache
import numpy as np
from PIL import Image,ImageDraw,ImageFont
from playwright.sync_api import sync_playwright
from io import BytesIO
data=json.loads(Path('examples/havochl.result.json').read_text())
shots={}; points={}
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROME'))
 p=b.new_page(viewport={'width':560,'height':920},device_scale_factor=2)
 p.set_content("""<style>body{margin:26px;color:#111820;font:20px/1.55 Arial}header{font-size:16px;margin-bottom:18px;color:#536471}strong{color:#111820}i{font-style:normal;color:#1485cd}</style>
 <article><header><strong>Havoc.hl</strong>　@Havochl_　·　12 Dec 2026　·　Excerpt</header><div lang="en"><i>$SOL</i> mcap is at $34B<br><i>$HYPE</i> mcap is $18B<br><br>roughly we have a 16x trade here that puts us at <i>$1,000</i> per <i>$HYPE</i></div></article>""")
 p.add_style_tag(path='extension/content.css')
 def snap(k):
  shots[k]=Image.open(BytesIO(p.screenshot())).convert('RGB')
 snap('before')
 p.evaluate("""d=>{window.chrome={storage:{local:{get:(o,f)=>setTimeout(()=>f(o),10)},onChanged:{addListener(){}}},runtime:{sendMessage:(m,f)=>setTimeout(()=>f({ok:true,body:{result:d}}),15)}}}""",data)
 p.add_script_tag(path='extension/content.js')
 p.wait_for_selector('.rcpt-off')
 snap('post')
 for k,sel in [('off','.rcpt-off'),('ok','.rcpt-checks'),('opinion','.rcpt-vague'),('sources','summary')]:
  loc=p.locator(sel);box=loc.bounding_box()
  points[k]=tuple(round(2*(box[a]+box[c]*w)) for a,c,w in [('x','width',.78 if k!='sources' else .12),('y','height',.8)])
  if k=='sources':loc.click()
  else:loc.hover()
  snap(k)
 b.close()
print(points,flush=True)
if 'inspect' in sys.argv:
 for k,s in shots.items():s.resize((560,920)).save('/tmp/'+k+'.png')
 quit()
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
def frame(t):
 global im,d
 im=Image.new('RGB',(W,H),ink);d=ImageDraw.Draw(im)
 logo(90,69,56,mint,ink);txt(165,74,'Receipts',50)
 txt(1310,88,'CHROME EXTENSION    /    REPLAY',28,muted,'m')
 d.line((90,167,1830,167),'#34384e',2)
 d.line((90,964,1830,964),'#34384e',3)
 d.line((90,964,90+1740*t/duration,964),mint,4)
 txt(90,999,'12 DEC 2026    /    X',25,muted,'m')
 txt(1500,999,'DATA  /  CoinGecko',27,muted,'m')
 if t<5 or t>=30:
  end=t>=30;u=t-30 if end else t
  y=round(45*(1-ease(u/.6)))
  txt(92,295+y,'GITHUB   /   INSTALL GUIDE' if end else 'HYPERLIQUID   /   MARKET CAP',32,mint,'m')
  if end:
   txt(86,396+y,'Receipts',164)
   txt(92,625,'Check crypto claims on X.',57,paper,'r')
   txt(92,759,'github.com/vdimarco/receipts',44,mint,'m')
  else:
   txt(78,385+y,'$18B?',219)
   txt(92,694,'Does the number in',60,paper,'r')
   txt(92,773,'this post check out?',60,paper,'r')
  x=990; top=round(245+140*(1-ease(u/.55))+7*math.sin(u*1.4))
  d.rectangle((x,top,1820,top+620),paper)
  for i in range(42):
   for y in (top,top+620):d.ellipse((x+i*20-6,y-6,x+i*20+6,y+6),ink)
  txt(1050,top+65,'COINGECKO   /   09:21 UTC' if end else 'X   /   @Havochl_',35,ink,'m')
  for i in range(36):d.line((1050+i*20,top+151,1060+i*20,top+151),ink,3)
  for j,(name,price) in enumerate([('$SOL','$34B'),('$HYPE','$18B')]):
   yy=top+207+j*130
   if j:d.rectangle((1034,yy-26,1770,yy+86),mint if end else '#ffbbab')
   txt(1050,yy,name,63,ink)
   s=(['$34.32B','$14.25B'][j] if end else price)
   txt(1745-font(63,'b').getlength(s),yy,s,63,ink)
  for i in range(118):
   a=1050+i*6
   if (i*13%17)<10:d.rectangle((a,top+490,a+2+i%4,top+551),ink)
  return im
 scenes=[
 (5,'01   /   ON X',['Check claims','on X.'],['Receipts marks each','claim as you read.'],mint),
 (10,'02   /   HYPERLIQUID',['$14.25B'],['The post put the market','cap $3.75B too high.'],coral),
 (15,'03   /   SOLANA',['$34.32B'],['The $34B claim was','within 1% of the data.'],mint),
 (20,'04   /   FORECAST',['$1,000?'],['Market data can’t verify','a price prediction.'],muted),
 (25,'05   /   SOURCES',['Source 5'],['Open the list to see','which CoinGecko call','checked $HYPE.'],mint)]
 start,tag,title,sub,c=scenes[int((t-5)//5)];u=t-start
 y=round(42*(1-ease(u/.48)))
 txt(90,320+y,tag,32,c,'m')
 for j,line in enumerate(title):txt(84,414+y+j*90,line,81 if start==5 else 121,paper)
 for j,line in enumerate(sub):txt(91,(650 if start==5 else 612)+j*60,line,44,muted,'r')
 if start==10:txt(91,796,'AT POST TIME   09:21 UTC',30,coral,'m')
 if start==25:txt(91,833,'FETCHED        23:10 UTC',30,mint,'m')
 y=round(217+80*(1-ease((t-5)/.55)))
 shift=round(120*ease((t-24.3)/1.1)+435*ease((t-26.45)/1.35))
 k='before' if t<6.5 else 'off' if 10<=t<14.45 else 'ok' if 15<=t<19.25 else 'opinion' if 20<=t<24.25 else 'sources' if t>=26.25 else 'post'
 panel=shots[k].crop((0,shift,1120,shift+700))
 if 6.5<=t<7.1:
  a=int(700*ease((t-6.5)/.6))
  panel.paste(shots['before'].crop((0,a,1120,700)),(0,a));ImageDraw.Draw(panel).line((0,a,1120,a),mint,6)
 if t>=27.8:
  z=ImageDraw.Draw(panel,'RGBA');z.rounded_rectangle((130,535,1021,646),12,(44,224,133,43),'#129663',3)
 mask=Image.new('L',panel.size);ImageDraw.Draw(mask).rounded_rectangle((0,0,1119,699),26,255)
 im.paste(panel,(710,y),mask)
 if t>=8 and t<26.8:
  a,b=865,495
  # Scroll the article just enough to reach its disclosure control.
  for time,key,span in [(10,'off',1.35),(15,'ok',.55),(20,'opinion',.75),(26.25,'sources',2)]:
   v=ease((t-time+span)/span);A,B=points[key];a+=(A-a)*v;b+=(B-b)*v
  X=710+int(a);Y=y+int(b)-shift
  if Y<y+700:
   poly=[(X+i,Y+j) for i,j in [(0,0),(5,49),(16,37),(26,56),(36,51),(26,32),(43,31),(0,0)]]
   d.polygon(poly,ink);d.line(poly,'white',3)
 return im
if 'preview' in sys.argv:
 a=Image.new('RGB',(1280,1440))
 for i,t in enumerate([3,8,12,17,22,26.25,29,33]):a.paste(frame(t).resize((640,360)),(640*(i%2),360*(i//2)))
 a.save('/tmp/proof.jpg',quality=92);quit()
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
with wave.open('/tmp/receipts-score.wav','wb') as wav:
 wav.setparams((1,2,rate,0,'NONE','NONE'));wav.writeframes((mix/max(abs(mix))*27800).astype('<i2').tobytes())
proc=subprocess.Popen('ffmpeg -loglevel error -y -f rawvideo -pix_fmt rgb24 -s 1920x1080 -r 30 -i - -i /tmp/receipts-score.wav -c:v libx264 -preset veryfast -crf 16 -threads 5 -pix_fmt yuv420p -c:a aac -b:a 160k -movflags +faststart docs/Receipts.mp4'.split(),stdin=subprocess.PIPE)
for j in range(duration*fps):
 proc.stdin.write(frame(j/fps).tobytes())
proc.stdin.close()
sys.exit(proc.wait())
