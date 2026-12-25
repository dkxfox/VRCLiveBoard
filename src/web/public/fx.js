// 1.5 背景动效「月光 · 月面反射(EME)」:
// 用 Apollo 11 AGC 源码图案绘制一轮由真实月面亮度塑形的超级月亮；下方左右各一根天线，
// 金色 V 形无线电路径经月面反射点把两天线连起来。鼠标移到路径上会显示平时藏起来的
// S-BAND ANTENNA (R05) 源代码摘录。
// 数据: window.__VRCB_AGC_BG (agc-bg-data.js，源: docs/AGC-APOLLO-11 的 Luminary099 / Comanche055)
// 月面遮罩: agc-moon-mask.png (由 docs/FEATURES/assets/FullMoon2010.jpg by Gregory H. Revera, CC BY-SA 3.0 派生/裁剪)
// 契约: window.__fxRestart() 由 app.js applyAnim 与 theme.js setTheme 调用；__fxMetrics 只读供验证。
// 性能(承接 2026-12-20): 不用常驻 rAF；闲置约 4fps，鼠标移动后 1.5 秒内约 15fps；失焦停表保留末帧；
// 隐藏/关动效/reduced-motion 清屏；画布 62% 分辨率；离屏代码纹理只做少量 drawImage，不逐帧写 DOM。
(function(){
  var cv=document.getElementById('fxbg'); if(!cv)return; var ctx=cv.getContext('2d'); if(!ctx)return;
  var DATA=window.__VRCB_AGC_BG; if(!DATA||!DATA.streams||!DATA.streams.length)return;
  var perf=(window.performance&&typeof performance.now==='function')?performance:{now:function(){return Date.now();}};
  var SCALE=0.62, W=0, H=0, small=false, GEO=null, pal=null, moonGlow=null;
  var canRender=typeof Image==='function'&&typeof document.createElement==='function'&&typeof ctx.createPattern==='function'&&typeof ctx.fillText==='function';
  var tile=null, tileH=0, moonBuf=null, moonBufCx=null, moonPattern=null;
  var moonMask=null, moonImageState=0, ants=[];
  var elapsed=0,lastTick=0,timer=0,boostUntil=0,mx=-9999,my=-9999,clientX=-1,clientY=-1,hoverLeg=0;
  var prof={ticks:0,total:0,glow:0,moon:0,path:0,ants:0,labels:0};
  var hint=document.getElementById('emeCode'), hintSrc=document.getElementById('emeCodeSrc'), hintText=document.getElementById('emeCodeText');
  function clamp(v,a,b){return v<a?a:(v>b?b:v);}
  function rgbFromCss(v,fb){v=String(v||'').trim();var m=/^#([0-9a-f]{6})$/i.exec(v);if(!m)return fb;var n=parseInt(m[1],16);return [n>>16,(n>>8)&255,n&255];}
  function rgba(c,a){return 'rgba('+c[0]+','+c[1]+','+c[2]+','+(Math.round(clamp(a,0,1)*100)/100)+')';}
  function mixColor(a,b,k){return [Math.round(a[0]+(b[0]-a[0])*k),Math.round(a[1]+(b[1]-a[1])*k),Math.round(a[2]+(b[2]-a[2])*k)];}
  function prettySource(s){return s==='Luminary099'?'LUMINARY 099':'COMANCHE 055';}
  function wrapText(raw,mc){
    var out=[],s=raw.replace(/\s+$/,''); if(!s.trim())return '';
    var indent=(s.match(/^\s*/)||[''])[0]; var cont=indent.length>8?indent.slice(0,8)+'  ':'    ';
    while(s.length>mc){var cut=s.lastIndexOf(' ',mc);if(cut<Math.max(8,Math.floor(mc*.55)))cut=mc;out.push(s.slice(0,cut).replace(/\s+$/,''));s=cont+s.slice(cut).replace(/^\s+/,'');}
    out.push(s);return out;
  }
  function kindOf(text){var first=text.replace(/^\s+/,'');if(!first)return -1;if(first.charAt(0)==='#')return 1;if(first.charAt(0)==='$')return 2;return 0;}
  function makeCanvas(w,h){var c=document.createElement('canvas');c.width=Math.max(1,Math.ceil(w));c.height=Math.max(1,Math.ceil(h));return c;}
  function readPalette(){
    var cs=null;try{if(typeof getComputedStyle==='function')cs=getComputedStyle(document.documentElement);}catch(e){}
    function gv(n,fb){try{return cs?cs.getPropertyValue(n):'';}catch(e){return '';}}
    pal={ink:rgbFromCss(gv('--text',''),[232,237,243]),mono:rgbFromCss(gv('--mono',''),[159,179,200]),muted:rgbFromCss(gv('--muted',''),[139,152,168]),accent:rgbFromCss(gv('--accent',''),[59,130,246])};
    pal.moon=mixColor(pal.ink,pal.mono,.46); pal.antenna=mixColor(pal.mono,pal.ink,.24); pal.code=pal.mono;
    pal.key=pal.ink.join(',')+'|'+pal.mono.join(',')+'|'+pal.accent.join(',');
    moonGlow=null;
    if(GEO&&ctx.createRadialGradient){try{moonGlow=ctx.createRadialGradient(GEO.cx,GEO.cy,GEO.r*.48,GEO.cx,GEO.cy,GEO.r*1.55);moonGlow.addColorStop(0,rgba(pal.ink,.095));moonGlow.addColorStop(.46,rgba(pal.accent,.05));moonGlow.addColorStop(1,rgba(pal.accent,0));}catch(e){}}
  }
  function buildGeometry(){
    var R=Math.round(Math.min(W*.25,H*.36)); if(W<600)R=Math.round(Math.min(W*.31,H*.36)); R=Math.max(44,R);
    var cx=Math.round(W*.5),cy=Math.round(Math.max(R+14,H*.315));
    var apex={x:cx,y:Math.round(cy+R*.64)};
    var dr=W<600?clamp(W*.055,18,32):clamp(W*.049,22,58);
    var groundY=H-Math.max(12,H*.045);
    var ay=Math.min(H*.80,groundY-dr*.72);
    function mkAnt(ax){
      var dx=apex.x-ax,dy=apex.y-ay,len=Math.sqrt(dx*dx+dy*dy)||1,ux=dx/len,uy=dy/len;
      return {x:ax,y:ay,dr:dr,rot:Math.atan2(dy,dx)+Math.PI/2,ux:ux,uy:uy,feed:{x:ax+ux*dr*.96,y:ay+uy*dr*.96}};
    }
    return {cx:cx,cy:cy,r:R,apex:apex,left:mkAnt(W*.13),right:mkAnt(W*.87),groundY:groundY,hitR:Math.max(11,16*W/(innerWidth||W)),dr:dr};
  }
  function buildTile(fontPx,lineH,tileW,tint,tintKey){
    var fs=fontPx, tc=makeCanvas(tileW,20), tx=tc.getContext('2d'); if(!tx)return null;
    var FONT='500 '+fs+'px "Cascadia Mono",Consolas,"Courier New",monospace'; tx.font=FONT;
    var charW=(tx.measureText?tx.measureText('MMMMMMMMMMMMMMMMMMMM').width/20:fs*.62)||fs*.62;
    var mc=Math.max(18,Math.floor((tileW-6)/charW));
    var rows=[];
    for(var s=0;s<DATA.streams.length;s++){var frs=DATA.streams[s].fragments;
      for(var fi=0;fi<frs.length;fi++){var lines=frs[fi].lines;
        for(var li=0;li<lines.length;li++){
          var raw=lines[li]; if(!raw.trim()){rows.push(null);continue;}
          var parts=wrapText(raw,mc); if(!parts||!parts.length)continue;
          var kind=kindOf(raw); for(var pi=0;pi<parts.length;pi++)rows.push({text:parts[pi],kind:kind});
        }
        rows.push(null);
      }
    }
    while(rows.length&&!rows[rows.length-1])rows.pop();
    var th=Math.max(fs*8,rows.length*lineH);
    tc.height=Math.ceil(th); tx=tc.getContext('2d'); if(!tx)return null;
    tx.font=FONT; tx.textBaseline='alphabetic'; tx.clearRect(0,0,tileW,tc.height);
    for(var i=0;i<rows.length;i++){var row=rows[i];if(!row)continue;tx.fillStyle=rgba(tint,row.kind===1?.60:(row.kind===2?.76:.92));tx.fillText(row.text,2,i*lineH+fs+1.4);}
    return {canvas:tc,height:tc.height,font:FONT,lineH:lineH,tintKey:tintKey};
  }
  function setupTextures(){
    if(!canRender)return;
    var fs=small?7.4:8.2, lh=fs+1.75, D=GEO.r*2;
    tile=buildTile(fs,lh,Math.max(180,D),pal.moon,pal.key); if(!tile)return; tileH=tile.height;
    moonBuf=makeCanvas(D,D); moonBufCx=moonBuf.getContext('2d'); if(!moonBufCx)return;
    moonPattern=moonBufCx.createPattern(tile.canvas,'repeat');
    ants=[]; for(var side=0;side<2;side++){var ant=side?GEO.right:GEO.left;var a=buildAntenna(ant,side);if(a)ants.push(a);}
  }
  function buildAntenna(ant,side){
    var dr=ant.dr, depth=dr*.50, thick=dr*.34;
    var bx=Math.floor(ant.x-dr*1.65), by=Math.floor(ant.y-dr*2.05), bw=Math.ceil(dr*3.3), bh=Math.ceil(Math.min(H,GEO.groundY+dr*.22)-by);
    var mask=makeCanvas(bw,bh), m=mask.getContext('2d'); if(!m)return null;
    var px=ant.x-bx, py=ant.y-by;
    m.fillStyle='#fff';m.strokeStyle='#fff';m.lineCap='round';m.lineJoin='round';
    m.save();m.translate(px,py);m.rotate(ant.rot);
    // 碟面（月牙形碗）+ 碗口椭圆 + 三脚馈源
    m.beginPath();m.moveTo(-dr,-depth);m.quadraticCurveTo(0,depth,dr,-depth);m.quadraticCurveTo(0,depth-thick*2,-dr,-depth);m.closePath();m.fill();
    m.lineWidth=Math.max(1.6,dr*.052);m.beginPath();m.ellipse(0,-depth,dr,dr*.24,0,0,Math.PI*2);m.stroke();
    m.lineWidth=Math.max(1.8,dr*.06);m.beginPath();m.moveTo(-dr*.87,-depth);m.lineTo(0,-dr*.98);m.lineTo(dr*.87,-depth);m.stroke();
    m.beginPath();m.moveTo(0,0);m.lineTo(0,-dr*.98);m.stroke();
    m.beginPath();m.arc(0,-dr*.98,Math.max(2,dr*.11),0,Math.PI*2);m.fill();
    m.restore();
    // 塔架（世界坐标垂直落地，三角桁架先填实成代码纹理，再描骨架）
    var gy=Math.min(H,GEO.groundY)-by,half=dr*.47;
    m.beginPath();m.moveTo(px,py);m.lineTo(px-half,gy);m.lineTo(px+half,gy);m.closePath();m.fill();
    m.lineWidth=Math.max(2.2,dr*.085);m.beginPath();m.moveTo(px,py);m.lineTo(px,gy);m.stroke();
    m.beginPath();m.moveTo(px,py);m.lineTo(px-half,gy);m.moveTo(px,py);m.lineTo(px+half,gy);m.stroke();
    m.lineWidth=Math.max(1.4,dr*.048);
    for(var k=0;k<2;k++){var q=k===0?.38:.68;var yy=py+(gy-py)*q,ww=half*q;m.beginPath();m.moveTo(px-ww,yy);m.lineTo(px+ww,yy);m.stroke();}
    m.beginPath();m.moveTo(px-half,gy);m.lineTo(px+half,gy);m.stroke();
    var buf=makeCanvas(bw,bh), bc=buf.getContext('2d'); if(!bc)return null;
    return {mask:mask,buf:buf,bctx:bc,pat:bc.createPattern(tile.canvas,'repeat'),x:bx,y:by,w:bw,h:bh,ant:ant,phase:side?tileH*.47:tileH*.17,speed:side?8.6:7.3};
  }
  function drawAntennaOutline(a){
    var ant=a.ant,dr=ant.dr,depth=dr*.50,px=ant.x,py=ant.y,gy=Math.min(H,GEO.groundY),half=dr*.47;
    ctx.save();ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle=rgba(pal.antenna,.74);ctx.fillStyle=rgba(pal.antenna,.86);
    ctx.save();ctx.translate(px,py);ctx.rotate(ant.rot);
    ctx.lineWidth=1.05;ctx.beginPath();ctx.moveTo(-dr,-depth);ctx.quadraticCurveTo(0,depth,dr,-depth);ctx.stroke();
    ctx.beginPath();ctx.ellipse(0,-depth,dr,dr*.24,0,0,Math.PI*2);ctx.stroke();
    ctx.lineWidth=.82;ctx.beginPath();ctx.moveTo(-dr*.87,-depth);ctx.lineTo(0,-dr*.98);ctx.lineTo(dr*.87,-depth);ctx.stroke();
    ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(0,-dr*.98);ctx.stroke();
    ctx.beginPath();ctx.arc(0,-dr*.98,Math.max(2.4,dr*.11),0,Math.PI*2);ctx.fill();
    ctx.restore();
    ctx.lineWidth=1.12;ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px-half,gy);ctx.lineTo(px+half,gy);ctx.closePath();ctx.stroke();
    ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px,gy);ctx.stroke();
    ctx.lineWidth=.72;for(var k=0;k<2;k++){var q=k===0?.38:.68;var yy=py+(gy-py)*q,ww=half*q;ctx.beginPath();ctx.moveTo(px-ww,yy);ctx.lineTo(px+ww,yy);ctx.stroke();}
    ctx.beginPath();ctx.moveTo(px-half,gy);ctx.lineTo(px+half,gy);ctx.stroke();ctx.restore();
  }
  function layout(){
    W=cv.width=Math.max(1,Math.floor((innerWidth||1280)*SCALE)); H=cv.height=Math.max(1,Math.floor((innerHeight||800)*SCALE));
    small=W<600; GEO=buildGeometry(); readPalette();
    if(canRender&&(!moonBuf||moonBuf.width!==GEO.r*2)){setupTextures();}
    else if(canRender&&!tile){setupTextures();}
    if(canRender&&moonPattern&&ants.length!==2){setupTextures();}
  }
  function active(){var focused=true;try{if(typeof document.hasFocus==='function')focused=document.hasFocus();}catch(e){}return !document.hidden&&focused&&!document.body.classList.contains('no-anim')&&!reduceMotion();}
  function reduceMotion(){try{return matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(e){return false;}}
  function schedule(ms){if(timer)clearTimeout(timer);timer=setTimeout(tick,ms)||1;}
  function drawMoon(){
    if(!moonBufCx||!moonPattern||!tile)return;
    var D=GEO.r*2, off=(elapsed*6.4/1000)%tileH;
    var b=moonBufCx; b.globalCompositeOperation='source-over'; b.clearRect(0,0,D,D);
    b.save(); b.translate(0,-off); b.fillStyle=moonPattern; b.fillRect(0,off,D,D); b.restore();
    if(moonImageState===1){b.globalCompositeOperation='destination-in';b.drawImage(moonMask,0,0,D,D);}
    else if(moonImageState===-1){b.globalCompositeOperation='destination-in';b.beginPath();b.arc(D/2,D/2,D*.485,0,Math.PI*2);b.fill();}
    else {b.clearRect(0,0,D,D);b.globalCompositeOperation='source-over';return;}
    b.globalCompositeOperation='source-over';
    if(moonImageState===1){b.globalCompositeOperation='source-over';b.globalAlpha=.15;b.drawImage(moonMask,0,0,D,D);b.globalAlpha=1;}
    ctx.globalAlpha=.95; ctx.drawImage(moonBuf,GEO.cx-GEO.r,GEO.cy-GEO.r); ctx.globalAlpha=1;
    // 月缘的细银线：亮度起伏由照片遮罩决定，这里只给圆盘的轮廓一个极轻的读法
    ctx.save();ctx.beginPath();ctx.arc(GEO.cx,GEO.cy,GEO.r*.992,0,Math.PI*2);ctx.strokeStyle=rgba(pal.ink,.11);ctx.lineWidth=.7;ctx.stroke();ctx.restore();
  }
  function tracePath(a,b){ctx.beginPath();ctx.moveTo(GEO.left.feed.x,GEO.left.feed.y);ctx.lineTo(GEO.apex.x,GEO.apex.y);ctx.lineTo(GEO.right.feed.x,GEO.right.feed.y);ctx.stroke();}
  function segDist(px,py,ax,ay,bx,by){var vx=bx-ax,vy=by-ay,l=vx*vx+vy*vy||1;var u=clamp(((px-ax)*vx+(py-ay)*vy)/l,0,1);var dx=px-(ax+vx*u),dy=py-(ay+vy*u);return Math.sqrt(dx*dx+dy*dy);}
  function drawPath(){
    if(!GEO)return;
    var gold=[246,201,88],hot=[255,238,183],A=GEO.apex,L=GEO.left.feed,R=GEO.right.feed;
    ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
    tracePath();
    ctx.strokeStyle=rgba(gold,hoverLeg?.32:.21);ctx.lineWidth=hoverLeg?10:7.5;ctx.stroke();
    ctx.strokeStyle=rgba(gold,hoverLeg?.95:.68);ctx.lineWidth=hoverLeg?2.3:1.5;ctx.stroke();
    ctx.strokeStyle=rgba(hot,hoverLeg?.95:.74);ctx.lineWidth=.65;ctx.stroke();
    if(ctx.setLineDash){ctx.save();ctx.setLineDash([3,14]);ctx.lineDashOffset=-(elapsed*.025)%17;ctx.strokeStyle=rgba(hot,.85);ctx.lineWidth=1.6;tracePath();ctx.restore();}
    if(hoverLeg===1){ctx.beginPath();ctx.moveTo(L.x,L.y);ctx.lineTo(A.x,A.y);ctx.strokeStyle=rgba(gold,.2);ctx.lineWidth=11;ctx.stroke();ctx.strokeStyle=rgba(hot,.95);ctx.lineWidth=1.4;ctx.stroke();}
    else if(hoverLeg===2){ctx.beginPath();ctx.moveTo(A.x,A.y);ctx.lineTo(R.x,R.y);ctx.strokeStyle=rgba(gold,.2);ctx.lineWidth=11;ctx.stroke();ctx.strokeStyle=rgba(hot,.95);ctx.lineWidth=1.4;ctx.stroke();}
    // 反射点：一颗微亮的星，带一圈呼吸环
    var pr=GEO.r*.021+1.3*Math.sin(elapsed*.003);
    ctx.beginPath();ctx.arc(A.x,A.y,pr+4.6,0,Math.PI*2);ctx.strokeStyle=rgba(gold,.35);ctx.lineWidth=.8;ctx.stroke();
    ctx.beginPath();ctx.arc(A.x,A.y,pr+1.6,0,Math.PI*2);ctx.fillStyle=rgba(hot,.95);ctx.fill();
    ctx.beginPath();ctx.moveTo(A.x-9,A.y);ctx.lineTo(A.x+9,A.y);ctx.moveTo(A.x,A.y-9);ctx.lineTo(A.x,A.y+9);ctx.strokeStyle=rgba(gold,.55);ctx.lineWidth=.7;ctx.stroke();
    // 一颗沿 L→月面→R 方向前进的信号点（约 7.5 秒一圈）
    var l1=Math.hypot(A.x-L.x,A.y-L.y),l2=Math.hypot(R.x-A.x,R.y-A.y),total=l1+l2,pos=(elapsed*.000133)%1,t=pos*total;
    var sig=t<l1?{x:L.x+(A.x-L.x)*t/l1,y:L.y+(A.y-L.y)*t/l1}:{x:A.x+(R.x-A.x)*(t-l1)/l2,y:A.y+(R.y-A.y)*(t-l1)/l2};
    var fade=Math.sin(Math.PI*pos);fade=fade*fade;
    ctx.beginPath();ctx.arc(sig.x,sig.y,5,0,Math.PI*2);ctx.fillStyle=rgba(gold,.13*fade);ctx.fill();
    ctx.beginPath();ctx.arc(sig.x,sig.y,1.8,0,Math.PI*2);ctx.fillStyle=rgba(hot,.95*fade);ctx.fill();
    ctx.restore();
  }
  function drawAntennas(){
    if(!tile||!ants.length)return;
    for(var i=0;i<ants.length;i++){var a=ants[i],bc=a.bctx;if(!a.pat)continue;
      var off=(elapsed*a.speed/1000+a.phase)%tileH;
      bc.globalCompositeOperation='source-over';bc.clearRect(0,0,a.w,a.h);
      bc.save();bc.translate(0,-off);bc.fillStyle=a.pat;bc.fillRect(0,off,a.w,a.h);bc.restore();
      bc.globalCompositeOperation='destination-in';bc.drawImage(a.mask,0,0);bc.globalCompositeOperation='source-over';
      ctx.globalAlpha=.9;ctx.drawImage(a.buf,a.x,a.y);ctx.globalAlpha=1;drawAntennaOutline(a);
    }
  }
  function drawLabels(){
    if(!GEO||!ctx.fillText)return;
    ctx.save();
    ctx.textBaseline='alphabetic';ctx.textAlign='center';
    ctx.font='600 7.5px "Cascadia Mono",Consolas,"Courier New",monospace';
    var ly=Math.min(H-20,GEO.groundY+GEO.dr*.38);
    ctx.fillStyle=rgba(pal.muted,.78); ctx.fillText('EME 01  /  LUMINARY 099',GEO.left.x,ly); ctx.fillText('EME 02  /  COMANCHE 055',GEO.right.x,ly);
    ctx.textAlign='left';ctx.font='500 6.8px Consolas,"Courier New",monospace';ctx.fillStyle=rgba(pal.muted,.55);
    var credit=W<620?'MOON PHOTO: G. H. REVERA · CC BY-SA 3.0':'MOON PHOTO: GREGORY H. REVERA · CC BY-SA 3.0 · ADAPTED';
    ctx.fillText(credit,12,H-8);
    ctx.restore();
  }
  function hideHint(){hoverLeg=0;if(hint)hint.hidden=true;}
  function placeHint(){if(!hint||hint.hidden)return;var w=hint.offsetWidth||360,h=hint.offsetHeight||85;var x=clientX+18,y=clientY-48;x=clamp(x,8,Math.max(8,innerWidth-w-12));y=clamp(y,8,Math.max(8,innerHeight-h-12));hint.style.left=Math.round(x)+'px';hint.style.top=Math.round(y)+'px';}
  function updateHover(){
    var leg=0;
    if(GEO&&mx>-9000&&active()){
      var dL=segDist(mx,my,GEO.left.feed.x,GEO.left.feed.y,GEO.apex.x,GEO.apex.y);
      var dR=segDist(mx,my,GEO.apex.x,GEO.apex.y,GEO.right.feed.x,GEO.right.feed.y);
      if(dL<=GEO.hitR||dR<=GEO.hitR||Math.hypot(mx-GEO.apex.x,my-GEO.apex.y)<=GEO.hitR*1.2)leg=(dL<=dR)?1:2;
    }
    if(leg===hoverLeg){if(!leg&&hint)hint.hidden=true;return;}
    hoverLeg=leg;
    if(!leg||!hint||!DATA.hidden){if(hint)hint.hidden=true;return;}
    var hd=DATA.hidden[leg===1?'left':'right'];if(!hd){hint.hidden=true;return;}
    if(hintSrc)hintSrc.textContent=prettySource(hd.source)+'  /  '+hd.label+'  /  HIDDEN';
    if(hintText)hintText.textContent=hd.lines.join('\n');
    hint.hidden=false;placeHint();
  }
  function draw(){
    var q0=perf.now();ctx.clearRect(0,0,W,H); if(!GEO)return;
    if(moonGlow&&ctx.fillRect){var gr=GEO.r*1.55;ctx.fillStyle=moonGlow;ctx.fillRect(GEO.cx-gr,GEO.cy-gr,gr*2,gr*2);}
    var q1=perf.now();drawMoon();var q2=perf.now();drawPath();var q3=perf.now();drawAntennas();var q4=perf.now();drawLabels();var q5=perf.now();
    prof.ticks++;prof.glow+=q1-q0;prof.moon+=q2-q1;prof.path+=q3-q2;prof.ants+=q4-q3;prof.labels+=q5-q4;prof.total+=q5-q0;
    if(prof.ticks%60===0){prof.avg={total:Math.round(prof.total/prof.ticks*100)/100,glow:Math.round(prof.glow/prof.ticks*100)/100,moon:Math.round(prof.moon/prof.ticks*100)/100,path:Math.round(prof.path/prof.ticks*100)/100,ants:Math.round(prof.ants/prof.ticks*100)/100,labels:Math.round(prof.labels/prof.ticks*100)/100};}
  }
  function tick(){
    timer=0;if(!active()){try{ctx.clearRect(0,0,W,H);}catch(e){}hideHint();return;}
    var nowMs=perf.now();if(!lastTick)lastTick=nowMs;var dt=Math.min(700,Math.max(0,nowMs-lastTick));elapsed+=dt;lastTick=nowMs;
    updateHover();draw();schedule(nowMs<boostUntil?60:240);
  }
  function start(){
    readPalette();
    if(canRender&&tile&&tile.tintKey!==pal.key)setupTextures();
    if(timer||!active())return;
    if(!GEO||!W)layout();lastTick=0;hideHint();
    var f=null;try{f=new URLSearchParams(location.search).get('fx');}catch(e){}
    if(f){var a=f.split(',');if(a.length>1&&isFinite(+a[0])&&isFinite(+a[1])){mx=+a[0]*(innerWidth?W/innerWidth:1);my=+a[1]*(innerHeight?H/innerHeight:1);clientX=+a[0];clientY=+a[1];boostUntil=perf.now()+1500;}}
    schedule(0);
  }
  function stop(clear){if(timer){clearTimeout(timer);timer=0;}hideHint();if(clear!==false){try{ctx.clearRect(0,0,W,H);}catch(e){}}}
  window.__fxRestart=start;
  window.__fxMetrics=function(){return GEO?{moonReady:moonImageState===1,hoverLeg:hoverLeg,canvas:{w:W,h:H},apex:{x:GEO.apex.x,y:GEO.apex.y},leftFeed:{x:GEO.left.feed.x,y:GEO.left.feed.y},rightFeed:{x:GEO.right.feed.x,y:GEO.right.feed.y},hitR:GEO.hitR,drawMs:prof.avg||null}:null;};
  addEventListener('mousemove',function(e){
    if(!W||!innerWidth)return;
    var sx=W/innerWidth,sy=H/innerHeight;mx=e.clientX*sx;my=e.clientY*sy;clientX=e.clientX;clientY=e.clientY;
    var nowMs=perf.now();updateHover();
    if(active()&&nowMs>=boostUntil){boostUntil=nowMs+1500;if(timer)schedule(60);else start();}
    else if(!timer&&active())start();
  });
  addEventListener('mouseout',function(e){if(!e.relatedTarget){mx=-9999;my=-9999;updateHover();}});
  addEventListener('resize',function(){layout();if(!timer&&active())start();else if(timer)schedule(0);});
  addEventListener('focus',function(){if(!timer)start();});
  addEventListener('blur',function(){stop(false);});
  document.addEventListener('visibilitychange',function(){if(!document.hidden)start();else stop(true);});
  var at=document.getElementById('animTgl');if(at)at.addEventListener('click',function(){setTimeout(start,0);});
  if(canRender){
    moonMask=new Image();
    moonMask.onload=function(){moonImageState=1;if(timer)schedule(0);else if(active())start();};
    moonMask.onerror=function(){moonImageState=-1;};
    moonMask.src='/agc-moon-mask.png';
  }
  layout();start();
})();
