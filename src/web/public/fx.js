// 1.5 背景动效「AGC 登月源码」: 阿波罗 11 制导计算机原始转写源码的缓慢下行数据带.
// 数据: window.__VRCB_AGC_BG (agc-bg-data.js, 由 docs/AGC-APOLLO-11 的 Luminary099 / Comanche055 摘录生成).
// 对外契约: window.__fxRestart() 由 app.js 的 applyAnim(重开动效)与 theme.js 的 setTheme(换主题)调用.
// 性能(承接 2026-12-20 的软件渲染教训): 不用常驻 rAF; 闲置约 4fps, 鼠标移动后 1.5 秒内 15fps; 失焦停表保留末帧;
// 隐藏/关动效/reduced-motion 清屏; 画布 62% 分辨率; 只画视口内约 30~45 行文字, 不做逐帧 DOM 读取/逐字符粒子.
(function(){
  var cv=document.getElementById('fxbg'); if(!cv)return; var ctx=cv.getContext('2d'); if(!ctx)return;
  var DATA=window.__VRCB_AGC_BG;
  if(!DATA||!DATA.streams||!DATA.streams.length)return;
  var perf=(window.performance&&typeof performance.now==='function')?performance:{now:function(){return Date.now();}};
  var SCALE=0.62, small=false, W=0, H=0, cols=1, colW=0, pad=12, maxChars=40, lineH=12, charW=5.8;
  var FONT='500 9.5px "Cascadia Mono",Consolas,"Courier New",monospace', SMALLFONT='500 8.5px "Cascadia Mono",Consolas,"Courier New",monospace';
  var lanes=[], pal=null, moon=null, elapsed=0, lastTick=0, timer=0, boostUntil=0, mx=-9999, my=-9999;
  function clamp(v,a,b){return v<a?a:(v>b?b:v);}
  function rgbFromCss(v,fb){v=String(v||'').trim(); var m=/^#([0-9a-f]{6})$/i.exec(v); if(!m)return fb; var n=parseInt(m[1],16); return [n>>16,(n>>8)&255,n&255];}
  function rgba(c,a){return 'rgba('+c[0]+','+c[1]+','+c[2]+','+(Math.round(clamp(a,0,1)*100)/100)+')';}
  function readPalette(){
    var cs=null; try{if(typeof getComputedStyle==='function')cs=getComputedStyle(document.documentElement);}catch(e){}
    function gv(n,fb){try{return cs?cs.getPropertyValue(n):'';}catch(e){return '';}}
    pal={ink:rgbFromCss(gv('--text',''),[232,237,243]),mono:rgbFromCss(gv('--mono',''),[159,179,200]),muted:rgbFromCss(gv('--muted',''),[139,152,168]),accent:rgbFromCss(gv('--accent',''),[59,130,246])};
    moon=null;
    try{if(ctx.createRadialGradient){moon=ctx.createRadialGradient(W*.79,H*.18,0,W*.79,H*.18,Math.max(W,H)*.5);moon.addColorStop(0,rgba(pal.ink,.075));moon.addColorStop(.42,rgba(pal.accent,.03));moon.addColorStop(1,rgba(pal.accent,0));}}catch(e){}
  }
  function wrapText(raw,mc){
    var out=[], s=raw.replace(/\s+$/,'');
    if(!s.trim())return [''];
    var indent=(s.match(/^\s*/)||[''])[0]; var cont=indent.length>8?indent.slice(0,8)+'  ':'    ';
    while(s.length>mc){
      var cut=s.lastIndexOf(' ',mc); if(cut<Math.max(8,Math.floor(mc*.55)))cut=mc;
      out.push(s.slice(0,cut).replace(/\s+$/,'')); s=s.slice(cut).replace(/^\s+/,''); s=cont+s;
    }
    out.push(s); return out;
  }
  function kindOf(text){var first=text.replace(/^\s+/,''); if(!first)return -1; if(first.charAt(0)==='#')return 1; if(first.charAt(0)==='$')return 2; return 0;}
  function sourceTag(s){return String(s.source)==='Luminary099'?'LUMINARY 099':'COMANCHE 055';}
  function pushWrapped(rows,text,kind,mc,contKind){var p=wrapText(text,mc); for(var i=0;i<p.length;i++)rows.push({text:p[i],kind:i?contKind:kind});}
  function buildTape(stream,mc){
    var rows=[];
    for(var f=0;f<stream.fragments.length;f++){
      var frag=stream.fragments[f];
      pushWrapped(rows,sourceTag(stream)+'  /  '+frag.label,3,mc,3);
      for(var i=0;i<frag.lines.length;i++){
        var raw=frag.lines[i];
        if(!raw.trim()){rows.push(null);continue;}
        var kind=kindOf(raw); var parts=wrapText(raw,mc);
        for(var k=0;k<parts.length;k++)rows.push({text:parts[k],kind:kind});
      }
      rows.push(null);
    }
    return rows;
  }
  function layout(){
    W=cv.width=Math.max(1,Math.floor((innerWidth||1280)*SCALE)); H=cv.height=Math.max(1,Math.floor((innerHeight||800)*SCALE));
    small=W<600; cols=small?1:(W<860?2:(W<1100?3:4)); colW=W/cols; pad=Math.max(9,Math.min(22,colW*.055));
    FONT=small?SMALLFONT:'500 9.5px "Cascadia Mono",Consolas,"Courier New",monospace'; lineH=(small?8.5:9.5)+2.5;
    ctx.font=FONT; try{charW=(ctx.measureText?ctx.measureText('MMMMMMMMMMMMMMMMMMMM').width/20:charW)||charW;}catch(e){}
    maxChars=Math.max(18,Math.floor((colW-pad*2)/charW)-1);
    var tapes=[]; for(var s=0;s<DATA.streams.length;s++)tapes.push(buildTape(DATA.streams[s],maxChars));
    lanes=[]; for(var i=0;i<cols;i++){
      var rows=tapes[i%tapes.length], total=Math.max(1,rows.length*lineH);
      lanes.push({rows:rows,x:i*colW+pad,cx:i*colW+colW/2,w:colW-pad*2,speed:4.2+(i%4)*1.05,total:total,phase:(i*113+37)%total});
    }
    readPalette();
  }
  function active(){var focused=true;try{if(typeof document.hasFocus==='function')focused=document.hasFocus();}catch(e){}return !document.hidden&&focused&&!document.body.classList.contains('no-anim')&&!reduceMotion();}
  function reduceMotion(){try{return matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(e){return false;}}
  function schedule(ms){if(timer)clearTimeout(timer);timer=setTimeout(tick,ms)||1;}
  function draw(now){
    try{ctx.clearRect(0,0,W,H);}catch(e){}
    if(!pal)readPalette();
    if(moon&&ctx.fillRect){ctx.fillStyle=moon;ctx.fillRect(0,0,W,H);}
    var scanY=((elapsed*.018)%(H+180))-90;
    if(ctx.createLinearGradient&&ctx.fillRect){
      try{var sg=ctx.createLinearGradient(0,scanY-86,0,scanY+86);sg.addColorStop(0,rgba(pal.accent,0));sg.addColorStop(.5,rgba(pal.accent,.05));sg.addColorStop(1,rgba(pal.accent,0));ctx.fillStyle=sg;ctx.fillRect(0,scanY-86,W,172);}catch(e){}
    }
    if(mx>-9000&&ctx.createRadialGradient&&ctx.fillRect){
      try{var pg=ctx.createRadialGradient(mx,my,0,mx,my,Math.min(W,H)*.28);pg.addColorStop(0,rgba(pal.accent,.07));pg.addColorStop(1,rgba(pal.accent,0));ctx.fillStyle=pg;ctx.fillRect(0,0,W,H);}catch(e){}
    }
    if(!ctx.fillText){return;}
    ctx.textAlign='left'; ctx.textBaseline='alphabetic'; ctx.font=FONT;
    for(var l=0;l<lanes.length;l++){
      var lane=lanes[l], rows=lane.rows, scroll=(elapsed*lane.speed/1000+lane.phase)%lane.total, first=Math.floor(scroll/lineH), shift=scroll-first*lineH;
      var rowsN=Math.ceil((H+lineH+lineH)/lineH)+1;
      for(var r=0;r<rowsN;r++){
        var row=rows[(first+r)%rows.length]; if(!row)continue;
        var y=pad+r*lineH-shift; if(y<lineH*.3||y>H-3)continue;
        var scan=Math.max(0,1-Math.abs(y-scanY)/82);
        var near=0; if(mx>-9000){var dx=(lane.cx-mx)/Math.max(lane.w,1),dy=(y-my)/115,d=Math.sqrt(dx*dx+dy*dy); if(d<1.45)near=1-d/1.45;}
        var a=(row.kind===3?.30:(row.kind===1?.125:(row.kind===2?.15:.20)));
        a+=scan*(row.kind===3?.18:.19)+near*.34;
        if(lanes.length>2)a*=.84+(l%3)*.08;
        var color=row.kind===3?pal.accent:(row.kind===1?pal.muted:pal.mono);
        ctx.fillStyle=rgba(color,a); ctx.fillText(row.text,lane.x,y);
      }
    }
    if(ctx.fillText&&W>560){
      ctx.font='600 8px "Cascadia Mono",Consolas,"Courier New",monospace'; ctx.fillStyle=rgba(pal.accent,.42);
      ctx.fillText('APOLLO 11  /  AGC SOURCE  /  LUMINARY 099  +  COMANCHE 055',pad,H-10); ctx.font=FONT;
    }
  }
  function tick(){
    timer=0; if(!active()){try{ctx.clearRect(0,0,W,H);}catch(e){}return;}
    var tn=perf.now(); if(!lastTick)lastTick=tn; var dt=Math.min(700,Math.max(0,tn-lastTick)); elapsed+=dt; lastTick=tn;
    draw(tn); schedule(tn<boostUntil?60:240);
  }
  function start(){
    readPalette(); if(timer||!active())return;
    if(!lanes.length)layout(); lastTick=0; mx=-9999;my=-9999;
    var f=null; try{f=new URLSearchParams(location.search).get('fx');}catch(e){}
    if(f){var a=f.split(','); if(a.length>1&&isFinite(+a[0])&&isFinite(+a[1])){mx=+a[0]*(innerWidth?W/innerWidth:1);my=+a[1]*(innerHeight?H/innerHeight:1);boostUntil=perf.now()+1500;}}
    schedule(0);
  }
  function stop(clear){if(timer){clearTimeout(timer);timer=0;}if(clear!==false){try{ctx.clearRect(0,0,W,H);}catch(e){}}}
  window.__fxRestart=start;
  addEventListener('mousemove',function(e){if(!W||!innerWidth)return;var sx=W/innerWidth,sy=H/innerHeight;mx=e.clientX*sx;my=e.clientY*sy;var n=perf.now();if(n>=boostUntil){boostUntil=n+1500;if(timer&&active())schedule(60);}});
  addEventListener('mouseout',function(e){if(!e.relatedTarget){mx=-9999;my=-9999;}});
  addEventListener('resize',function(){layout();if(!timer&&active())start();else if(timer)schedule(0);});
  addEventListener('focus',function(){if(!timer)start();});
  addEventListener('blur',function(){stop(false);});
  document.addEventListener('visibilitychange',function(){if(!document.hidden)start();else stop(true);});
  var at=document.getElementById('animTgl');if(at)at.addEventListener('click',function(){setTimeout(start,0);});
  layout(); start();
})();
