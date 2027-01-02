/* Draws the photo booth slip as a black and white picture for a slip printer.
   BoothSlip.make(template, photos, link) -> canvas, 576 dots wide (80 mm) or 384 (58 mm).
   BoothSlip.colour(template, photos) -> the same slip in colour, 1152 wide, for the download page.
   The template is the file saved by the "Photo booth slip" design page. Needs qrcode.js. */
window.BoothSlip = (() => {
let S, photos = [];
const imgs = new Map(), SAMPLE = [], SAMPLE_LINK = '', say = () => {};
const HUE = { ink: '#10292e', panel: '#0b4f5c', PMS: '#11867f', tDCS: '#5b3fa8' };      // set from event.json
const FONT = '"IBM Plex Sans Thai",sans-serif';
const cv=(w,h)=>{const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h));return c};

/* ---------- picture to printer dots ---------- */
function tone(c,light,contrast){            // returns grey values 0..255, levelled and sharpened
  const x=c.getContext('2d'),w=c.width,h=c.height,d=x.getImageData(0,0,w,h).data,n=w*h,g=new Float32Array(n),hist=new Uint32Array(256);
  for(let i=0;i<n;i++){const v=.299*d[i*4]+.587*d[i*4+1]+.114*d[i*4+2];g[i]=v;hist[v|0]++}
  let lo=0,hi=255,a=0;while(lo<254&&(a+=hist[lo])<n*.01)lo++;a=0;while(hi>lo+1&&(a+=hist[hi])<n*.01)hi--;
  if(hi-lo<60){hi=Math.min(255,lo+60)}
  const gam=Math.pow(2,-(light+18)/50),k=1+contrast/60,o=new Float32Array(n);
  for(let i=0;i<n;i++){let v=Math.min(1,Math.max(0,(g[i]-lo)/(hi-lo)));v=Math.pow(v,gam);g[i]=((v-.5)*k+.5)*255}
  for(let y=0;y<h;y++)for(let q=0;q<w;q++){const i=y*w+q;
    const s=(g[y*w+Math.max(0,q-1)]+g[y*w+Math.min(w-1,q+1)]+g[Math.max(0,y-1)*w+q]+g[Math.min(h-1,y+1)*w+q])/4;
    o[i]=Math.min(255,Math.max(0,g[i]+(g[i]-s)*.9))}
  return o}
function dots(g,w,h,style){                 // 1 = black dot
  const o=new Uint8Array(w*h);
  if(style==='dot'){const P=6,T=[];for(let y=0;y<P;y++)for(let x=0;x<P;x++)T.push((Math.cos((x+.5)/P*2*Math.PI)+Math.cos((y+.5)/P*2*Math.PI)+2)/4);
    const r=[...T].map((v,i)=>[v,i]).sort((a,b)=>a[0]-b[0]),K=[];r.forEach(([,i],n)=>K[i]=(n+.5)/r.length*255);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const u=(x+y)%P,v=(x-y+P*h)%P;o[y*w+x]=g[y*w+x]<K[v*P+u]?1:0}return o}
  const e=Float32Array.from(g),add=(x,y,v)=>{if(x>=0&&x<w&&y<h)e[y*w+x]+=v};
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const v=e[y*w+x],b=v<128;o[y*w+x]=b?1:0;const r=v-(b?0:255);
    if(style==='atk'){const q=r/8;add(x+1,y,q);add(x+2,y,q);add(x-1,y+1,q);add(x,y+1,q);add(x+1,y+1,q);add(x,y+2,q)}
    else{add(x+1,y,r*7/16);add(x-1,y+1,r*3/16);add(x,y+1,r*5/16);add(x+1,y+1,r/16)}}
  return o}
function paint(o,w,h){const c=cv(w,h),x=c.getContext('2d'),im=x.createImageData(w,h);for(let i=0;i<w*h;i++){im.data[i*4]=im.data[i*4+1]=im.data[i*4+2]=o[i]?0:255;im.data[i*4+3]=255}x.putImageData(im,0,0);return c}
function cover(im,w,h){const c=cv(w,h),x=c.getContext('2d',{willReadFrequently:true}),iw=im.naturalWidth||im.width,ih=im.naturalHeight||im.height,k=Math.max(w/iw,h/ih);x.imageSmoothingQuality='high';x.fillStyle='#fff';x.fillRect(0,0,w,h);x.drawImage(im,(w-iw*k)/2,(h-ih*k)*.4,iw*k,ih*k);return c}
const photo=(im,w,h)=>{w=Math.round(w);h=Math.round(h);return paint(dots(tone(cover(im,w,h),S.light,S.contrast),w,h,S.style),w,h)};

function logo(l,bw,bh,colour){                     // trims the empty edge, fits the box, turns black and white
  const im=imgs.get(l.src);if(!im)return null;
  const iw=im.naturalWidth||im.width||600,ih=im.naturalHeight||im.height||300,rev=l.mode==='rev',q=Math.min(1,900/Math.max(iw,ih)),c=cv(iw*q,ih*q),x=c.getContext('2d',{willReadFrequently:true});
  x.fillStyle=rev?'#000':'#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(im,0,0,c.width,c.height);
  let d=x.getImageData(0,0,c.width,c.height).data,X0=c.width,Y0=c.height,X1=-1,Y1=-1;
  const ink=i=>rev?Math.max(d[i],d[i+1],d[i+2])>60:Math.min(d[i],d[i+1],d[i+2])<215;
  for(let y=0;y<c.height;y++)for(let p=0;p<c.width;p++)if(ink((y*c.width+p)*4)){if(p<X0)X0=p;if(p>X1)X1=p;if(y<Y0)Y0=y;if(y>Y1)Y1=y}
  if(X1<0)return null;
  const tw=X1-X0+1,th=Y1-Y0+1,k=Math.min(bw/tw,bh/th),w=Math.max(1,Math.round(tw*k)),h=Math.max(1,Math.round(th*k)),f=cv(w,h),y=f.getContext('2d',{willReadFrequently:true});
  y.imageSmoothingQuality='high';y.fillStyle=rev?'#000':'#fff';y.fillRect(0,0,w,h);y.drawImage(c,X0,Y0,tw,th,0,0,w,h);
  if(colour&&!rev)return f;                 // a white logo keeps its black version, or it would vanish on white
  d=y.getImageData(0,0,w,h).data;const o=new Uint8Array(w*h);
  if(l.mode==='shade'){const g=new Float32Array(w*h);for(let i=0;i<w*h;i++)g[i]=.299*d[i*4]+.587*d[i*4+1]+.114*d[i*4+2];return paint(dots(g,w,h,'fs'),w,h)}
  for(let i=0;i<w*h;i++){const a=d[i*4],b=d[i*4+1],e=d[i*4+2];o[i]=rev?(Math.max(a,b,e)>128?1:0):(Math.min(a,b,e)<160?1:0)}
  return paint(o,w,h)}

/* ---------- the slip ---------- */
function makeSlip(forPrint,guestLink,colour){     // the booth page passes each guest's own download link
  const W=colour?1152:S.paper==='80'?576:384,s=W/576,INK=colour?HUE.ink:'#000',PANEL=colour?HUE.panel:'#000',LONG=colour?12000:6000,z=(n,min)=>Math.max(min||0,Math.round(n*s)),c=cv(W,LONG),x=c.getContext('2d');let y=z(8);
  x.fillStyle='#fff';x.fillRect(0,0,W,LONG);x.fillStyle=INK;x.textBaseline='alphabetic';
  const fit=(t,wt,px,max,min)=>{do{x.font=`${wt} ${px}px ${FONT}`;if(x.measureText(t).width<=max)break;px--}while(px>min);return px};
  const wrap=(t,max)=>{const seg=window.Intl&&Intl.Segmenter?[...new Intl.Segmenter('th',{granularity:'word'}).segment(t)].map(a=>a.segment):t.split(/(?<= )/),L=[''];for(const a of seg){const k=L.length-1;if(L[k]&&x.measureText(L[k]+a).width>max)L.push(a.trimStart());else L[k]+=a}return L.map(a=>a.trim()).filter(Boolean)};
  const line=(t,wt,px,min,gap)=>{if(!t.trim())return;let p=fit(t,wt,z(px,min),W-4,Math.max(min,z(px*.82)));x.textAlign='center';for(const a of wrap(t,W-4)){y+=Math.round(p*1.38);x.fillText(a,W/2,y-Math.round(p*.3))}y+=z(gap)};
  const ghost=(a,b,w,h,t)=>{x.save();x.setLineDash([8,6]);x.lineWidth=2;x.strokeStyle='#9a9a9a';x.strokeRect(a+1,b+1,w-2,h-2);x.fillStyle='#777';x.textAlign='center';x.font=`500 ${z(20,15)}px ${FONT}`;x.fillText(t,a+w/2,b+h/2+6);x.restore()};

  // host logos
  const H=S.hosts.slice(0,4),hh=z(92);
  if(H.length){const g=z(28),bw=(W-g*(H.length-1))/H.length,L=H.map(l=>logo(l,bw,hh,colour)).filter(Boolean),tot=L.reduce((a,l)=>a+l.width,0)+g*(L.length-1);let a=Math.round((W-tot)/2);for(const l of L){x.drawImage(l,a,Math.round(y+(hh-l.height)/2));a+=l.width+g}y+=hh+z(18)}
  else if(!forPrint){const g=z(16),bw=(W-2*g)/3;for(let i=0;i<3;i++)ghost(Math.round(i*(bw+g)),y,Math.round(bw),hh,'Host logo');y+=hh+z(18)}

  // title panel
  if(S.title.trim()||S.sub.trim()||S.art!=='none'){
    const h=z(190),art=S.art!=='none';x.save();x.beginPath();x.rect(0,y,W,h);x.clip();x.fillStyle=PANEL;x.fillRect(0,y,W,h);x.strokeStyle='#fff';x.fillStyle='#fff';
    if(S.art==='coil'){const r=z(74),cx=W-z(84);x.lineWidth=z(5,3);for(const e of[-1,1])for(let k=r-z(3);k>z(16);k-=z(13,9)){x.beginPath();x.arc(cx,y+h/2+e*r,k,0,7);x.stroke()}}
    if(S.art==='head'){const k=s*.9,a=W-z(182),b=y+z(30);x.lineWidth=z(5,3);x.lineJoin=x.lineCap='round';const P=new Path2D('M40 176C40 150 22 138 18 104C12 50 48 12 92 12C138 12 162 44 160 82C160 92 172 106 174 112C175 118 162 118 161 122C160 130 162 146 150 148C138 150 128 146 124 156L122 176');x.save();x.translate(a,b);x.scale(k,k);x.lineWidth=5;x.stroke(P);
      x.beginPath();x.moveTo(60,30);x.bezierCurveTo(66,0,40,-10,30,-40);x.moveTo(126,30);x.bezierCurveTo(124,0,150,-10,160,-40);x.stroke();
      for(const [u,v,pl] of [[62,38,1],[124,36,0]]){x.fillStyle='#fff';x.beginPath();x.roundRect(u-21,v-15,42,30,7);x.fill();x.fillStyle=PANEL;x.fillRect(u-9,v-2.5,18,5);if(pl)x.fillRect(u-2.5,v-9,5,18)}x.restore()}
    const room=art?W-z(200):W-z(44);x.fillStyle='#fff';x.textAlign='left';
    let p=fit(S.title,700,z(68),room,z(30,20));const tl=wrap(S.title,room).slice(0,2);if(tl.length>1)p=fit(tl[0],700,Math.min(p,z(50)),room,18);
    x.font=`600 ${z(24,17)}px ${FONT}`;const sl=S.sub.trim()?wrap(S.sub,room).slice(0,3):[],sh=z(31,21),th=tl.length*p*1.16+sl.length*sh;let b=y+(h-th)/2+p*.9;
    x.font=`700 ${p}px ${FONT}`;for(const t of tl){x.fillText(t,z(22),Math.round(b));b+=p*1.16}b+=-p*.9+z(20,15)+z(4);x.font=`600 ${z(24,17)}px ${FONT}`;for(const t of sl){x.fillText(t,z(22),Math.round(b));b+=sh}
    x.restore();y+=h+z(14)}

  // photos
  const ph=i=>photos.length?photos[i%photos.length]:SAMPLE[i%SAMPLE.length];
  const pic=(i,w,h,a,b)=>{const t=z(3,2);if(colour){x.drawImage(cover(ph(i),w,h),a,b);return}x.drawImage(photo(ph(i),w,h),a,b);x.lineWidth=t;x.strokeStyle='#000';x.strokeRect(a+t/2,b+t/2,w-t,h-t)};
  const waves=(kind)=>{const h=z(46,34),m=y+h/2,x0=z(74,56);x.textAlign='left';x.font=`700 ${z(24,17)}px ${FONT}`;const hue=colour?HUE[kind]:'#000';x.fillStyle=hue;x.fillText(kind,0,m+z(9,6));x.fillStyle=INK;x.lineWidth=z(4,3);x.lineJoin='miter';x.strokeStyle=hue;x.beginPath();const a=z(13,10);
    if(kind==='PMS'){x.moveTo(x0,m);const n=9,w=(W-x0)/n;for(let i=0;i<n;i++){const u=x0+i*w;x.lineTo(u+w*.3,m);x.lineTo(u+w*.42,m-a);x.lineTo(u+w*.58,m+a);x.lineTo(u+w*.7,m);x.lineTo(u+w,m)}}
    else{x.moveTo(x0,m+a);x.lineTo(x0+(W-x0)*.08,m+a);x.lineTo(x0+(W-x0)*.24,m-a);x.lineTo(x0+(W-x0)*.76,m-a);x.lineTo(x0+(W-x0)*.92,m+a);x.lineTo(W,m+a)}
    x.stroke();y+=h};
  const gap=k=>{if(S.wave==='wave')waves(k);else y+=z(14)};
  if(S.layout==='1'){const h=z(704);pic(0,W,h,0,y);y+=h;if(S.wave==='wave'){y+=z(2);waves('PMS');waves('tDCS')}}
  else if(S.layout==='4'){const g=z(12),q=Math.floor((W-g)/2),h=Math.round(q*1.12);for(let r=0;r<2;r++){for(let k=0;k<2;k++)pic(r*2+k,q,h,k*(W-q),y);y+=h;if(!r)y+=g}if(S.wave==='wave'){y+=z(2);waves('PMS');waves('tDCS')}}
  else{const h=z(384);for(let i=0;i<3;i++){pic(i,W,h,0,y);y+=h;if(i===0)gap('PMS');if(i===1)gap('tDCS')}}
  y+=z(16);

  // text
  line(S.l1,600,30,19,0);line(S.l2,700,40,25,0);line(S.l3,500,26,18,8);

  // sponsors
  const P=S.sponsors;
  if(P.length||!forPrint){
    y+=z(6);x.fillRect(0,y,W,z(3,2));y+=z(6);line(S.splabel,600,24,17,6);
    const big=P.filter(l=>l.size==='big'),sm=P.filter(l=>l.size!=='big');
    const grid=(L,n,h)=>{for(let i=0;i<L.length;i+=n){const R=L.slice(i,i+n),m=Math.max(1,R.length),g=z(24),bw=(W-g*(n-1))/n,tot=m*bw+(m-1)*g;R.forEach((l,k)=>{const im=logo(l,bw,h,colour);if(im)x.drawImage(im,Math.round((W-tot)/2+k*(bw+g)+(bw-im.width)/2),Math.round(y+(h-im.height)/2))});y+=h+z(18)}};
    grid(big,big.length===1?1:2,z(120));grid(sm,3,z(70));
    if(!forPrint&&P.length<4){const g=z(16),bw=Math.round((W-2*g)/3),h=z(70);for(let i=0;i<3;i++)ghost(Math.round(i*(bw+g)),y,bw,h,'Sponsor');y+=h+z(18)}}

  // QR: the guest's own photos, or a fixed web page
  const own=S.qrkind==='photo',link=own?(guestLink||SAMPLE_LINK):S.qrkind==='link'?S.qr.trim():'';
  if(link){try{const q=qrcode(0,'M');q.addData(unescape(encodeURIComponent(link)));q.make();const n=q.getModuleCount(),m=Math.max(4,Math.round((own?200:150)*Math.max(s,.8)/n)),e=n*m;
    y+=z(2);x.fillRect(0,y,W,z(3,2));y+=z(24);const gx=z(28),room=W-e-gx-4*m,rows=[],put=(t,wt,px)=>{if(!t.trim())return;px=fit(t,wt,px,room,Math.round(px*.8));x.font=`${wt} ${px}px ${FONT}`;for(const a of wrap(t,room).slice(0,4))rows.push({a,f:x.font,lh:px*1.4,w:x.measureText(a).width})};
    if(own){put(S.dlt,700,z(36,23));put(S.dln,500,z(23,17))}else put(S.qrt,600,z(28,18));
    const tw=Math.max(0,...rows.map(a=>a.w)),x0=rows.length?Math.round((W-e-gx-tw)/2):Math.round((W-e)/2),hT=rows.reduce((a,b)=>a+b.lh,0),hB=Math.max(e,Math.ceil(hT)),qy=Math.round(y+(hB-e)/2);
    for(let r=0;r<n;r++)for(let k=0;k<n;k++)if(q.isDark(r,k))x.fillRect(x0+k*m,qy+r*m,m,m);
    x.textAlign='left';let b=y+(hB-hT)/2;for(const a of rows){x.font=a.f;x.fillText(a.a,x0+e+gx,Math.round(b+a.lh*.74));b+=a.lh}y+=hB+z(20)}catch(_){say('That link is too long for a QR code.')}}
  y+=z(12);

  // pure black and white, trimmed to length
  const out=cv(W,y),o=out.getContext('2d',{willReadFrequently:true});o.drawImage(c,0,0);
  if(forPrint&&!colour){const im=o.getImageData(0,0,W,out.height),d=im.data;for(let i=0;i<d.length;i+=4){const v=d[i]<140?0:255;d[i]=d[i+1]=d[i+2]=v;d[i+3]=255}o.putImageData(im,0,0)}
  return out}

const load = src => imgs.has(src) ? Promise.resolve() : new Promise(r => { const i = new Image(); i.onload = () => { imgs.set(src, i); r(); }; i.onerror = () => r(); i.src = src; });
return {
  colours(c) { Object.assign(HUE, { ink: c.text || HUE.ink, panel: c.title || HUE.panel, PMS: c.PMS || HUE.PMS, tDCS: c.tDCS || HUE.tDCS }); },
  async ready(t) {
    await Promise.all([...t.hosts, ...t.sponsors].map(l => load(l.src)));
    try { await Promise.all([400, 500, 600, 700].map(w => document.fonts.load(`${w} 30px "IBM Plex Sans Thai"`, 'กขค Abc'))); } catch (e) {}
  },
  make(t, list, link) { S = t; photos = list; return makeSlip(true, link); },
  colour(t, list) { S = t; photos = list; return makeSlip(true, '', true); }
};
})();
