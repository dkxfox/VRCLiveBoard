// 背景星空(canvas): 原 index.html 内联块, 2026-09-11 迁出 —— 见 M-20260911-16
// 对外契约: window.__fxRestart()(由 app.js 的 applyAnim 在动效重新打开时调用)
// 2026-12-20 性能修复: 实测(本机软件渲染)300 粒子 @30fps + 状态点 breathe 动画让 GPU+渲染进程常驻约 40% 单核。
// 现在: 粒子 300→36(窄屏 24); 画布位图 55% 分辨率; 用 setTimeout 代替常驻 rAF(实测 60Hz rAF 本身在软件渲染下
// 也要 ~8% 单核); 聚焦静置约 4fps, 鼠标移动后 1.5 秒内 15fps; 失焦保留最后一帧并停计时器; 隐藏/关动效清屏。
(function(){
  var cv=document.getElementById('fxbg'); if(!cv)return; var ctx=cv.getContext('2d');
  var W=0,H=0; function rs(){W=cv.width=Math.max(1,Math.floor(innerWidth*.55));H=cv.height=Math.max(1,Math.floor(innerHeight*.55));}
  function hash(ix,iy){var h=(ix*374761393+iy*668265263)|0;h=((h^(h>>13))*1274126177)|0;return (((h^(h>>16))>>>0)/4294967295);}
  function sm(t){return t*t*(3-2*t);}
  function vnoise(x,y){var ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;var a=hash(ix,iy),b=hash(ix+1,iy),c=hash(ix,iy+1),d=hash(ix+1,iy+1),u=sm(fx),v=sm(fy);return (a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v;}
  function flow(x,y){var e=.02;var n1=vnoise(x,y),n2=vnoise(x+e,y),n3=vnoise(x,y+e);return [(n3-n1)/e,-(n2-n1)/e];}
  var P=[]; var N= innerWidth<720?24:36;
  function seed(){P.length=0; for(var i=0;i<N;i++)P.push({x:Math.random()*W,y:Math.random()*H,vx:0,vy:0,r:Math.random()*1.7+0.5,a:Math.random()*.16+.10,hue:Math.random()<.5?0:1});}
  rs(); seed();
  var mx=-9999,my=-9999,mvx=0,mvy=0,timer=0,boostUntil=0;
  addEventListener('mousemove',function(e){var sx=innerWidth?W/innerWidth:1,sy=innerHeight?H/innerHeight:1;var nx=e.clientX*sx,ny=e.clientY*sy;mvx=nx-mx;mvy=ny-my;mx=nx;my=ny;if(performance.now()>=boostUntil){boostUntil=performance.now()+1500;if(timer&&active())schedule(30);}});
  addEventListener('mouseout',function(e){if(!e.relatedTarget){mx=-9999;my=-9999;mvx=0;mvy=0;}});
  function step(){
    ctx.clearRect(0,0,W,H); ctx.globalCompositeOperation='lighter';
    for(var i=0;i<P.length;i++){var p=P[i];
      var f=flow(p.x*0.0040,p.y*0.0040); var vx=f[0]*1.0, vy=f[1]*1.0;
      if(mx>-9000){var dx=p.x-mx,dy=p.y-my,d=Math.sqrt(dx*dx+dy*dy); if(d<190&&d>0.01){var s=(190-d)/190,tx=-dy/d,ty=dx/d; vx+=tx*s*2.8;vy+=ty*s*2.8;vx+=mvx*0.02*s;vy+=mvy*0.02*s;}}
      p.x+=vx; p.y+=vy; if(p.x<-10)p.x=W+10;if(p.x>W+10)p.x=-10;if(p.y<-10)p.y=H+10;if(p.y>H+10)p.y=-10;
      ctx.beginPath(); ctx.arc(p.x,p.y,p.r*1.9,0,6.2832); ctx.fillStyle= p.hue? ('rgba(100,170,240,'+(p.a*0.4).toFixed(3)+')') : ('rgba(120,160,250,'+(p.a*0.4).toFixed(3)+')'); ctx.fill();
      ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,6.2832); ctx.fillStyle= p.hue? ('rgba(150,205,250,'+p.a.toFixed(3)+')') : ('rgba(170,190,255,'+p.a.toFixed(3)+')'); ctx.fill();
    }
    ctx.globalCompositeOperation='source-over';
  }
  function reduceMotion(){ try{return matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(e){return false;} }
  function active(){ var focused=true; try{ if(typeof document.hasFocus==='function') focused=document.hasFocus(); }catch(e){} return !document.hidden && focused && !document.body.classList.contains('no-anim') && !reduceMotion(); }
  function schedule(ms){ if(timer)clearTimeout(timer); timer=setTimeout(tick,ms); }
  function tick(){
    timer=0;
    if(!active()){ try{ctx.clearRect(0,0,W,H);}catch(e){} return; }
    step();
    schedule(performance.now()<boostUntil ? 60 : 240);
  }
  function start(){ if(timer||!active()) return; mx=-9999;my=-9999;mvx=0;mvy=0; schedule(0); }
  function stop(clear){ if(timer){ clearTimeout(timer); timer=0; } if(clear!==false){ try{ctx.clearRect(0,0,W,H);}catch(e){} } }
  window.__fxRestart=start;
  addEventListener('resize',function(){ rs(); seed(); if(!timer&&active()) start(); });
  addEventListener('focus',function(){ if(!timer) start(); });
  addEventListener('blur',function(){ stop(false); });
  document.addEventListener('visibilitychange',function(){ if(!document.hidden){ start(); } else stop(true); });
  var at=document.getElementById('animTgl'); if(at){at.addEventListener('click',function(){setTimeout(start,0);});}
  var fm=new URLSearchParams(location.search).get('fx'); if(fm){var a=fm.split(','); mx=+a[0]*(innerWidth?W/innerWidth:1);my=+a[1]*(innerHeight?H/innerHeight:1);}
  start();
})();
