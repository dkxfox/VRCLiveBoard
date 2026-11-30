// 控制台前端 · 主逻辑(块 1/2): 基础工具 / 标签页 / 公告板 / 插件 / 数据源 / 环境 / 动效 + 初始化
// 2026-09-11 拆分(见 M-20260911-17): 原 app.js 是一整块 71.7KB; 这里只留"界面主体",
// 安全与权限(旧版套皮)整块移到 app-security.js(按 index.html 的外链顺序在其后加载)。
'use strict';
// 前端错误上报(批 2): 上报自身失败即永久关闭上报 —— 否则 fetch 失败 → unhandledrejection → 再上报 会无限递归
var _feErrOff=false;function feErr(msg){if(_feErrOff)return;try{fetch('/api/fe-err',{method:'POST',body:JSON.stringify({msg:String(msg)})}).catch(function(){_feErrOff=true;});}catch(e){_feErrOff=true;}}
window.onerror=function(m,s,l){feErr(String(m)+(l?(' @'+l):''));};
window.addEventListener('unhandledrejection',function(ev){feErr('Promise拒绝: '+String(ev.reason&&ev.reason.message||ev.reason));});
var $=function(id){return document.getElementById(id)};
// 统一失败上报(批 2): 之前 58 处空 catch 让所有网络/解析失败彻底静默, 排查只能靠猜。
// 按位置去重, 同一处只上报一次; fetch 自身失败也不会递归上报。
var _apiFailSeen={};
function apiFail(where,err){
  try{var k=String(where);if(_apiFailSeen[k])return;_apiFailSeen[k]=1;}catch(e){return;}
  try{console.warn('[api] '+where,err);}catch(e){}
  feErr('[api] '+where+': '+String((err&&err.message)||err));
}
// 页内提示(M-20260911-24): 前端不再用 note() —— 弹窗挡住整个界面, 内容也回看不了; 旧版控制台的反馈
// 都落在页面上(按钮旁 / 结果块 / 底部提示条)。统一走 note(): 不传 target 就上底部提示条(4 秒自动消失),
// 传了 target 就写进那个元素(例如 #plgMsg); 确认类交互仍然用 confirm()。
var _noteTimer=0;
function note(text,kind,target){var m=target?$(target):$("note");if(!m)return;m.textContent=String(text==null?"":text);try{m.style.color=(kind==="warn")?"var(--warn)":((kind==="ok")?"var(--ok)":"");}catch(e){}m.hidden=false;if(target)return;try{clearTimeout(_noteTimer);}catch(e){}_noteTimer=setTimeout(function(){m.hidden=true;},4000);}
// tr 由 app-security.js 提供, 而那个脚本在 app.js **之后**才执行: 微任务里(或立刻返回的 fetch 回调里)调 tr 会撞
// "tr is not defined"(2026-09-25 实机日志: [前端] Promise拒绝)。这里先放一个兜底(按原键显示 + 提醒一次),
// app-security.js 执行时会用真正的 tr 覆盖掉它; 真正要修的是"别在加载期同步用 tr"。
if (typeof window.tr !== 'function') {
  window.tr = function (k) { try { if (!window.__trFallbackLogged) { window.__trFallbackLogged = 1; console.warn('[i18n] tr() not ready yet (app-security.js has not run); showing raw keys for now: ' + String(k)); } } catch (e) {} return String(k); };
}
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
// tabs
document.querySelectorAll('#tabs .tab').forEach(function(tab){tab.onclick=function(){document.querySelectorAll('#tabs .tab').forEach(function(x){x.classList.remove('on');});document.querySelectorAll('[id^=tab-]').forEach(function(p){p.hidden=true;});tab.classList.add('on');try{document.body.classList.toggle('kbd-tab', tab.dataset.tab==='kbd');}catch(e){}var p=$('tab-'+tab.dataset.tab);if(p)p.hidden=false;};});
try{var qp=new URLSearchParams(location.search).get('tab');if(qp){var qbt=document.querySelector('.tab[data-tab="'+qp+'"]');if(qbt)qbt.click();}}catch(e){apiFail('app.js',e);}
// composer
var box=$('box'),cur=$('curChat');
if(box&&$('send')){$('send').onclick=async function(){var tx=box.value;if(!tx.trim())return;try{var r=await fetch('/v1/chatbox',{method:'POST',body:JSON.stringify({text:tx})});var j=await r.json();if(j.ok){if(cur)cur.textContent=tx;}else note(tr('sendFailShort')+': '+(j.error||''),'warn');}catch(e){apiFail('#send',e);}};
box.addEventListener('keydown',function(e){if(e.ctrlKey&&e.key==='Enter'){$('send').click();}});
box.addEventListener('input',function(){var c=$('charCount');if(c)c.textContent=box.value.length;});}
// board
var pages=[],curIdx=0;
async function loadPages(){try{var r=await fetch('/api/config');var c=await r.json();pages=(c.pages||[]).slice();renderBoard();}catch(e){apiFail('loadPages',e);}}
function fl(t){return String(t||'').split('\n')[0]}
function renderBdEditor(){
  var list=$('bdList');if(!list)return;list.innerHTML='';
  pages.forEach(function(p,i){var d=document.createElement('div');d.className='edrow'+(i===curIdx?' on':'');d.style.cursor='pointer';
    d.innerHTML='<span class="mono">'+(i+1)+'</span><span class="snip">'+esc(fl(p.text))+'</span><span class="ops"><button class="small gray" data-a="up" data-i="'+i+'">↑</button><button class="small gray" data-a="down" data-i="'+i+'">↓</button></span>';
    // 悬停可看全文(M-20260911-49): 列表里现在最多显示两行, 完整首行放进 title
    (function(){var sn=d.querySelector('.snip');if(sn)sn.title=fl(p.text);})();
    d.onclick=function(){curIdx=i;renderBoard();};
    d.querySelectorAll('button').forEach(function(b){b.onclick=function(ev){ev.stopPropagation();var a=b.dataset.a,i=+b.dataset.i;if(a==='up'&&i>0){var tp=pages[i-1];pages[i-1]=pages[i];pages[i]=tp;if(curIdx===i)curIdx=i-1;}if(a==='down'&&i<pages.length-1){var t2=pages[i];pages[i]=pages[i+1];pages[i+1]=t2;if(curIdx===i)curIdx=i+1;}renderBoard();};});
    list.appendChild(d);});
  var bdt=$('bdText');if(bdt&&pages[curIdx])bdt.value=pages[curIdx].text;
  var prev=$('bdPrev');if(prev)prev.textContent=pages[curIdx]?(pages[curIdx].text||tr('emptyPage')):tr('emptyPage');
  applyBdPrevWidth();
}
function renderBoard(){
  var pt=$('pageText');if(pt&&pages.length)pt.textContent=pages[curIdx].text||'-';
  var bc=$('boardCount');if(bc)bc.textContent=tr('boardCountN').replace('{n}',pages.length);
  var pn=$('pgNum');if(pn)pn.textContent=tr('pageNum').replace('{a}',curIdx+1).replace('{b}',pages.length);
  var bh=$('bdHint');if(bh)bh.textContent=tr('boardHint').replace('{n}',pages.length);
  var el=$('edlist');if(el){el.innerHTML='';
    pages.forEach(function(p,i){var d=document.createElement('div');d.className='edrow';
      d.innerHTML='<span class="drag">⠿</span><span class="mono">'+(i+1)+'</span><span class="snip">'+esc(fl(p.text))+'</span><span class="ops"><button class="small gray" data-a="up" data-i="'+i+'">↑</button><button class="small gray" data-a="down" data-i="'+i+'">↓</button><button class="small gray" data-a="del" data-i="'+i+'">'+tr('delBtn')+'</button></span>';
      (function(){var sn=d.querySelector('.snip');if(sn)sn.title=fl(p.text);})();
      el.appendChild(d);});
    el.querySelectorAll('button').forEach(function(b){b.onclick=function(){var a=b.dataset.a,i=+b.dataset.i;if(a==='up'&&i>0){var tp=pages[i-1];pages[i-1]=pages[i];pages[i]=tp;if(curIdx===i)curIdx=i-1;}if(a==='down'&&i<pages.length-1){var t2=pages[i];pages[i]=pages[i+1];pages[i+1]=t2;if(curIdx===i)curIdx=i+1;}if(a==='del')pages.splice(i,1);renderBoard();};});}
  renderBdEditor();
}
if($('pgPrev'))$('pgPrev').onclick=function(){if(pages.length)curIdx=(curIdx-1+pages.length)%pages.length;renderBoard();};
if($('pgNext'))$('pgNext').onclick=function(){if(pages.length)curIdx=(curIdx+1)%pages.length;renderBoard();};
if($('addPage'))$('addPage').onclick=function(){pages.push({text:tr('newPageText')});curIdx=pages.length-1;renderBoard();};
if($('bdAdd'))$('bdAdd').onclick=function(){pages.push({text:tr('newPageText')});curIdx=pages.length-1;renderBoard();};
if($('bdSave'))$('bdSave').onclick=async function(){pages[curIdx].text=$('bdText').value;try{var r=await fetch('/api/config',{method:'POST',body:JSON.stringify({pages:pages})});var j=await r.json();if(!j.ok)note(tr('saveFail'),'warn');else note(tr('savedOk')+(j.pageCount!=null?j.pageCount:pages.length)+tr('savedOk2'),'ok');}catch(e){note(tr('saveFail'),'warn');}renderBoard();};
// ===== 公告板补接线(M-20260907-01 批 A) =====
function applyBdPrevWidth(){var w=$('bdWidth'),p=$('bdPrev');if(!w||!p)return;var n=Math.max(8,Math.min(144,Math.round(Number(w.value)||28)));w.value=n;p.style.width=n+'ch';p.style.maxWidth='100%';}
if($('boardEdit'))$('boardEdit').onclick=function(){var em=$('editMode');if(!em)return;var show=em.hidden;em.hidden=!show;this.classList.toggle('on',show);
  // 编辑态给 #tab-dash 挂 .editing(M-20260911-49): 正文限高, 卡片高度不再随文本长度变化
  var td=$('tab-dash');if(td)td.classList.toggle('editing',show);
  if(show)renderBoard();};
if($('bdVarBtn'))$('bdVarBtn').onclick=function(){var s=$('bdVar'),tx=$('bdText');if(!s||!tx)return;var v=s.value;var st=(tx.selectionStart==null)?tx.value.length:tx.selectionStart,en=(tx.selectionEnd==null)?st:tx.selectionEnd;tx.value=tx.value.slice(0,st)+v+tx.value.slice(en);tx.selectionStart=tx.selectionEnd=st+v.length;tx.focus();};
if($('bdDup'))$('bdDup').onclick=function(){if(!pages.length)return;pages.splice(curIdx+1,0,{text:String((pages[curIdx]||{}).text||'')});curIdx++;renderBoard();};
if($('bdDel'))$('bdDel').onclick=function(){if(!pages.length)return;if(!confirm(tr('delPageConfirm')))return;pages.splice(curIdx,1);if(curIdx>=pages.length)curIdx=Math.max(0,pages.length-1);renderBoard();};
if($('bdWidth'))$('bdWidth').onchange=applyBdPrevWidth;
if($('bdRot')){(async function(){try{var c=await (await fetch('/api/config')).json();var el=$('bdRot');if(el)el.value=Math.max(3,Math.round((Number(c.rotationMs)||8000)/1000));}catch(e){apiFail('#bdRot',e);}})();$('bdRot').onchange=async function(){var s=Math.max(3,Math.round(Number(this.value)||8));this.value=s;try{await fetch('/api/config',{method:'POST',body:JSON.stringify({rotationMs:s*1000})});}catch(e){apiFail('#bdRot',e);}};}
// ===== 批 A 补接线: 数据源 / 翻译 / 高级 / 日志(M-20260907-01) =====
var SRC_DEFAULT_PRIO={pages:5,hardware:10,media:30,livetranslate:40,ocrregion:45};
if($('prioReset'))$('prioReset').onclick=async function(){try{var s=await (await fetch('/api/status')).json();var arr=s.sources||[];for(var i=0;i<arr.length;i++){var d=SRC_DEFAULT_PRIO[arr[i].id];if(d!==undefined)await fetch('/api/sources',{method:'POST',body:JSON.stringify({id:arr[i].id,priority:d})});}}catch(e){apiFail('#prioReset',e);}try{pollStatus();}catch(e){apiFail('#prioReset',e);}};
if($('ltCheckBtn'))$('ltCheckBtn').onclick=async function(){var st=$('ltStatus');try{var lt=await (await fetch('/api/ocrtl-lt')).json();if(st){st.textContent=lt.found?((lt.model||'LiveTranslate')+' → '+(lt.targetLang||'')):tr('ltNotFound');st.style.color=lt.found?'var(--ok)':'var(--warn)';}}catch(e){if(st){st.textContent=tr('ltNotFound');st.style.color='var(--warn)';}}};
if($('ltDownloadBtn'))$('ltDownloadBtn').onclick=function(){window.open('https://space.bilibili.com/21426055/lists/7714676?type=season','_blank');};
if($('visSave'))$('visSave').onclick=async function(){try{var body={apiBase:(($('transApiBase')||{}).value||'').trim(),model:(($('transApiModel')||{}).value||'').trim()};var k=(($('transApiKey')||{}).value||'').trim();if(k)body.apiKey=k;var j=await (await fetch('/api/ocrtl-vision',{method:'POST',body:JSON.stringify(body)})).json();note(j&&j.ok?tr('visSaved'):(tr('visSaveFail')+((j&&j.error)||'')));}catch(e){note(tr('visSaveFail')+e.message,'warn');}};
// 截图翻译的进度/结果落在按钮旁(M-20260911-22): 旧版写在 #ocrtlState/#ocrtlOut, 新版移植时改成了弹窗
// —— 而且 alert 弹在**整轮跑完之后**(/api/ocrtl 是同步等待整条流水线), 只有一句"进行中", 用户等于得不到反馈。
function shotHint(text,warn){var m=$('shotMsg');if(!m)return;m.textContent=text;try{m.style.color=warn?'var(--warn)':'var(--ok)';}catch(e){}}
if($('btnShot'))$('btnShot').onclick=async function(){var btn=this;if(btn)btn.disabled=true;shotHint(tr('ocrRunning'),true);var out=$('shotOut');if(out){out.style.display='none';out.textContent='';}try{var ov={mode:((window.__dsel?window.__dsel.get('transMode'):'')||undefined),delayMs:(Number(($('ocrDelay')||{}).value)||5)*1000,displayMs:(Number(($('ocrDisplay')||{}).value)||8)*1000,loops:Number(($('ocrLoops')||{}).value)||2};var j=await (await fetch('/api/ocrtl',{method:'POST',body:JSON.stringify(ov)})).json();if(j&&j.ok&&j.result){shotHint('',false);if(out){out.textContent=(j.result.visionError?(tr('visionFail')+j.result.visionError+'\n\n'):'')+tr('ocrSrcLabel')+'\n'+j.result.ocr+'\n\n'+tr('ocrTrLabel')+(j.result.model||'-')+tr('ocrTrLabel2')+'\n'+(j.result.translated||'');out.style.display='block';}if(j.result.visionError)shotHint(tr('visionFail')+String(j.result.visionError).slice(0,60),true);}else{shotHint(tr('loadFail')+((j&&j.error)||''),true);}}catch(e){shotHint(tr('loadFail')+e.message,true);}if(btn)btn.disabled=false;};
if($('transRegion')){(async function(){try{var c=await (await fetch('/api/config')).json();var md=((c.ocrtl||{}).capture||{}).mode||'window';var v={window:0,region:1,screen:2}[md];if(window.__dsel)window.__dsel.set('transRegion',md);}catch(e){apiFail('#transRegion',e);}})();$('transRegion').onchange=async function(){var md=['window','region','screen'][this.selectedIndex]||'window';try{await fetch('/api/capture/set',{method:'POST',body:JSON.stringify({mode:md})});}catch(e){apiFail('#transRegion',e);}};}
if($('capFullBtn'))$('capFullBtn').onclick=async function(){try{await fetch('/api/capture/set',{method:'POST',body:JSON.stringify({mode:'screen'})});if(window.__dsel)window.__dsel.set('transRegion','screen');}catch(e){apiFail('#transRegion',e);}};
if($('capAdjBtn'))$('capAdjBtn').onclick=function(){window.open('/api/capture/preview','_blank');};
// 识别方式与三个参数: 改了立刻落盘(M-20260911-23) —— 面板上的值都读自 config, 只读不写就是"改了等于没改", 重启回默认。
function saveOcrtl(body,where){fetch('/api/ocrtl-vision',{method:'POST',body:JSON.stringify(body)}).then(function(r){return r.json();}).then(function(j){var o=(j&&j.ocrtl)||null;if(!o)return;if($('ocrDelay'))$('ocrDelay').value=Math.round(o.delayMs/1000);if($('ocrDisplay'))$('ocrDisplay').value=Math.round(o.displayMs/1000);if($('ocrLoops'))$('ocrLoops').value=o.loops;if(window.__dsel)window.__dsel.set('transMode',o.mode||'auto');if(window.__dsel&&o.promptMode)window.__dsel.set('transScope',o.promptMode);scopeDesc();}).catch(function(e){apiFail(where,e);});}
if($('ocrDelay')){(async function(){try{var c=await (await fetch('/api/config')).json();var o=c.ocrtl||{};if($('ocrDelay'))$('ocrDelay').value=Math.round((Number(o.delayMs)||5000)/1000);if($('ocrDisplay'))$('ocrDisplay').value=Math.round((Number(o.displayMs)||8000)/1000);if($('ocrLoops'))$('ocrLoops').value=Number(o.loops)||2;}catch(e){apiFail('#ocrLoops',e);}})();[['ocrDelay','delayMs'],['ocrDisplay','displayMs'],['ocrLoops','loops']].forEach(function(p){var el=$(p[0]);if(!el)return;el.onchange=function(){var v=Number(this.value)||0;var b={};b[p[1]]=(p[1]==='loops')?Math.round(v):Math.round(v*1000);saveOcrtl(b,'#'+p[0]);};});}
// (transMode 的 onchange 已改为 __dsel.onChange, 见文件末尾)
// 翻译范围两档(2026-09-12): 说明文字随选项变化, 改完立即落盘(与识别方式同口径)
function scopeDesc(){var el=$('transScopeDesc');if(!el)return;var m=((window.__dsel?window.__dsel.get('transScope'):'')==='smart')?'smart':'full';el.textContent=tr(m==='smart'?'visScopeDescSmart':'visScopeDescFull');}
// (transScope 的 onchange 已改为 __dsel.onChange)
if($('expCfg'))$('expCfg').onclick=async function(){try{var r=await fetch('/api/config/export');if(r.status===403){note(tr('needL1'),'warn');return;}var j=await r.json();if(!j||!j.ok){note(tr('saveFail'),'warn');return;}var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(j.config,null,2)],{type:'application/json'}));a.download=j.filename||'config.json';document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);if(a.parentNode)a.parentNode.removeChild(a);},1500);}catch(e){note(tr('saveFail'),'warn');}};
if($('impCfg'))$('impCfg').onclick=function(){var f=document.createElement('input');f.type='file';f.accept='.json';f.onchange=function(){var file=f.files&&f.files[0];if(!file)return;var rd=new FileReader();rd.onload=async function(){try{var j=await (await fetch('/api/config/import',{method:'POST',body:String(rd.result)})).json();note(j&&j.ok?tr('cfgImportOk'):(tr('cfgImportFail')+((j&&j.error)||'')));}catch(e){note(tr('cfgImportBad'),'warn');}};rd.readAsText(file);};f.click();};
if($('webSave'))$('webSave').onclick=async function(){var v=Number(($('webPort')||{}).value);if(!v){note(tr('saveFail'),'warn');return;}try{var j=await (await fetch('/api/ports/web',{method:'POST',body:JSON.stringify({port:v})})).json();if(!j||!j.ok){note(tr('saveFail')+((j&&j.error)||''),'warn');return;}await fetch('/api/desktop/restart',{method:'POST',body:'{}'});}catch(e){note(tr('saveFail'),'warn');}};
if($('portsCheckBtn'))$('portsCheckBtn').onclick=async function(){var out=$('portsOut');if(out)out.textContent='…';try{var j=await (await fetch('/api/ports/check')).json();var s='';var u=j.udp9000||{};if(u.occupied===false)s=tr('portsUdpFree');else if(u.occupied===true){var nm=String(u.name||('PID '+(u.pid||'?')));s=nm.toLowerCase().indexOf('vrchat')>=0?tr('portsUdpOk'):(tr('portsUdpBusy')+nm);}else s=tr('portsUdpUnknown');if(j.vrc){s+='\n'+(j.vrc.running?(j.vrc.oscEnabled?(tr('portsVrcOn')+(j.vrc.oscPort||'?')):tr('portsVrcOff')):tr('portsVrcStop'));}var actual=19190;try{var pj=await (await fetch('/api/ports')).json();actual=(pj.web||{}).actual||19190;}catch(e){apiFail('sec-batchA',e);}var busy=(j.tcpAround||[]).filter(function(x){return x.port!==actual;});if(busy.length)s+='\n'+tr('portsTcpBusy')+busy.map(function(x){return x.port+'('+x.name+')';}).join(' ');if(out)out.textContent=s;}catch(e){if(out)out.textContent=tr('portsCheckErr')+e.message;}};
if($('logCopy'))$('logCopy').onclick=async function(){var el=$('logView');var txt=el?el.textContent:'';try{await navigator.clipboard.writeText(txt);note(tr('healthCopied'),'ok');}catch(e){try{var ta=document.createElement('textarea');ta.value=txt;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();note(tr('healthCopied'),'ok');}catch(e2){apiFail('#logView',e2);}}};
var logAutoIv=null;
if($('logAuto'))$('logAuto').onchange=function(){if(this.checked){if(logAutoIv)clearInterval(logAutoIv);logAutoIv=setInterval(loadLogs,3000);}else{if(logAutoIv)clearInterval(logAutoIv);logAutoIv=null;}};
if($('dC'))$('dC').onclick=function(){var dr=$('drawer'),sc=$('scrim');if(dr)dr.classList.remove('open');if(sc)sc.classList.remove('on');};
// ===== 批 B 补缺失面板(M-20260907-01) =====
var capDrag=null,capRatio=1;
function capLoad(){var img=$('capImg'),rect=$('capRect'),sel=$('capSel');if(!img)return;if(rect)rect.style.display='none';if(sel)sel.textContent='';img.onload=function(){capRatio=img.naturalWidth/img.getBoundingClientRect().width;if(sel)sel.textContent='('+img.naturalWidth+'×'+img.naturalHeight+'px)';};img.onerror=function(){if(sel)sel.textContent=tr('loadFail');};img.src='/api/capture/preview?t='+Date.now();}
if($('capAdjBtn'))$('capAdjBtn').onclick=function(){var ov=$('capOverlay');if(!ov)return;ov.style.display='flex';capLoad();};
if($('capRefresh'))$('capRefresh').onclick=capLoad;
if($('capCancel'))$('capCancel').onclick=function(){var ov=$('capOverlay');if(ov)ov.style.display='none';};
if($('capSave'))$('capSave').onclick=async function(){var el=$('capRect'),sel=$('capSel');if(!el||!el.style.width||el.style.display==='none'){if(sel)sel.textContent=tr('capHint');return;}var x=Math.round(parseFloat(el.style.left)*capRatio),y=Math.round(parseFloat(el.style.top)*capRatio),w=Math.round(parseFloat(el.style.width)*capRatio),h=Math.round(parseFloat(el.style.height)*capRatio);try{var j=await (await fetch('/api/capture/set',{method:'POST',body:JSON.stringify({mode:'region',region:{x:x,y:y,w:w,h:h}})})).json();if(j&&j.ok){var s=$('transRegion');if(s)s.selectedIndex=1;if(sel)sel.textContent=tr('capSaved');setTimeout(function(){var ov=$('capOverlay');if(ov)ov.style.display='none';},700);}}catch(e){apiFail('#capOverlay',e);}};
(function(){var img=$('capImg');if(!img)return;img.addEventListener('mousedown',function(e){e.preventDefault();var r=img.getBoundingClientRect();capDrag={sx:(e.clientX-r.left),sy:(e.clientY-r.top)};});img.addEventListener('mousemove',function(e){if(!capDrag)return;var r=img.getBoundingClientRect();var cx=Math.min(Math.max(e.clientX-r.left,0),r.width),cy=Math.min(Math.max(e.clientY-r.top,0),r.height);var left=Math.min(capDrag.sx,cx),top=Math.min(capDrag.sy,cy),el=$('capRect');if(!el)return;el.style.left=left+'px';el.style.top=top+'px';el.style.width=Math.abs(cx-capDrag.sx)+'px';el.style.height=Math.abs(cy-capDrag.sy)+'px';el.style.display='block';var sel=$('capSel');if(sel)sel.textContent=Math.round(left*capRatio)+','+Math.round(top*capRatio)+' '+Math.round(Math.abs(cx-capDrag.sx)*capRatio)+'×'+Math.round(Math.abs(cy-capDrag.sy)*capRatio);});window.addEventListener('mouseup',function(){capDrag=null;});})();
if($('plgImport'))$('plgImport').onclick=async function(){var f=$('plgZip'),m=$('plgMsg');var path=f?(f.value||'').trim():'';if(!path){note(tr('importNeedPath'),'plgMsg');return;}try{var j=await (await fetch('/api/plugins/import',{method:'POST',body:JSON.stringify({path:path})})).json();if(m)m.textContent=(j&&j.ok)?(tr('importOk')+(j.id||path)+tr('importOk2')):(tr('importFail')+((j&&j.error)||''));if(j&&j.ok){if(f)f.value='';setTimeout(loadPlugins,800);}}catch(e){if(m)m.textContent=tr('importFail')+e.message;}};
// 刷新前先重扫目录(M-20260911-33): 旧版先 POST /api/plugins/scan 再加载, 新版只 loadPlugins -> 手动拖进去的插件点刷新看不到
if($('plgRefresh'))$('plgRefresh').onclick=async function(){try{await fetch('/api/plugins/scan',{method:'POST',body:'{}'});}catch(e){apiFail('#plgRefresh',e);}loadPlugins();};
// 打开插件文件夹(2026-09-19): 接口不收任何路径参数, 只开固定的 <程序目录>/plugins
if($('plgOpenDir'))$('plgOpenDir').onclick=async function(){try{var j=await (await fetch('/api/plugins/open-dir',{method:'POST',body:'{}'})).json();if(j&&j.ok)note(tr('plgOpenDirOk')+(j.dir?(' '+j.dir):''),'ok');else note(tr('opFail')+': '+((j&&j.error)||''),'warn');}catch(e){apiFail('#plgMsg',e);}};
if($('plgPrioReset'))$('plgPrioReset').onclick=async function(){try{var l=await (await fetch('/api/plugins')).json();var arr=Array.isArray(l)?l:(l.plugins||l.entries||[]);for(var i=0;i<arr.length;i++){await fetch('/api/plugins/config',{method:'POST',body:JSON.stringify({id:arr[i].id,cfg:{priority:null}})});}}catch(e){apiFail('#plgPrioReset',e);}loadPlugins();};
(function(){fetch('/api/version').then(function(r){return r.json();}).then(function(j){var v=$('ver');if(v)v.textContent=tr('verLine')+(j.version||'')+tr('codeName')+tr('sigAuthor')+tr('sigBuiltWith');}).catch(function(e){apiFail('#ver',e);});
  // 检查更新(L1, 2026-09-19): 页头按钮 + 更新面板。
  //   更新内容走 jsDelivr 上的 version.json(国内可用), 产物体积/哈希走 GitHub API 的**可选增强** ——
  //   拉不到就退化成"打开下载页", 不影响看到更新内容。远端文本一律用 textContent 渲染, 绝不拼 innerHTML。
  var updData=null;
  function updOfficial(u){return /^https:\/\/(github\.com\/dkxfox\/VRCLiveBoard|cdn\.jsdelivr\.net\/gh\/dkxfox\/VRCLiveBoard)(\/[A-Za-z0-9._~%\/-]*)?$/.test(String(u||''));}
  function updBytes(n){n=Number(n)||0;if(n<=0)return '-';if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';if(n<1073741824)return (n/1048576).toFixed(1)+' MB';return (n/1073741824).toFixed(2)+' GB';}
  function renderUpd(j){
    var ti=$('updTitle'),ln=$('updLine'),nt=$('updNotes'),as=$('updAsset'),ms=$('updMsg'),op=$('updOpen');
    var cur=(j&&j.current)||'',rem=(j&&j.remote)||null,nw=!!(j&&j.newer),ver=String((rem&&rem.version)||'');
    if(ti)ti.textContent=nw?tr('updateNewTitle'):tr('updateUpTitle');
    if(ln){var fl=(j&&j.flavor)==='lite'?tr('updateFlavorLite'):((j&&j.flavor)==='self-contained'?tr('updateFlavorSelf'):tr('updateFlavorSource'));ln.textContent=tr('updateCurrent')+' '+cur+(nw?(' → '+tr('updateLatest')+' '+ver+((rem&&rem.codename)?(' · '+rem.codename):'')):'')+' · '+fl;}
    if(nt){nt.textContent='';if(nw){(j.entries||[]).forEach(function(e){var box=document.createElement('div');box.style.margin='0 0 8px';var hd=document.createElement('b');hd.textContent='v'+e.version+(e.date?(' · '+e.date):'');box.appendChild(hd);(e.notes||[]).forEach(function(n){var d=document.createElement('div');d.style.paddingLeft='12px';d.textContent='· '+n;box.appendChild(d);});nt.appendChild(box);});}}
    if(as){if(j&&j.asset){as.textContent=j.asset.name+'\n'+tr('updateSize')+' '+updBytes(j.asset.bytes)+'  ·  SHA256 '+(j.asset.sha256||tr('updateNoSum'));}else if(nw){as.textContent=tr('updateManualHint');}else{as.textContent='';}}
    if(ms)ms.textContent=(j&&j.problems&&j.problems.length)?j.problems.join(' / '):'';
    if(op){var u=(j&&j.asset&&j.asset.url)||((rem&&rem.releaseUrl)||'');if(updOfficial(u)){op.setAttribute('href',u);op.style.display='';}else{op.removeAttribute('href');op.style.display='none';}}
  }
  function openUpd(){var m=$('updModal');if(!m)return;m.style.display='flex';renderUpd(updData);}
  function closeUpd(){var m=$('updModal');if(m)m.style.display='none';}
  window.__checkUpdate=function(force){
    var btn=$('btnUpdate'),uh=$('updateHint');
    // 注意: 这里不能同步用 tr() —— 取词函数定义在 app-security.js, 而它在 index.html 里排在 app.js 之后
    // (G-BOOT 抓到过一次: 同步调用会让 app.js 顶层直接抛 "tr is not defined")。按钮文案由 data-t 初始渲染。
    if(btn)btn.disabled=true;
    return fetch('/api/version/check'+(force?'?force=1':'')).then(function(r){return r.json();}).then(function(j){
      updData=j||null;
      if(btn){btn.disabled=false;var nw=!!(j&&j.newer);btn.textContent=nw?tr('updateBtn'):tr('updateCheckBtn');if(nw)btn.classList.add('pri');else btn.classList.remove('pri');}
      if(uh){uh.textContent='';if(j&&j.newer){var url=(j.remote&&j.remote.releaseUrl)||'';if(updOfficial(url)){var a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener';a.style.color='var(--accent)';a.textContent=tr('updateNew').replace('{ver}',String((j.remote&&j.remote.version)||'')).replace('{name}','');uh.appendChild(a);}}}
      return j;
    }).catch(function(e){if(btn){btn.disabled=false;btn.textContent=tr('updateCheckBtn');}if(uh)uh.textContent=tr('updateFail');apiFail('#updateHint',e);});
  };
  (function(){
    var b=$('btnUpdate');if(b)b.onclick=function(){openUpd();window.__checkUpdate(true).then(function(){renderUpd(updData);});};
    var c=$('updClose');if(c)c.onclick=closeUpd;
    var m=$('updModal');if(m)m.onclick=function(ev){if(ev.target===m)closeUpd();};
    var rt=$('updRetry');if(rt)rt.onclick=function(){var ms=$('updMsg');if(ms)ms.textContent=tr('updateChecking');window.__checkUpdate(true).then(function(){renderUpd(updData);});};
    var cp=$('updCopy');if(cp)cp.onclick=async function(){var s=(updData&&updData.asset&&updData.asset.sha256)||'';var ms=$('updMsg');if(!s){if(ms)ms.textContent=tr('updateNoSum');return;}try{await navigator.clipboard.writeText(s);if(ms)ms.textContent=tr('updateCopied');}catch(e){if(ms)ms.textContent=tr('updateNoSum');}};
  })();
  // 6 小时复查一次(M-20260911-33): 旧版有轮询, 新版移植时只在加载时查一次 —— 挂机用户永远看不到新版本提示
  window.__checkUpdate();setInterval(window.__checkUpdate, 6*3600*1000);})();
// 体检报告(M-20260911-33): 旧版复制的是格式化体检报告(/api/health), 新版退化成 /api/ports/check 的原始 JSON
function fmtHealth(o,d){d=d||0;var out=[];for(var k in o){var v=o[k];if(v==null)continue;var pad=new Array(d+1).join('  ');if(typeof v==='object'){out.push(pad+k+':');if(Array.isArray(v))out.push(pad+'  ('+v.length+' items)');else out.push(fmtHealth(v,d+1));}else out.push(pad+k+': '+v);}return out.join('\n');}
if($('healthCopy'))$('healthCopy').onclick=async function(){try{var j=null;try{j=await (await fetch('/api/health')).json();}catch(e1){j=null;}var txt;if(j&&typeof j==='object'){txt=fmtHealth(j);}else{txt=JSON.stringify(await (await fetch('/api/ports/check')).json(),null,2);}await navigator.clipboard.writeText(txt);note(tr('healthCopied'),'ok');}catch(e){apiFail('#healthCopy',e);}};
if($('diagCopy'))$('diagCopy').onclick=async function(){var out=$('diagOut'),txt=out?out.textContent:'';try{await navigator.clipboard.writeText(txt);note(tr('healthCopied'),'ok');}catch(e){apiFail('#diagOut',e);}};
if($('logErrOnly'))$('logErrOnly').onchange=loadLogs;
function bdSetCompact(on){var l=$('bdList'),e=$('edlist');if(l)l.classList.toggle('compact',!!on);if(e)e.classList.toggle('compact',!!on);}
if($('collapseAll'))$('collapseAll').onclick=function(){bdSetCompact(true);};
if($('expandAll'))$('expandAll').onclick=function(){bdSetCompact(false);};
// ===== 插件卡片 =====
function plgName(p){var M={'friend-welcome':'plgNameFriendWelcome','scheduled-board':'plgNameScheduled','weather-board':'plgNameWeather','netease-lyrics':'plgNameNetease'};return M[p.id]?tr(M[p.id]):(p.name||p.id);}var plgArr=[];
function plgPermsDesc(p){var ps=p.permissions||{};var parts=[];if(ps.network)parts.push(tr('permNetShort')+(ps.network==='whitelist'?('('+tr('polWhitelistShort')+')'):''));if(ps.process)parts.push(tr('permProcShort'));if(ps.writeFile)parts.push(tr('permWriteShort'));if(ps.readFile)parts.push(tr('permReadShort'));if(ps.ai)parts.push(tr('plgAiShort'));return parts.length?parts.join(' · '):tr('plgNone');}
function plgPermsHtml(p){var ps=p.permissions||{};var fs=ps.filesystem||{};var rd=Array.isArray(fs.read)?fs.read:[];var wr=Array.isArray(fs.write)?fs.write:[];var net=Array.isArray(ps.network)?ps.network:[];var ports=Array.isArray(ps.ports)?ps.ports:[];var out=[];function item(label,scope,cons,high){out.push('<div style="margin:2px 0"><b'+(high?' style="color:var(--err)"':'')+'>· '+label+'</b>: '+scope+'<br><span style="font-size:12px;'+(high?'color:var(--warn);font-weight:700':'color:var(--muted)')+'">　'+tr('plgConsOver')+': '+cons+'</span></div>');}item(tr('permNetShort'),net.length?(tr('plgOnlyAllow')+' '+net.join(', ')):tr('plgNoNet'),tr('plgNetCons'),false);if(rd.length||wr.length)item(tr('plgFile'),(rd.length?(tr('plgReadPrefix')+rd.join(', ')+']'):tr('plgUnreadable'))+(wr.length?(' · '+tr('plgWritePrefix')+wr.join(', ')+']'):(' · '+tr('plgUnwritable'))),tr('plgFileCons'),!!wr.length);else item(tr('plgFile'),tr('plgFileSelf'),tr('plgFileSelfCons'),false);if(ps.process)item(tr('permProcShort'),tr('plgProcScope'),tr('plgProcCons'),true);if(ports.length)item(tr('plgPort'),ports.join(', '),tr('plgPortCons'),false);if(ps.ai)item(tr('plgAiShort'),tr('plgAiScope'),tr('plgAiCons'),true);return out.join('');}
function plgToggle(url,id){return fetch(url,{method:'POST',body:JSON.stringify({id:id})}).then(function(r){return r.json();}).then(function(j){if(j&&j.ok===false){note(tr('opFail')+': '+(j.error||''),'warn');}setTimeout(loadPlugins,600);});}
function plgWarn(p,onOk){var m=$('plgModal');if(!m){onOk();return;}var hr=!!(p.permissions&&(p.permissions.process||(p.permissions.ai&&p.permissions.ai.tasks&&p.permissions.ai.tasks.length)));m.style.display='flex';$('plgModalTitle').textContent=tr('plgModalTitle');$('plgWarnText').innerHTML='<b>'+esc(plgName(p))+'</b> v'+esc(p.version||'')+(p.author?(' · '+esc(p.author)):'')+'<br><span style="color:var(--muted)">'+esc(p.description||'')+'</span><br><br><b>'+tr('plgReqPerms')+':</b><br>'+plgPermsHtml(p)+'<br><br><b>'+tr('plgNote')+':</b> '+tr('plgWarnNote');var row=$('plgTypeRow');if(row)row.style.display=hr?'flex':'none';var ti=$('plgTypeName');if(ti){ti.value='';if(hr)ti.placeholder=tr('plgTypePh');
    // 高危确认框的易用性修复(M-20260911-48): ① 自动聚焦 ② 回车=确认 ③ 名称或 ID 都接受
    // —— 旧版提示写的是"插件名", 而这里只比对 id, 按提示输入中文名永远匹配不上(用户报"打不了字/不好用")
    if(hr){try{ti.focus();}catch(e0){}
      ti.onkeydown=function(ev){if(ev&&ev.key==='Enter'){var b0=$('plgConfirm');if(b0&&!b0.disabled)b0.click();}};}}var rn=$('plgRiskNote');if(rn)rn.textContent='';$('plgCancel').textContent=tr('cancel');$('plgCancel').className='gray';var n=5;var btn=$('plgConfirm');btn.disabled=true;btn.textContent=tr('plgConfirmCountdown').replace('{n}',n);if(window._plgIv)clearInterval(window._plgIv);window._plgIv=setInterval(function(){n--;if(n<=0){clearInterval(window._plgIv);btn.disabled=false;btn.textContent=tr('plgConfirmText');}else{btn.textContent=tr('plgConfirmCountdown').replace('{n}',n);}},1000);btn.onclick=function(){if(btn.disabled)return;if(hr){var tv=String((($('plgTypeName')||{}).value)||'').trim().toLowerCase();
        var wantId=String(p.id||'').trim().toLowerCase();
        var wantName=String(plgName(p)||'').trim().toLowerCase();
        if(tv!==wantId && tv!==wantName){var rn2=$('plgRiskNote');if(rn2)rn2.textContent='⚠ '+tr('plgTypeBad');return;}}m.style.display='none';onOk();};$('plgCancel').onclick=function(){m.style.display='none';clearInterval(window._plgIv);};}
// 相机运镜(camera-path) 自定义卡片: 预设列表 + 一键导入播放/停止(2026-10-30)
function plgCameraPath(p, body){
  body.innerHTML='';
  var head=document.createElement('div');head.className='sub';head.style.margin='0 0 6px';head.textContent=tr('cpTitle')+' — '+tr('cpDesc');body.appendChild(head);
  var row=document.createElement('div');row.className='row';row.style.cssText='gap:8px;flex-wrap:wrap;margin:6px 0;align-items:center';
  var labDelay=document.createElement('label');labDelay.className='sub';labDelay.textContent=tr('cpDelay')+' ';
  var inDelay=document.createElement('input');inDelay.type='number';inDelay.min='0';inDelay.max='60';inDelay.style.width='64px';inDelay.value='1';labDelay.appendChild(inDelay);
  var labAuto=document.createElement('label');labAuto.className='sub';labAuto.textContent=tr('cpAutoStop')+' ';
  var inAuto=document.createElement('input');inAuto.type='number';inAuto.min='0';inAuto.max='600';inAuto.style.width='64px';inAuto.value='0';labAuto.appendChild(inAuto);
  var bSave=document.createElement('button');bSave.className='small';bSave.textContent=tr('cpSave');
  var bRefresh=document.createElement('button');bRefresh.className='small gray';bRefresh.textContent=tr('cpRefresh');
  var bStop=document.createElement('button');bStop.className='small danger';bStop.textContent=tr('cpStop');
  var bLan=document.createElement('button');bLan.className='small gray';bLan.textContent=tr('cpOpenLan');
  var msg=document.createElement('span');msg.className='sub';
  row.appendChild(labDelay);row.appendChild(labAuto);row.appendChild(bSave);row.appendChild(bRefresh);row.appendChild(bStop);row.appendChild(bLan);row.appendChild(msg);
  body.appendChild(row);
  var syncRow=document.createElement('div');syncRow.className='row';syncRow.style.cssText='gap:8px;flex-wrap:wrap;margin:4px 0;align-items:center';
  var syncLab=document.createElement('label');syncLab.className='sub';syncLab.textContent=tr('cpCueSync')+' ';var syncChk=document.createElement('input');syncChk.type='checkbox';syncLab.appendChild(syncChk);syncRow.appendChild(syncLab);
  var syncSel=document.createElement('select');syncSel.style.minWidth='240px';var syncNone=document.createElement('option');syncNone.value='';syncNone.textContent=tr('cpCueSyncNone');syncSel.appendChild(syncNone);syncRow.appendChild(syncSel);
  var syncMsg=document.createElement('span');syncMsg.className='sub';syncRow.appendChild(syncMsg);body.appendChild(syncRow);
  var statusEl=document.createElement('div');statusEl.className='sub';statusEl.style.margin='4px 0';body.appendChild(statusEl);
  var listEl=document.createElement('div');body.appendChild(listEl);
  function setMsg(txt,warn){msg.style.color=warn?'var(--warn)':'';msg.textContent=txt||'';}
  function renderList(presets){
    listEl.innerHTML='';
    var keepSync=syncSel.value;syncSel.innerHTML='';syncSel.appendChild(syncNone);
    (presets||[]).forEach(function(it){if(!it||!it.ok)return;var o=document.createElement('option');o.value=it.file;o.textContent=it.file;syncSel.appendChild(o);});
    if(keepSync){for(var si=0;si<syncSel.options.length;si++){if(syncSel.options[si].value===keepSync){syncSel.selectedIndex=si;break;}}}
    if(!presets||!presets.length){var e=document.createElement('div');e.className='sub';e.textContent=tr('cpNoPresets');listEl.appendChild(e);return;}
    presets.forEach(function(it){
      var r=document.createElement('div');r.className='row';r.style.cssText='gap:8px;align-items:center;margin:4px 0;flex-wrap:wrap';
      var name=document.createElement('span');name.className='sub';name.style.minWidth='260px';name.style.wordBreak='break-all';name.textContent=it.file;r.appendChild(name);
      var badge=document.createElement('span');badge.className='sub';badge.style.opacity='0.75';
      badge.textContent=(it.isLocal?tr('cpLocal'):tr('cpWorld'))+' · '+it.points+' '+tr('cpPoints')+' · '+it.segments+' '+tr('cpSegments')+(it.needsSplit?' · '+tr('cpNeedsSplit'):'');
      r.appendChild(badge);
      if(!it.ok){var bad=document.createElement('span');bad.className='sub';bad.style.color='var(--warn)';bad.textContent='⚠ '+(it.error||'');r.appendChild(bad);return;}
      var imp=document.createElement('button');imp.className='small gray';imp.textContent=tr('cpImport');
      imp.onclick=function(){setMsg('...');plugCall('camera-path','importPreset',{file:it.file}).then(function(j){setMsg(j&&j.ok?tr('cpImported')+': '+it.file:(tr('cpSaveFail')+((j&&j.error)||'')),!(j&&j.ok));}).catch(function(e){setMsg(tr('cpSaveFail')+e.message,true);});};
      r.appendChild(imp);
      var play=document.createElement('button');play.className='small';play.textContent=tr('cpPlay');
      play.onclick=function(){setMsg('...');plugCall('camera-path','playPreset',{file:it.file,delaySec:Number(inDelay.value)||0}).then(function(j){if(j&&j.ok){setMsg(tr('cpPlaying')+': '+it.file+(j.sanitized?(' ['+tr('cpNeedsSplit')+']'):''));refreshStatus();}else{setMsg(tr('cpSaveFail')+((j&&j.error)||''),true);}}).catch(function(e){setMsg(tr('cpSaveFail')+e.message,true);});};
      r.appendChild(play);
      listEl.appendChild(r);
    });
  }
  function refreshStatus(){
    plugCall('camera-path','status',{}).then(function(st){
      if(!st||!st.ok){statusEl.textContent='';return;}
      var lanTxt=tr('cpLanLabel');
      if(st.lan&&st.lan.listening)lanTxt+=String(st.lan.url||'').replace(/[?&]token=[^&]*/,'');
      else if(st.lan&&st.lan.enabled)lanTxt+=tr('cpLanPending');
      else lanTxt+=tr('cpLanOff');
      statusEl.textContent=tr('cpStatus')+(st.playing?tr('cpPlaying'):tr('cpIdle'))+' | '+tr('cpPresetsDir')+(st.presetsDir||'')+(st.camera?' | OSCQuery '+(st.oscQueryPort||''):'')+' | '+lanTxt;
      if(st.settings){if(document.activeElement!==inDelay)inDelay.value=st.settings.delaySec;if(document.activeElement!==inAuto)inAuto.value=st.settings.autoStopSec;}
      if(st.cueSync){if(document.activeElement!==syncChk)syncChk.checked=!!st.cueSync.enabled;if(document.activeElement!==syncSel&&st.cueSync.preset){for(var si2=0;si2<syncSel.options.length;si2++){if(syncSel.options[si2].value===st.cueSync.preset){syncSel.selectedIndex=si2;break;}}}syncMsg.textContent=st.cueSync.enabled?(st.cueSync.ready?tr('cpCueSyncReady'):(st.cueSync.error||tr('cpCueSyncOff'))):tr('cpCueSyncOff');syncMsg.style.color=st.cueSync.error?'var(--warn)':'';}
    }).catch(function(){});
  }
  function refreshList(){setMsg('');plugCall('camera-path','listPresets',{}).then(function(j){if(j&&j.ok){renderList(j.presets||[]);refreshStatus();}else{setMsg(tr('cpLoadFail')+((j&&j.error)||''),true);}}).catch(function(e){setMsg(tr('cpLoadFail')+e.message,true);});}
  bRefresh.onclick=refreshList;
  bLan.onclick=function(){setMsg('...');plugCall('camera-path','lanEnsure',{enable:true}).then(function(j){if(!j||!j.listening){setMsg(tr('cpLanOff')+((j&&j.error)?(' ('+j.error+')'):''),true);refreshStatus();return;}return fetch('/api/plugins/open-url',{method:'POST',body:JSON.stringify({url:j.url})}).then(function(r){return r.json();}).then(function(o){if(o&&o.ok){setMsg(tr('cpLanOpened')+j.url);}else{setMsg(tr('cpSaveFail')+((o&&o.error)||''),true);}refreshStatus();});}).catch(function(e){setMsg(tr('cpSaveFail')+e.message,true);});};
  bStop.onclick=function(){plugCall('camera-path','stop',{}).then(function(j){setMsg(j&&j.ok?tr('cpIdle'):(tr('cpSaveFail')+((j&&j.error)||'')),!(j&&j.ok));refreshStatus();}).catch(function(e){setMsg(tr('cpSaveFail')+e.message,true);});};
  function applyCueSync(){var cfg={cueSyncEnabled:!!syncChk.checked,cueSyncPreset:String(syncSel.value||'')};syncMsg.textContent='...';fetch('/api/plugins/config',{method:'POST',body:JSON.stringify({id:p.id,cfg:cfg})}).then(function(r){return r.json();}).then(function(){return plugCall('camera-path','cueSyncSet',{enabled:!!syncChk.checked,preset:String(syncSel.value||'')});}).then(function(j){syncMsg.textContent=(j&&j.ok)?(cfg.cueSyncEnabled?(j.ready?tr('cpCueSyncReady'):(j.error||tr('cpCueSyncFail'))):tr('cpCueSyncOff')):(tr('cpCueSyncFail')+((j&&j.error)||''));syncMsg.style.color=(j&&j.ok)?'':'var(--warn)';}).catch(function(e){syncMsg.textContent=tr('cpCueSyncFail')+e.message;syncMsg.style.color='var(--warn)';});}
  syncChk.onchange=applyCueSync;syncSel.onchange=applyCueSync;
  bSave.onclick=function(){fetch('/api/plugins/config',{method:'POST',body:JSON.stringify({id:p.id,cfg:{delaySec:Number(inDelay.value)||0,autoStopSec:Number(inAuto.value)||0,cueSyncEnabled:!!syncChk.checked,cueSyncPreset:String(syncSel.value||'')}})}).then(function(r){return r.json();}).then(function(j){setMsg(j&&j.ok!==false?tr('cpSaved'):(tr('cpSaveFail')+((j&&j.error)||'')),!(j&&j.ok!==false));}).catch(function(e){setMsg(tr('cpSaveFail')+e.message,true);});};
  var advBtn=document.createElement('button');advBtn.className='small gray';advBtn.style.margin='6px 0';advBtn.textContent=tr('cpAdv');
  var advBox=document.createElement('div');advBox.style.display='none';body.appendChild(advBtn);body.appendChild(advBox);
  advBtn.onclick=function(){if(advBox.style.display==='none'){advBox.style.display='block';if(!advBox.dataset.done){advBox.dataset.done='1';plgSettingsForm(p,advBox);}}else{advBox.style.display='none';}};
  refreshList();refreshStatus();
}
// 虚拟混音台 A/B 卡片(2026-11-25): 在插件卡片里提供 A 通道条 / B 机械 VU 两种布局。
// 设备/增益/闪避参数都写回插件配置；start/stop 走插件 API；电平由 LiveEngine 的 status 文件提供。
function plgVirtualMixer(p, body){
  body.innerHTML='';
  var wrap=document.createElement('div');body.appendChild(wrap);
  var style=document.createElement('style');style.textContent='.vmHead{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0}.vmTitle{font-weight:700;font-size:15px}.vmHint{font-size:12px;color:var(--muted)}.vmGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:8px 0}.vmField{display:flex;flex-direction:column;gap:3px;min-width:0}.vmField label{font-size:12px;color:var(--muted)}.vmField select,.vmField input{width:100%;box-sizing:border-box}.vmStage{border:1px solid rgba(96,128,180,.25);border-radius:10px;background:rgba(12,15,20,.45);padding:10px;min-height:220px}.vmA{display:flex;gap:10px;align-items:flex-end;justify-content:center;flex-wrap:wrap}.vmStrip{width:76px;text-align:center}.vmStrip .nm{font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vmMeter{height:120px;width:20px;margin:6px auto;background:#0a0d12;border:1px solid #2a3442;border-radius:4px;position:relative;overflow:hidden}.vmMeterFill{position:absolute;left:0;right:0;bottom:0;height:0;background:linear-gradient(to top,#3ddc84 0%,#3ddc84 55%,#f0b429 78%,#e5484d 100%);transition:height .06s linear}.vmDb{font:11px Consolas,monospace;color:var(--mono)}.vmMasterStrip{width:90px}.vmB{display:flex;gap:14px;align-items:flex-end;justify-content:center;flex-wrap:wrap}.vmVuFace{width:92px;height:96px;border:5px solid #7b8390;border-radius:8px;background:radial-gradient(ellipse at 50% 115%,#fff7dd 0%,#f3e6c4 58%,#d9c69c 100%);position:relative;overflow:hidden;box-shadow:inset 0 0 12px rgba(80,50,10,.25)}.vmVuFace.big{width:150px;height:134px;border-width:7px}.vmNeedle{position:absolute;left:50%;bottom:7px;width:2px;height:78px;background:#b3261e;transform-origin:bottom center;transform:rotate(-42deg);transition:transform .08s linear;box-shadow:0 0 2px rgba(180,40,30,.4)}.vmVuFace.big .vmNeedle{height:108px;bottom:9px}.vmVuPivot{position:absolute;left:50%;bottom:4px;width:10px;height:10px;margin-left:-5px;border-radius:50%;background:#5d5140;border:1px solid #332b20}.vmVuFace .vlabel{position:absolute;left:5px;top:4px;font-size:10px;color:#5b4a32;font-weight:700}.vmVuFace .vdb{position:absolute;right:5px;bottom:3px;font:10px Consolas,monospace;color:#5b4a32}.vmVuFace .vpeak{position:absolute;right:5px;top:5px;width:6px;height:6px;border-radius:50%;background:#7b8390}.vmVuFace .vpeak.on{background:#e5484d;box-shadow:0 0 5px #e5484d}.vmBadge{font-size:11px;border:1px solid var(--border);border-radius:12px;padding:2px 8px;color:var(--muted)}.vmBadge.on{color:#3ddc84;border-color:#2c6a4f;background:rgba(61,220,132,.1)}.vmBadge.warn{color:#f0b429;border-color:#7a5c16}.vmDuck{font-size:11px;padding:2px 8px;border-radius:12px;border:1px solid var(--border);color:var(--muted)}.vmDuck.on{color:#e5484d;border-color:#7a2a2a;background:rgba(229,72,77,.12)}.vmDuck.off{color:#3ddc84;border-color:#2c6a4f}.vmAdv{margin-top:8px;border-top:1px solid var(--border2);padding-top:8px}.vmAdvBox{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.vmMsg{font-size:12px;color:var(--muted);min-height:16px}@media(max-width:920px){.vmAdvBox{grid-template-columns:repeat(2,minmax(0,1fr))}.vmCueRow{grid-template-columns:42px minmax(0,1fr) 28px}}.vmCue{margin-top:10px;border-top:1px solid var(--border2);padding-top:8px}.vmCueRow{display:grid;grid-template-columns:42px minmax(0,1fr) 28px;gap:6px;align-items:center;margin:4px 0}.vmCueRow input{width:100%;box-sizing:border-box}.vmCueRow button{padding:2px 6px}.vmCueBar{height:8px;border-radius:5px;background:var(--deep);border:1px solid var(--border2);overflow:hidden;margin:6px 0 3px}.vmCueBar i{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--accent),#3ddc84)}';wrap.appendChild(style);
  var state={cfg:null,devices:null,running:false,layout:'A',timer:0,lvEls:[],dbEls:[],needleEls:[]};
  var mixerCall=(p&&p._mixerAdapter&&p._mixerAdapter.call)?p._mixerAdapter.call:function(method,args){return mixerCall(method,args);};
  var mixerSave=(p&&p._mixerAdapter&&p._mixerAdapter.save)?p._mixerAdapter.save:function(cfg){return fetch('/api/plugins/config',{method:'POST',body:JSON.stringify({id:p.id,cfg:cfg})}).then(function(r){return r.json();});};
  var head=document.createElement('div');head.className='vmHead';wrap.appendChild(head);
  var title=document.createElement('span');title.className='vmTitle';title.textContent=tr('vmTitle');head.appendChild(title);
  var bA=document.createElement('button');bA.className='small';bA.textContent=tr('vmLayoutA');head.appendChild(bA);
  var bB=document.createElement('button');bB.className='small gray';bB.textContent=tr('vmLayoutB');head.appendChild(bB);
  var bStart=document.createElement('button');bStart.className='small';bStart.textContent=tr('vmStart');head.appendChild(bStart);
  var bStop=document.createElement('button');bStop.className='small gray';bStop.textContent=tr('vmStop');head.appendChild(bStop);
  var badge=document.createElement('span');badge.className='vmBadge';badge.textContent=tr('vmStopped');head.appendChild(badge);
  var duck=document.createElement('span');duck.className='vmDuck off';duck.textContent=tr('vmDuckOff');head.appendChild(duck);
  var msg=document.createElement('div');msg.className='vmMsg';wrap.appendChild(msg);
  var hint=document.createElement('div');hint.className='vmHint';hint.textContent=tr('vmHint');wrap.appendChild(hint);
  var devTitle=document.createElement('div');devTitle.className='vmHint';devTitle.textContent=tr('vmDevices');wrap.appendChild(devTitle);
  var devGrid=document.createElement('div');devGrid.className='vmGrid';wrap.appendChild(devGrid);
  function field(label,id){var d=document.createElement('div');d.className='vmField';var l=document.createElement('label');l.textContent=label;d.appendChild(l);var s=document.createElement('select');s.id=id;d.appendChild(s);devGrid.appendChild(d);return s;}
  var selOut=field(tr('vmOutput'),'vmOut'),selSys=field(tr('vmSystem'),'vmSys'),selMic=field(tr('vmMic'),'vmMic'),selCus=field(tr('vmCustom'),'vmCus');
  function slider(label,min,max,step,id){var d=document.createElement('div');d.className='vmField';var l=document.createElement('label');l.textContent=label;d.appendChild(l);var r=document.createElement('div');r.style.cssText='display:flex;gap:6px;align-items:center';var i=document.createElement('input');i.type='range';i.min=String(min);i.max=String(max);i.step=String(step);i.id=id;i.style.flex='1';var v=document.createElement('span');v.className='vmDb';v.id=id+'V';r.appendChild(i);r.appendChild(v);d.appendChild(r);devGrid.appendChild(d);i._v=v;return i;}
  var rMic=slider(tr('vmGainMic')+' ('+tr('vmDb')+')',-24,24,1,'vmMicGain');
  var rMus=slider(tr('vmGainMusic'),0,2,0.01,'vmMusicGain');
  var rSys=slider(tr('vmGainSystem'),0,2,0.01,'vmSysGain');
  rMic.oninput=function(){rMic._v.textContent=Number(rMic.value).toFixed(0)+' '+tr('vmDb');};
  rMus.oninput=function(){rMus._v.textContent=Number(rMus.value).toFixed(2);};
  rSys.oninput=function(){rSys._v.textContent=Number(rSys.value).toFixed(2);};
  var adv=document.createElement('details');adv.className='vmAdv';wrap.appendChild(adv);
  var sum=document.createElement('summary');sum.className='vmHint';sum.textContent=tr('vmMore');adv.appendChild(sum);
  var advGrid=document.createElement('div');advGrid.className='vmAdvBox';adv.appendChild(advGrid);
  function numField(label,min,max,step,id){var d=document.createElement('div');d.className='vmField';var l=document.createElement('label');l.textContent=label;d.appendChild(l);var i=document.createElement('input');i.type='number';i.min=String(min);i.max=String(max);i.step=String(step);i.id=id;d.appendChild(i);advGrid.appendChild(d);return i;}
  var nDepth=numField(tr('vmDepth')+' ('+tr('vmDb')+')',-60,0,1,'vmDepth');
  var nThr=numField(tr('vmThreshold')+' ('+tr('vmDb')+')',-80,-5,1,'vmThreshold');
  var nAttack=numField(tr('vmAttack')+' ('+tr('vmMs')+')',1,500,1,'vmAttack');
  var nRelease=numField(tr('vmRelease')+' ('+tr('vmMs')+')',10,5000,10,'vmRelease');
  var nHold=numField(tr('vmHold')+' ('+tr('vmMs')+')',0,3000,10,'vmHold');
  var nLook=numField(tr('vmLookahead')+' ('+tr('vmMs')+')',0,50,1,'vmLookahead');
  var nHpf=numField(tr('vmHpf')+' ('+tr('vmMs')+')',20,400,5,'vmHpf');
  var bSave=document.createElement('button');bSave.className='small';bSave.textContent=tr('vmSave');head.appendChild(bSave);
  var stage=document.createElement('div');stage.className='vmStage';wrap.appendChild(stage);
  var cue=document.createElement('div');cue.className='vmCue';wrap.appendChild(cue);
  var cueHead=document.createElement('div');cueHead.className='vmHead';cue.appendChild(cueHead);
  var cueTitle=document.createElement('span');cueTitle.className='vmTitle';cueTitle.textContent=tr('vmCue');cueHead.appendChild(cueTitle);
  var cueLeadLab=document.createElement('label');cueLeadLab.className='vmHint';cueLeadLab.textContent=tr('vmCueLead');cueHead.appendChild(cueLeadLab);
  var cueLead=document.createElement('input');cueLead.type='number';cueLead.min='0';cueLead.max='5000';cueLead.step='50';cueLead.value='500';cueLead.style.width='70px';cueHead.appendChild(cueLead);
  var cueDuckWrap=document.createElement('label');cueDuckWrap.className='vmHint';cueDuckWrap.title=tr('vmCueDuckHint');var cueDuck=document.createElement('input');cueDuck.type='checkbox';cueDuckWrap.appendChild(cueDuck);cueDuckWrap.appendChild(document.createTextNode(' '+tr('vmCueDuck')));cueHead.appendChild(cueDuckWrap);
  var cueStart=document.createElement('button');cueStart.className='small';cueStart.textContent=tr('vmCueStart');cueHead.appendChild(cueStart);
  var cueStop=document.createElement('button');cueStop.className='small gray';cueStop.textContent=tr('vmCueStop');cueHead.appendChild(cueStop);
  var cueClear=document.createElement('button');cueClear.className='small gray';cueClear.textContent=tr('vmCueClear');cueHead.appendChild(cueClear);
  var cueBadge=document.createElement('span');cueBadge.className='vmBadge';cueBadge.textContent=tr('vmCueIdle');cueHead.appendChild(cueBadge);
  var cueMsg=document.createElement('div');cueMsg.className='vmMsg';cue.appendChild(cueMsg);
  function cueRow(label){var r=document.createElement('div');r.className='vmCueRow';var l=document.createElement('span');l.className='vmHint';l.textContent=label;r.appendChild(l);var i=document.createElement('input');i.type='text';i.placeholder=tr('vmCuePath');r.appendChild(i);var x=document.createElement('button');x.className='small gray';x.textContent='×';x.title=tr('vmCueClear');x.onclick=function(){i.value='';};r.appendChild(x);cue.appendChild(r);return i;}
  var cueA=cueRow(tr('vmCueA')),cueB=cueRow(tr('vmCueB'));
  var camRow=document.createElement('div');camRow.className='vmCueRow';var camLab=document.createElement('span');camLab.className='vmHint';camLab.textContent=tr('vmCueCamera');camRow.appendChild(camLab);var camSel=document.createElement('select');var camNone=document.createElement('option');camNone.value='';camNone.textContent=tr('vmCueCameraNone');camSel.appendChild(camNone);camRow.appendChild(camSel);var camBlank=document.createElement('span');camRow.appendChild(camBlank);cue.appendChild(camRow);
  var cueBar=document.createElement('div');cueBar.className='vmCueBar';var cueFill=document.createElement('i');cueBar.appendChild(cueFill);cue.appendChild(cueBar);
  var cueHint=document.createElement('div');cueHint.className='vmHint';cueHint.textContent=tr('vmCueHint');cue.appendChild(cueHint);
  var cueProgress=document.createElement('div');cueProgress.className='vmDb';cueProgress.textContent='0%';cue.appendChild(cueProgress);
  var cueLevelBar=document.createElement('div');cueLevelBar.className='vmCueBar';cueLevelBar.style.height='6px';var cueLevelFill=document.createElement('i');cueLevelBar.appendChild(cueLevelFill);cue.appendChild(cueLevelBar);
  var cueLevelText=document.createElement('div');cueLevelText.className='vmDb';cueLevelText.textContent=tr('vmPeak')+' -inf '+tr('vmDb');cue.appendChild(cueLevelText);

  function E(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;}
  function db(v){if(!(v>0))return '-inf';var d=20*Math.log(v)/Math.LN10;return (d>0?'+':'')+d.toFixed(1);}
  function addOpts(sel,arr,emptyLabel,extraLabel,extraValue){sel.innerHTML='';var o=E('option','',emptyLabel);o.value='';sel.appendChild(o);(arr||[]).forEach(function(d){var q=E('option','',d.name||'');q.value=d.name||'';sel.appendChild(q);});if(extraLabel){var x=E('option','',extraLabel);x.value=extraValue;sel.appendChild(x);}}
  function addDefaults(){
    var dev=state.devices||{},cfg=state.cfg||{};
    addOpts(selOut,dev.render||[],tr('vmDefault'));
    addOpts(selSys,dev.render||[],tr('vmDefault'),tr('vmOff'),'__none__');
    addOpts(selMic,dev.capture||[],tr('vmDefault'));
    addOpts(selCus,dev.capture||[],tr('vmOff'));
    function pick(sel,val){for(var i=0;i<sel.options.length;i++){if(sel.options[i].value===val){sel.selectedIndex=i;return;}}}
    pick(selOut,cfg.output||'');pick(selSys,cfg.capture||'');pick(selMic,cfg.mic||'');pick(selCus,cfg.custom||'');
    if(!selOut.value){for(var i=0;i<selOut.options.length;i++){if(/cable input/i.test(selOut.options[i].value)){selOut.selectedIndex=i;break;}}}
    if(!selSys.value){for(var j=0;j<selSys.options.length;j++){var nm=selSys.options[j].value;if(nm&&nm!==selOut.value&&!/cable/i.test(nm)){selSys.selectedIndex=j;break;}}}
  }
  function fillCfg(cfg){
    state.cfg=cfg||{};
    rMic.value=Number(cfg.micGainDb);rMus.value=Number(cfg.musicGain);rSys.value=Number(cfg.systemGain);
    rMic._v.textContent=Number(rMic.value).toFixed(0)+' '+tr('vmDb');rMus._v.textContent=Number(rMus.value).toFixed(2);rSys._v.textContent=Number(rSys.value).toFixed(2);
    nDepth.value=cfg.duckDepthDb;nThr.value=cfg.duckThresholdDb;nAttack.value=cfg.duckAttackMs;nRelease.value=cfg.duckReleaseMs;nHold.value=cfg.duckHoldMs;nLook.value=cfg.duckLookaheadMs;nHpf.value=cfg.sidechainHpfHz;
  }
  function collect(){
    return {masterOutputDevice:selOut.value,systemCaptureDevice:selSys.value,micCaptureDevice:selMic.value,customCaptureDevice:selCus.value,micGainDb:Number(rMic.value),musicGain:Number(rMus.value),systemGain:Number(rSys.value),duckEnabled:true,duckDepthDb:Number(nDepth.value),duckThresholdDb:Number(nThr.value),duckAttackMs:Number(nAttack.value),duckReleaseMs:Number(nRelease.value),duckHoldMs:Number(nHold.value),duckLookaheadMs:Number(nLook.value),sidechainHpfHz:Number(nHpf.value)};
  }
  function setMsg(t,warn){msg.style.color=warn?'var(--warn)':'';msg.textContent=t||'';}
  function save(){var cfg=collect();return mixerSave(cfg);}
  function start(){if(!selOut.value||!selMic.value){setMsg(tr('vmNoDevice'),true);return;}bStart.disabled=true;save().then(function(j){if(j&&j.ok===false)throw new Error((j&&j.error)||'');return mixerCall('start',{});}).then(function(j){if(!j||!j.ok)throw new Error((j&&j.error)||'');state.running=true;setMsg(tr('vmRunning'));pollMeter();}).catch(function(e){setMsg(tr('vmStartFail')+(e&&e.message||e),true);}).then(function(){bStart.disabled=false;});}
  function stop(){mixerCall('stop',{}).then(function(){state.running=false;badge.textContent=tr('vmStopped');badge.className='vmBadge';}).catch(function(e){setMsg(tr('vmSaveFail')+(e&&e.message||e),true);});}
  function renderStage(){
    stage.innerHTML='';state.lvEls=[];state.dbEls=[];state.needleEls=[];var levels=[[tr('vmChSystem'),'system'],[tr('vmChMic'),'mic'],[tr('vmChCustom'),'custom'],[tr('vmMaster'),'master']];
    if(state.layout==='A'){var a=E('div','vmA');levels.forEach(function(it){var s=E('div','vmStrip'+(it[1]==='master'?' vmMasterStrip':''));s.appendChild(E('div','nm',it[0]));var m=E('div','vmMeter');var f=E('div','vmMeterFill');m.appendChild(f);state.lvEls.push({el:f,key:it[1]});s.appendChild(m);var d=E('div','vmDb','-inf dB');s.appendChild(d);state.dbEls.push({el:d,key:it[1]});a.appendChild(s);});stage.appendChild(a);}
    else {var b=E('div','vmB');levels.forEach(function(it){var face=E('div','vmVuFace'+(it[1]==='master'?' big':''));face.appendChild(E('div','vlabel',it[0]));face.appendChild(E('div','vpeak'));var piv=E('div','vmVuPivot');face.appendChild(piv);var nd=E('div','vmNeedle');face.appendChild(nd);state.needleEls.push({el:nd,key:it[1]});face.appendChild(E('div','vdb','-inf'));b.appendChild(face);});stage.appendChild(b);}
  }
  function pollMeter(){
    if(state.timer)clearTimeout(state.timer);
    if(!document.body.contains(wrap))return;
    mixerCall('meter',{}).then(function(j){
      var d=j&&j.data,levels=(d&&d.levels)||{};state.running=!!(j&&j.running);
      badge.textContent=state.running?tr('vmRunning'):tr('vmStopped');badge.className='vmBadge'+(state.running?' on':'');
      var g=d&&typeof d.duckGain==='number'?d.duckGain:1;duck.textContent=(g<0.999)?tr('vmDuckOn'):tr('vmDuckOff');duck.className='vmDuck '+(g<0.999?'on':'off');
      state.lvEls.forEach(function(it){var v=Number(levels[it.key])||0;var d0=v>0?20*Math.log(v)/Math.LN10:-60;var p=Math.max(0,Math.min(1,(d0+60)/60));it.el.style.height=(p*100)+'%';});
      state.dbEls.forEach(function(it){var v=Number(levels[it.key])||0;it.el.textContent=(v>0?db(v):'-inf')+' '+tr('vmDb');});
      state.needleEls.forEach(function(it){var v=Number(levels[it.key])||0;var d0=v>0?20*Math.log(v)/Math.LN10:-60;var ang=Math.max(-45,Math.min(45,(d0+40)*1.1-45));it.el.style.transform='rotate('+ang+'deg)';var face=it.el.parentNode;var peak=face.querySelector('.vpeak');if(peak)peak.className='vpeak'+(v>0.85?' on':'');var txt=face.querySelector('.vdb');if(txt)txt.textContent=(v>0?d0.toFixed(1):'-inf');});
      state.timer=setTimeout(pollMeter,33);
    }).catch(function(){state.timer=setTimeout(pollMeter,1000);});
  }

  var cueTimer=0;
  function setCueMsg(txt,warn){cueMsg.style.color=warn?'var(--warn)':'';cueMsg.textContent=txt||'';}
  function cleanCuePath(v){var s=String(v||'').trim();if((s.length>=2)&&((s[0]==='"'&&s[s.length-1]==='"')||(s[0]==="'"&&s[s.length-1]==="'")))s=s.slice(1,-1).trim();if(/^file:\/\//i.test(s)){try{s=decodeURIComponent(s.replace(/^file:\/\/\/?/i,''))}catch(e){}}return s;}
  function collectCue(){var out=[];[{el:cueA,gain:0},{el:cueB,gain:0}].forEach(function(it){var p=cleanCuePath(it.el.value);if(p){it.el.value=p;out.push({path:p,gainDb:it.gain});}});return out;}
  cueA.onblur=function(){cueA.value=cleanCuePath(cueA.value);};cueB.onblur=function(){cueB.value=cleanCuePath(cueB.value);};
  function pollCue(){
    if(cueTimer)clearTimeout(cueTimer);
    if(!document.body.contains(wrap))return;
    mixerCall('cueStatus',{}).then(function(j){
      var d=j&&j.data,running=!!(j&&j.running),p=d&&typeof d.progress==='number'?d.progress:0;
      cueFill.style.width=Math.max(0,Math.min(100,Math.round(p*100)))+'%';
      cueProgress.textContent=Math.round(p*100)+'%'+(d&&d.durationMs?(' · '+(d.durationMs/1000).toFixed(1)+'s'):'');
      var lv=d&&typeof d.level==='number'?d.level:0;var ldb=lv>0?20*Math.log(lv)/Math.LN10:-60;cueLevelFill.style.width=Math.max(0,Math.min(100,(ldb+60)/60*100))+'%';cueLevelText.textContent=tr('vmPeak')+' '+(lv>0?ldb.toFixed(1):'-inf')+' '+tr('vmDb');
      if(running){cueBadge.textContent=tr('vmCuePlaying');cueBadge.className='vmBadge on';}
      else if(d&&d.frames>0){cueBadge.textContent=tr('vmCueDone');cueBadge.className='vmBadge';}
      else {cueBadge.textContent=tr('vmCueIdle');cueBadge.className='vmBadge';}
      cueTimer=setTimeout(pollCue,running?250:1000);
    }).catch(function(){cueTimer=setTimeout(pollCue,1000);});
  }
  cueStart.onclick=function(){
    var files=collectCue();
    if(!files.length){setCueMsg(tr('vmCueEmpty'),true);return;}
    var cam=camSel.value||'';
    var lead=Math.max(0,Number(cueLead.value)||500);
    cueStart.disabled=true;setCueMsg(cam?tr('vmCueCameraImporting'):'...');
    var prep=cam?plugCall('camera-path','importPreset',{file:cam}):Promise.resolve({ok:true});
    prep.then(function(cj){if(cam&&(!cj||!cj.ok))throw new Error(tr('vmCueCameraFail')+((cj&&cj.error)||''));return mixerCall('cue',{files:files,leadMs:lead,duck:!!cueDuck.checked});}).then(function(j){if(!j||!j.ok)throw new Error((j&&j.error)||'');setCueMsg('');pollCue();if(cam){setTimeout(function(){plugCall('camera-path','playNow',{}).catch(function(e){setCueMsg(tr('vmCueCameraFail')+((e&&e.message)||e),true);});},lead);}}).catch(function(e){setCueMsg((cam?tr('vmCueCameraFail'):tr('vmSaveFail'))+(e&&e.message||e),true);}).then(function(){cueStart.disabled=false;});
  };
  cueStop.onclick=function(){mixerCall('cueStop',{}).then(function(){setCueMsg('');pollCue();}).catch(function(e){setCueMsg(String(e&&e.message||e),true);});};
  cueClear.onclick=function(){mixerCall('cueClear',{}).then(function(){cueA.value='';cueB.value='';cueDuck.checked=false;cueFill.style.width='0%';cueProgress.textContent='0%';cueLevelFill.style.width='0%';cueLevelText.textContent=tr('vmPeak')+' -inf '+tr('vmDb');cueBadge.textContent=tr('vmCueIdle');cueBadge.className='vmBadge';pollCue();}).catch(function(e){setCueMsg(String(e&&e.message||e),true);});};
  bA.onclick=function(){state.layout='A';bA.className='small';bB.className='small gray';renderStage();};
  bB.onclick=function(){state.layout='B';bA.className='small gray';bB.className='small';renderStage();};
  bStart.onclick=start;bStop.onclick=stop;
  bSave.onclick=function(){save().then(function(j){setMsg(j&&j.ok!==false?tr('vmSaved'):(tr('vmSaveFail')+((j&&j.error)||'')),!(j&&j.ok!==false));if(state.running)start();}).catch(function(e){setMsg(tr('vmSaveFail')+(e&&e.message||e),true);});};
  renderStage();
  pollMeter();
  pollCue();
  plugCall('camera-path','listPresets',{}).then(function(j){var ps=(j&&j.presets)||[];ps.forEach(function(it){if(!it||!it.ok)return;var o=document.createElement('option');o.value=it.file;o.textContent=it.file;camSel.appendChild(o);});}).catch(function(){});
  Promise.all([mixerCall('liveConfig',{}),mixerCall('devices',{})]).then(function(res){var cfg=(res[0]&&res[0].config)||{};state.devices=res[1]||{};fillCfg(cfg);addDefaults();}).catch(function(e){setMsg(tr('vmStartFail')+(e&&e.message||e),true);});
}

function plgCard(p){var en=!!(p.enabled||p.run),ap=!!p.approved;var d=document.createElement('div');d.className='plgcard';
 d.innerHTML='<div class="plgcard-head"><b class="plgcard-name">'+esc(plgName(p))+'</b><span class="tag">v'+(p.version||'')+'</span><span class="plgstat">'+(ap?'<span class="pill ok">'+tr('stApproved')+'</span>':'<span class="pill warn">'+tr('stUnapproved')+'</span>')+(en?'<span class="pill ok">'+tr('stEnabled')+'</span>':'<span class="pill gray">'+tr('stDisabled')+'</span>')+'</span><span class="plgcard-ctrl"><span class="sw'+(en?' on':'')+'" data-en="'+esc(p.id)+'"></span><button class="small gray" data-set="'+esc(p.id)+'">'+tr('btnSettings')+'</button></span></div><div class="plgcard-desc">'+esc(p.description||tr('plgNoDesc'))+'</div><div class="plgcard-meta">'+esc(p.id||'')+' · '+tr('plgPerms')+': '+esc(plgPermsDesc(p))+(p.error?(' · <span style="color:var(--err)">⚠ '+esc(p.error)+'</span>'):'')+((p.conflicts&&p.conflicts.length)?(' · <span style="color:var(--warn)">⚠ '+tr('plgConflict')+': '+esc(p.conflicts.map(function(c){return c.with;}).join(', '))+'</span>'):'')+'</div><div class="plgcard-body" style="display:none"></div>';
 d.querySelector('[data-en]').onclick=function(){var sw=this;var doEnable=function(){sw.classList.add('on');fetch('/api/plugins/approve',{method:'POST',body:JSON.stringify({id:p.id})}).then(function(r){return r.json();}).then(function(j){if(j&&j.ok===false){note(tr('opFail')+': '+(j.error||''),'warn');return;}plgToggle('/api/plugins/enable',p.id);});};if(!ap){plgWarn(p,doEnable);}else{var wantOn=!sw.classList.contains('on');sw.classList.toggle('on',wantOn);var url=wantOn?'/api/plugins/enable':'/api/plugins/disable';plgToggle(url,p.id);}};
 d.querySelector('[data-set]').onclick=function(){var body=d.querySelector('.plgcard-body');if(body.style.display==='none'){body.style.display='block';loadPlgSettings(p,body);}else{body.style.display='none';}};
  // 删除与打开插件页面(M-20260911-35): 旧版有, 移植时丢了入口(后端 /api/plugins/remove 与 /plugin/<id> 一直都在)
  var pbody = d.querySelector('.plgcard-body');
  if (pbody) {
    if (p.hasPage || p.page) {
      var ob = document.createElement('button'); ob.className = 'small gray'; ob.textContent = tr('btnOpenPage');
      ob.onclick = function () { window.open('/plugin/' + encodeURIComponent(p.id), '_blank'); };
      pbody.appendChild(ob);
    }
    var db = document.createElement('button'); db.className = 'small gray'; db.style.marginLeft = '6px'; db.textContent = tr('btnRemove');
    db.onclick = function () {
      if (!confirm(tr('removeConfirm'))) return;
      fetch('/api/plugins/remove', { method: 'POST', body: JSON.stringify({ id: p.id }) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j && j.ok === false) note(tr('opFail') + ': ' + (j.error || ''), 'warn'); else note(tr('savedOk') + (j && j.moved ? ' → ' + j.moved : ''), 'ok'); loadPlugins(); })
        .catch(function (e) { apiFail('#plgRefresh', e); });
    };
    // 删除按钮放在**卡片头上**(M-20260911-47): 之前放在可折叠的设置区里, 不展开根本看不到
    var dbHost = d.querySelector('.plgcard-ctrl') || pbody || d;
    dbHost.appendChild(db);
  }
  // 优先级输入(M-20260919-03): 改前它被塞进 .plgcard-body(可折叠的设置区), 而 loadPlgSettings 一进设置区
  // 就用 innerHTML 重写整块 —— 输入框先被建出来、随即被抹掉, 用户看到的就是"没有优先级设定框"。
  // 与删除按钮同一个教训(M-20260911-47): 卡片级控件必须挂 .plgcard-ctrl(卡片头常显区), 不能放进会被重渲染的折叠区。
  var prioHost = d.querySelector('.plgcard-ctrl') || pbody || d;
  var pwrap = document.createElement('span');
  pwrap.className = 'row';
  pwrap.style.cssText = 'gap:4px;align-items:center;margin-right:6px';
  var plb = document.createElement('span'); plb.className = 'sub'; plb.textContent = tr('thPrio');
  var pin = document.createElement('input');
  pin.type = 'number'; pin.min = '-999'; pin.max = '999'; pin.step = '1'; pin.style.width = '64px';
  pin.value = (p.priority == null ? '' : p.priority);
  pin.placeholder = tr('plgPrioPh');
  pin.title = tr('plgPrioHint');
  pin.onchange = function () {
    var raw = String(pin.value == null ? '' : pin.value).trim();
    // 留空 = 交回插件自带默认(与旧版同口径: 空 -> priority:null); 非数字按 0, 并夹到后端同样的范围
    var cfg = (raw === '') ? { priority: null } : { priority: Math.min(999, Math.max(-999, Math.round(Number(raw) || 0))) };
    fetch('/api/plugins/config', { method: 'POST', body: JSON.stringify({ id: p.id, cfg: cfg }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok === false) { note(tr('opFail') + ': ' + (j.error || ''), 'warn'); return; }
        note(tr('plgPrioSaved'), 'ok');
        loadPlugins();
      })
      .catch(function (e) { apiFail('#plugCards', e); });
  };
  pwrap.appendChild(plb); pwrap.appendChild(pin); prioHost.appendChild(pwrap);
  // 第三方面板按钮**已摘除**(2026-09-25, ISSUES M-20260920-01): 容器在, 但 `GET /api/plugins/panel` 只回 JSON
  // (缺 HTML 渲染壳与 api 桥), 点开只会在 iframe 里看到一段 JSON —— 与其让用户以为坏了, 不如摘掉按钮 + 给一行说明。
  // 插件设置一律走 manifest.settings(见 PLUGIN-DEV.md); 想恢复面板能力要另立功能卡。
  if (pbody && (p.hasPanel || p.panel) && p.enabled && !(Array.isArray(p.settingsUi) && p.settingsUi.length)) {
    var pnote = document.createElement('span'); pnote.className = 'sub'; pnote.textContent = tr('plgPanelGone');
    pbody.appendChild(pnote);
  }
 return d;}
function renderPlgCards(){var el=$('plugCards');if(!el)return;el.innerHTML='';if(!plgArr.length){el.innerHTML='<div class="sub">'+tr('plgNoPlugins')+'</div>';return;}plgArr.forEach(function(p){el.appendChild(plgCard(p));});}
async function loadPlugins(){try{var r=await fetch('/api/plugins');var list=await r.json();plgArr=Array.isArray(list)?list:(list.plugins||list.entries||[]);
  // 声明了 manifest.settings 的插件 → 挂上通用设置渲染器(loadPlgSettings 按 __plgset_<id> 找它)
  plgArr.forEach(function(p){if(!p)return;if(p.id==='camera-path'){window.__plgset_camera_path=plgCameraPath;return;}if(p.id==='virtual-mixer'){window.__plgset_virtual_mixer=plgVirtualMixer;return;}if(Array.isArray(p.settingsUi)&&p.settingsUi.length){window['__plgset_'+String(p.id||'').replace(/-/g,'_')]=plgSettingsForm;}});
  renderPlgCards();if(typeof syncQuickPlg==='function')syncQuickPlg();}catch(e){apiFail('loadPlugins',e);}}
function loadPlgSettings(p,body){if(!(p.enabled||p.run)){body.innerHTML='<div class="sub" style="margin:8px 0;color:var(--warn)">'+tr('plgNotEnabled')+'</div>';return;}if(!p.approved){body.innerHTML='<div class="sub" style="margin:8px 0;color:var(--warn)">'+tr('plgNotApproved')+'</div>';return;}body.innerHTML='<div class="sub" style="margin:8px 0">'+tr('plgLoading')+'</div>';var fn=window['__plgset_'+String(p.id||'').replace(/-/g,'_')];if(typeof fn==='function'){fn(p,body);}else{body.innerHTML='<div class="sub" style="margin:8px 0">'+tr('plgPerms')+': '+esc(plgPermsDesc(p))+'</div><div class="sub">'+tr('plgSettingsPending')+'</div>';}}
// ===== 数据源/状态 =====
function NM(id){return ({hardware:'srcHW',media:'srcMedia',pages:'srcPages',livetranslate:'srcLive',ocrregion:'srcOcr'})[id]||id;}
function DSC(id){return ({hardware:'srcHWd',media:'srcMediad',pages:'srcPagesd',livetranslate:'srcLived',ocrregion:'srcOcrd'})[id]||'';}
function srcTok(td,x){var sw=document.createElement('div');sw.className='sw'+(x.enabled?' on':'');sw.dataset.src=x.id;sw.onclick=async function(){sw.classList.toggle('on');try{await fetch('/api/sources',{method:'POST',body:JSON.stringify({id:x.id,enabled:sw.classList.contains('on')})});}catch(e){apiFail('srcTok',e);}pollStatus();};td.appendChild(sw);}
function renderSrcTable(force){var tb=$('srcRows');if(!tb)return;
  // 数据源表由 pollStatus 每 5 秒重渲染一次; 无条件整表重建会把正在输入的优先级输入框换掉(字符丢失/焦点丢失/onchange 不触发)(M-20260911-20)
  var sig=JSON.stringify(window._srcs||[]);
  if(!force&&tb._sig===sig)return;                                  // 数据没变: 什么都不做
  var ae=document.activeElement;
  if(!force&&ae&&tb.contains&&tb.contains(ae))return;               // 正在表格里编辑: 等这一次过去, 下次轮询再更新
  tb._sig=sig;tb.innerHTML='';(window._srcs||[]).forEach(function(x){var rowEl=document.createElement('tr');var td1=document.createElement('td');srcTok(td1,x);var td2=document.createElement('td');td2.textContent=tr(NM(x.id));var td3=document.createElement('td');var sm=(x.id==='media'&&x.helperRunning!==undefined)?(' · '+(x.helperRunning?tr('smtcRun'):tr('smtcDown'))):'';td3.textContent=tr(DSC(x.id))+sm+(x.lastError?(' · '+String(x.lastError).slice(0,60)):'');var td4=document.createElement('td');var pi=document.createElement('input');pi.type='number';pi.value=x.priority;pi.style.width='62px';pi.onchange=async function(){try{await fetch('/api/sources',{method:'POST',body:JSON.stringify({id:x.id,priority:Number(pi.value)||0})});}catch(e){apiFail('sec-sources',e);}pollStatus();};td4.appendChild(pi);rowEl.appendChild(td1);rowEl.appendChild(td2);rowEl.appendChild(td3);rowEl.appendChild(td4);tb.appendChild(rowEl);});}
function setDot(id,cls){var e=$(id);if(e)e.className='dot '+(cls||'');}
async function pollStatus(){var s=null;try{
  s=await (await fetch('/api/status')).json();var v=s.vrc||{};
  window._vrcRunning=!!(v.running&&v.oscEnabled);window._srcs=s.sources||[];renderSrcTable();try{applyAnim();}catch(e){} // 运行状态变了要重判"游戏时自动停用动效"(M-20260911-18)
  document.querySelectorAll('.sw[data-src]').forEach(function(sw){var src=window._srcs.find(function(x){return x.id===sw.dataset.src;});if(src)sw.classList.toggle('on',!!src.enabled);});
  var ccur=$('curChat');if(ccur&&s.current&&s.current.text!=null)ccur.textContent=s.current.text;
  var hp=$('hpDot'),ht=$('hpText');var ok=v.running&&v.oscEnabled;if(hp&&ht){hp.className='dot '+(ok?'on':'warn');ht.textContent=ok?tr('hpNormal'):tr('hpCheck');}
  if(v.running&&v.oscEnabled){setDot('vrcDot','on');$('vrcText').textContent=tr('running');}else if(v.running){setDot('vrcDot','warn');$('vrcText').textContent=tr('vrcOscOff');}else{setDot('vrcDot','');$('vrcText').textContent=tr('notRunning');}
  setDot('oscDot',v.oscEnabled?'on':'');$('oscText').textContent=v.oscEnabled?tr('oscOn'):tr('oscOff');
  var pc=await (await fetch('/api/ports/check')).json();var u=pc.udp9000||{};
  if(u.occupied){var nm=u.name||'';var isV=nm.indexOf('VRChat')>=0;setDot('udpDot',isV?'on':'off');$('udpText').textContent=isV?tr('udpVrc'):(tr('udpBusy')+': '+nm);}else{setDot('udpDot','');$('udpText').textContent=tr('udpFree');}
}catch(e){apiFail('#udpText',e);return;}
  // 以下三段必须在**正常路径**上跑: 2026-09-12 发现它们被插进了上面的 catch 分支(只有接口抛异常才执行)
  //   → 截图倒计时/当前来源/端口信息三项"已修复"实际从未生效(插入位置错 ≠ 语法错误, 门禁全绿也看不出来)
  var cm=$('curMeta');if(cm){var cc=s.current||{};cm.textContent=cc.sourceId?(tr('curFrom')+tr(NM(cc.sourceId))+(cc.priority!=null?(tr('curPrio')+cc.priority):'')+(cc.ttlUntil?(tr('curLeft')+Math.max(0,Math.round((cc.ttlUntil-Date.now())/1000))+tr('curLeftS')):'')):'';}
  var oc=s.ocrState;if(oc&&oc.phase==='countdown'&&oc.countdown>0)shotHint(tr('ocrRunning')+' '+oc.countdown,true);
  try{var pp=await (await fetch('/api/ports')).json();var w=pp.web||{};var cu=$('consoleUrl');if(cu)cu.textContent='http://'+(w.host||'127.0.0.1')+':'+(w.actual||w.port||'');var pi2=$('portsInfo');if(pi2)pi2.textContent=(tr('portsWeb')||'Web')+' '+(w.actual||w.port||'-')+' · '+(tr('portsOsc')||'OSC')+' '+(((pp.osc||{}).port)||'-');}catch(e2){apiFail('#consoleUrl',e2);}
}
document.querySelectorAll('.sw[data-src]').forEach(function(sw){sw.addEventListener('click',async function(){sw.classList.toggle('on');try{await fetch('/api/sources',{method:'POST',body:JSON.stringify({id:sw.dataset.src,enabled:sw.classList.contains('on')})});}catch(e){apiFail('#udpText',e);}pollStatus();});});
if($('diagBtn'))$('diagBtn').onclick=async function(){var out=$('diagOut'),cp=$('diagCopy');if(out){out.style.display='block';out.textContent='…';}try{var j=await (await fetch('/api/diagnose')).json();if(out)out.textContent=JSON.stringify(j,null,2);if(cp)cp.style.display='inline-block';}catch(e){if(out)out.textContent=tr('diagFail')+e.message;}};
if($('healthRefresh'))$('healthRefresh').onclick=pollStatus;
// 环境/翻译
async function renderEnv(){var tb=$('envRows');if(!tb)return;tb.innerHTML='';
  var e=null;try{e=await (await fetch('/api/env')).json();}catch(err){apiFail('#envRows',err);}
  if(!e)return;
  var add=function(name,use,st,ok,btnLabel,btnWhat){var rowEl=document.createElement('tr');
    var c1=document.createElement('td');c1.textContent=name;
    var c2=document.createElement('td');c2.textContent=use;
    var c3=document.createElement('td');c3.className='sub';c3.textContent=st;c3.style.color=ok?'var(--ok)':'var(--warn)';
    var c4=document.createElement('td');
    if(btnLabel){var b=document.createElement('button');b.className='small gray';b.textContent=btnLabel;b.onclick=function(){envInstall(btnWhat);};c4.appendChild(b);}else{c4.textContent='-';}
    rowEl.appendChild(c1);rowEl.appendChild(c2);rowEl.appendChild(c3);rowEl.appendChild(c4);tb.appendChild(rowEl);};
  add(tr('envNode'),tr('envNodeUse'),tr('envNodeState')+((e.node||{}).version||''),true);
  var m=e.media||{},ins=e.install||{};
  if(m.ok)add(tr('envMedia'),tr('envMediaUse'),tr('envAvailable'),true);
  else if(ins.running)add(tr('envMedia'),tr('envMediaUse'),tr('envInstalling')+(ins.msg||''),false);
  else if((e.systemPython||{}).found)add(tr('envMedia'),tr('envMediaUse'),tr('envNeedWinsdk'),false,tr('envBtnWinsdk'),'winsdk');
  else add(tr('envMedia'),tr('envMediaUse'),tr('envMissing'),false,tr('envBtnPython'),'python');
  var lt=e.livetranslate||{};
  if(lt.found)add(tr('envLt'),tr('envLtUse'),tr('envLtOk')+(lt.model||''),true);
  else add(tr('envLt'),tr('envLtUse'),tr('envLtNone'),false);
  var em=$('envMsg');if(em)em.textContent=(ins.running||ins.ok===false)?(ins.msg||''):'';
  var st=$('ltStatus');if(st){st.textContent=lt.found?(tr('envLtConfigured')+' '+(lt.model||'')+' → '+(lt.targetLang||'')):tr('envLtNone');st.style.color=lt.found?'var(--ok)':'var(--warn)';}}
function envInstall(what){fetch('/api/env/install-'+what,{method:'POST',body:'{}'}).then(function(r){return r.json();}).then(function(j){if(j&&!j.ok&&j.error){var mm=$('envMsg');if(mm)mm.textContent=j.error;}}).catch(function(e){apiFail('#envMsg',e);});setTimeout(renderEnv,1500);}
async function loadTrans(){try{var c=await (await fetch('/api/config')).json();var o=c.ocrtl||{};var v=o.vision||{};if(window.__dsel)window.__dsel.set('transMode',o.mode||'auto');if($('transApiBase'))$('transApiBase').value=v.apiBase||'';if($('transApiModel'))$('transApiModel').value=v.model||'';if($('transApiKey')&&v.hasKey)$('transApiKey').placeholder='sk-••••••('+tr('envLtConfigured')+')';if(window.__dsel)window.__dsel.set('transScope',(v.promptMode==='smart'?'smart':'full'));scopeDesc();}catch(e){apiFail('#transApiKey',e);}}
if($('transVoice'))$('transVoice').onchange=async function(){try{await fetch('/api/sources',{method:'POST',body:JSON.stringify({id:'livetranslate',enabled:this.checked})});}catch(e){apiFail('#transVoice',e);}pollStatus();};

// 高级设置
if($('advAuto')){(async function(){try{var c=await (await fetch('/api/config')).json();$('advAuto').checked=!!c.autostart;}catch(e){apiFail('#advAuto',e);}})();$('advAuto').onchange=async function(){try{await fetch('/api/autostart',{method:'POST',body:JSON.stringify({enabled:this.checked})});note(this.checked?tr('autoOn'):tr('autoOff'),'ok');}catch(e){apiFail('#advAuto',e);}};}
if($('advConsole')){(async function(){try{var c=await (await fetch('/api/config')).json();$('advConsole').checked=!((c.desktop||{}).showConsole===false);}catch(e){apiFail('#advConsole',e);}})();$('advConsole').onchange=async function(){try{var cj=await (await fetch('/api/desktop/console',{method:'POST',body:JSON.stringify({visible:this.checked})})).json();if(cj)note(cj.note?cj.note:tr('savedOk'),cj.note?'warn':'ok');}catch(e){apiFail('#advConsole',e);}};}
// 硬件加速三档(M-20260927-10, 用户要求): 双显卡机器上 Chromium 硬解会出现"帧呈现跟不上"的周期性卡顿,
// 以前只能手改 config.json —— 现在设置里就能改, 改完提示重启。
if($('advHwAccel')){(async function(){try{var c=await (await fetch('/api/config')).json();window.__dsel.set('advHwAccel', ((c.desktop||{}).hardwareAcceleration)||'auto');}catch(e){apiFail('#advHwAccel',e);}})();$('advHwAccel').onchange=async function(){var sel=this;try{var j=await (await fetch('/api/desktop/hw-accel',{method:'POST',body:JSON.stringify({mode:sel.value})})).json();note(j&&j.ok?tr('hwSaved'):tr('saveFail'),j&&j.ok?'ok':'warn');if(!(j&&j.ok)){var c2=await (await fetch('/api/config')).json();sel.value=(((c2.desktop||{}).hardwareAcceleration)||'auto');}}catch(e){apiFail('#advHwAccel',e);}};}
// 输入触发器(M-20260928-01, F-20260925-02 切片 1): 开关 / 预设 / 学习绑定 —— 学习到的参数点一下就绑成"开始说话"。
// 数据来源是 VRChat 回传的 OSC 参数(/avatar/parameters/*), 我们只监听, 不向游戏发送任何东西。
function trigEsc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function trigRender(st){
  var el=$('trigStatus'); if(!el) return;
  if(!st||st.ok===false){ el.textContent=(st&&st.error)||tr('saveFail'); return; }
  var h=st.enabled?(st.listening?trigEsc(tr('trigOnAt')+' '+st.port):('⚠ '+trigEsc(st.error||tr('trigErr')))):trigEsc(tr('trigOff'));
  if(st.port&&Number(st.port)!==9001)h+='<br>⚠ '+trigEsc(tr('trigPortWarn'));
  if(st.muted)h+=' · '+trigEsc(tr('trigMuted'));
  if(st.ptt&&st.ptt.active)h+=' · <b>'+trigEsc(tr('trigListening'))+'</b>';
  if(st.bindings&&st.bindings.start){h+='<br>'+trigEsc(tr('trigBoundStart'))+': '+trigEsc(st.bindings.start.param)+(st.bindings.start.eq!==undefined?(' = '+trigEsc(st.bindings.start.eq)):'');}
  if(st.asr&&st.asr.enabled){var as=st.asr;var asTxt=as.available?tr('trigAsrReady'):tr('trigAsrErr');if(as.partial)asTxt+=': '+as.partial;else if(as.text)asTxt+=': '+as.text;h+='<br>'+trigEsc(asTxt)+(as.recognizer?(' ('+trigEsc(as.recognizer)+')'):'')+(as.error?(' ⚠ '+trigEsc(as.error)):'');}
  if(st.learn&&st.learn.on)h+='<br>'+trigEsc(tr('trigLearnHint'))+' ('+Math.round((st.learn.remainingMs||0)/1000)+'s)';
  var items=(st.learn&&st.learn.items)||[];
  if(items.length){h+='<br>'+trigEsc(tr('trigLearned'))+': ';items.forEach(function(x){h+='<button class="small gray" data-trigbind="'+trigEsc(x.param)+'" data-trigbindv="'+trigEsc(x.value)+'">'+trigEsc(x.param)+' = '+trigEsc(x.value)+'</button> ';});}
  el.innerHTML=h;
}
function trigLoad(){fetch('/api/triggers').then(function(r){return r.json();}).then(function(st){if($('trigOn'))$('trigOn').checked=!!st.enabled;if(window.__dsel&&st.preset)window.__dsel.set('trigPreset',st.preset);if($('trigPort')&&st.port&&document.activeElement!==$('trigPort'))$('trigPort').value=st.port;if(window.__dsel)window.__dsel.set('trigAsrEngine',(st.asr&&st.asr.enabled)?(st.asr.engine||'sapi'):'');if($('trigAsrMine'))$('trigAsrMine').checked=!!(st.asr&&st.asr.mineOnly!==false);trigRender(st);}).catch(function(e){apiFail('#trigStatus',e);});}
if($('trigStatus')){ trigLoad(); setInterval(function(){var tab=$('tab-adv');if(tab&&!tab.hasAttribute('hidden'))trigLoad();},3000); }
if($('trigAsrMine'))$('trigAsrMine').onchange=function(){var v=this.checked;fetch('/api/triggers',{method:'POST',body:JSON.stringify({asr:{mineOnly:v}})}).then(function(r){return r.json();}).then(trigRender).catch(function(e){apiFail('#trigAsrMine',e);});};
if($('trigAsrEngine'))$('trigAsrEngine').onchange=function(){var v=this.value;fetch('/api/triggers',{method:'POST',body:JSON.stringify({asr:{enabled:!!v,engine:v||'sapi'}})}).then(function(r){return r.json();}).then(trigRender).catch(function(e){apiFail('#trigAsrEngine',e);});};
if($('trigPort'))$('trigPort').onchange=function(){var v=Number(this.value);if(!v||v<1024||v>65535){note(tr('saveFail'),'warn');return;}fetch('/api/triggers',{method:'POST',body:JSON.stringify({port:v})}).then(function(r){return r.json();}).then(trigRender).catch(function(e){apiFail('#trigPort',e);});};
if($('trigOn'))$('trigOn').onchange=function(){var v=this.checked;fetch('/api/triggers',{method:'POST',body:JSON.stringify({enabled:v})}).then(function(r){return r.json();}).then(trigRender).catch(function(e){apiFail('#trigOn',e);});};
// 触发器两处下拉改为自绘(VR 桌面视图里原生下拉点不着, F-20260929-02)
if(window.__dsel){
  window.__dsel.mount('trigPreset',{ options:[
    { value:'quest3', labelKey:'trigPQuest' },
    { value:'index',  labelKey:'trigPIndex' },
    { value:'vad',    labelKey:'trigPVad' }
  ], value:'quest3' });
  window.__dsel.mount('trigAsrEngine',{ options:[
    { value:'',              labelKey:'trigAsrOff' },
    { value:'livetranslate', labelKey:'trigAsrLt' },
    { value:'sapi',          labelKey:'trigAsrSapi' }
  ], value:'' });
}
if(window.__dsel)window.__dsel.onChange('trigPreset',function(){fetch('/api/triggers',{method:'POST',body:JSON.stringify({preset:window.__dsel.get('trigPreset')})}).then(function(r){return r.json();}).then(trigRender).catch(function(e){apiFail('#trigPreset',e);});});
if(window.__dsel)window.__dsel.onChange('trigAsrEngine',function(){var v=window.__dsel.get('trigAsrEngine');fetch('/api/triggers',{method:'POST',body:JSON.stringify({asr:{enabled:!!v,engine:v||'sapi'}})}).then(function(r){return r.json();}).then(trigRender).catch(function(e){apiFail('#trigAsrEngine',e);});});
if(false){var v=this.value;fetch('/api/triggers',{method:'POST',body:JSON.stringify({preset:v})}).then(function(r){return r.json();}).then(trigRender).catch(function(e){apiFail('#trigPreset',e);});};
if($('trigLearn'))$('trigLearn').onclick=function(){fetch('/api/triggers/learn',{method:'POST',body:JSON.stringify({seconds:20})}).then(function(r){return r.json();}).then(function(st){trigRender(st);note(tr('trigLearnHint'),'ok');}).catch(function(e){apiFail('#trigLearn',e);});};
if($('trigStatus'))$('trigStatus').onclick=function(ev){var b=(ev.target&&ev.target.closest)?ev.target.closest('[data-trigbind]'):null;if(!b)return;var p=b.getAttribute('data-trigbind');var raw=b.getAttribute('data-trigbindv');var v=(raw==='true')?true:(raw==='false')?false:(isNaN(Number(raw))?raw:Number(raw));fetch('/api/triggers',{method:'POST',body:JSON.stringify({bindings:{start:{param:p,eq:v}}})}).then(function(r){return r.json();}).then(function(st){trigRender(st);note(tr('trigBoundOk'),'ok');}).catch(function(e){apiFail('#trigStatus',e);});};
if($('oscPort')){(async function(){try{var c2=await (await fetch('/api/config')).json();$('oscPort').value=(c2.osc&&c2.osc.port)||9000;}catch(e){apiFail('#oscPort',e);}})();$('oscApply').onclick=async function(){try{await fetch('/api/ports/osc',{method:'POST',body:JSON.stringify({port:Number($('oscPort').value)||9000})});note(tr('portApplied'),'ok');}catch(e){note(tr('applyFail'),'warn');}};}
if($('devdocsBtn'))$('devdocsBtn').onclick=function(){fetch('/api/devdocs/open',{method:'POST',body:'{}'});};
if($('quitBtn'))$('quitBtn').onclick=function(){if(confirm(tr('quitConfirmShort')))fetch('/api/desktop/quit',{method:'POST',body:'{}'});};
if($('restartBtn'))$('restartBtn').onclick=function(){if(confirm(tr('restartConfirmShort')))fetch('/api/desktop/restart',{method:'POST',body:'{}'});};
// 日志渲染(M-20260911-33): 旧写法每次输入都重新 fetch 一遍, 且不跟随底部; 现改为缓存 + 本地过滤
var _logLines=[];
async function loadLogs(){try{var r=await fetch('/api/logs?tail=200');var j=await r.json();_logLines=Array.isArray(j)?j:(j.lines||[]);renderLogs();}catch(e){apiFail('#logView',e);}}
function renderLogs(){var arr=_logLines.slice();var q=(($('logFilter')||{}).value||'');if(q)arr=arr.filter(function(l){return String(l).indexOf(q)>=0;});var eo=$('logErrOnly');if(eo&&eo.checked)arr=arr.filter(function(l){return /warn|error|err|fail/i.test(String(l));});var el=$('logView');if(!el)return;var atBottom=(el.scrollTop+el.clientHeight)>=(el.scrollHeight-8);el.textContent=arr.join('\n')||tr('noLog');if(atBottom)el.scrollTop=el.scrollHeight;}
if($('logRefresh'))$('logRefresh').onclick=loadLogs;if($('logFilter'))$('logFilter').addEventListener('input',renderLogs);
if($('oscTest'))$('oscTest').onclick=async function(){try{var s=await (await fetch('/api/status')).json();var v=s.vrc||{};var pc=await (await fetch('/api/ports/check')).json();var u=pc.udp9000||{};var m=tr('oscTestPrefix')+new Date().toLocaleTimeString();var sr=await fetch('/v1/chatbox',{method:'POST',body:JSON.stringify({text:m})});var sj=await sr.json();note('VRChat: '+(v.running?tr('running'):tr('notRunning'))+'\nOSC: '+(v.oscEnabled?tr('oscOn'):tr('oscOff'))+'\nUDP 9000: '+(u.occupied?((u.name||'').indexOf('VRChat')>=0?tr('udpVrc'):tr('udpBusy')+': '+(u.name||u.pid)):tr('udpFree'))+'\n'+tr('oscTestMsg')+': '+(sj.ok?(tr('sent')+'「'+m+'」'):(tr('sendFailShort')+': '+(sj.error||''))));}catch(e){note(tr('testError'),'warn');}};
// 动效
function applyAnim(){var off=localStorage.getItem('vrcbAnimMaster')==='1'||(localStorage.getItem('vrcbAnimAutoOff')==='1'&&!!window._vrcRunning);document.body.classList.toggle('no-anim',off);if(!off&&window.__fxRestart)window.__fxRestart();}
// 动效开关同时决定"启动动画/彩蛋"(设计 §2, M-20260911-50): 本机偏好仍在 localStorage(离线与首屏都要用),
// 但结果必须同步进 config —— 桌面壳启动画面跑在主进程里, 读不到 localStorage, 只能读 config.efx.enabled
function efxPush(on){try{fetch('/api/config',{method:'POST',body:JSON.stringify({efx:{enabled:!!on}})}).catch(function(){});}catch(e){}}
if($('animTop')){$('animTop').onclick=function(){var off=!document.body.classList.contains('no-anim');localStorage.setItem('vrcbAnimMaster',off?'1':'0');$('animTop').classList.toggle('on',!off);applyAnim();efxPush(!off);};$('animTop').classList.toggle('on',localStorage.getItem('vrcbAnimMaster')!=='1');}
if($('animTgl')){$('animTgl').onclick=function(){var on=this.classList.contains('on');this.classList.toggle('on',!on);localStorage.setItem('vrcbAnimAutoOff',on?'0':'1');applyAnim();};$('animTgl').classList.toggle('on',localStorage.getItem('vrcbAnimAutoOff')==='1');}
// 加载时应用已保存的动效设置(M-20260911-18): 此前 applyAnim 只在手动切换时被调用 ->
// "关掉动效"只存不读, 刷新后动效会自己回来; 同时也保证开关视觉与实际状态一致
applyAnim();
function starryBoot(){
  var st=document.createElement('style');st.textContent='.pl{position:absolute;left:16%;top:50%;transform:translateY(-50%);height:3px;width:0;background:linear-gradient(90deg,#7c5cf6,#c4b5fd,#7c5cf6);border-radius:2px;box-shadow:0 0 18px #7c5cf6aa;z-index:5}.plogo{position:absolute;left:0;right:0;bottom:50%;height:30%;display:flex;align-items:flex-end;justify-content:center;transform-origin:50% 100%;transform:scaleY(0);z-index:4}.plogo img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}.plogo .pnew{visibility:hidden;z-index:1}.plogo .pold{z-index:2}.pwipe{position:absolute;top:-12%;bottom:-12%;left:0;width:80px;transform:skewX(-14deg);background:linear-gradient(90deg,transparent,rgba(255,255,255,.3),rgba(167,139,250,.42),transparent);mix-blend-mode:screen;z-index:3;opacity:0}.pword{position:absolute;left:0;right:0;top:50%;width:44%;margin:0 auto;transform-origin:50% 0%;transform:scaleY(0)}.pword img{width:100%;display:block}.ptag{position:absolute;left:0;right:0;bottom:13%;text-align:center;font-size:16px;color:#c4b5fd;opacity:0;letter-spacing:1px}';document.head.appendChild(st);
  var ov=document.createElement('div');ov.style.cssText='position:fixed;inset:0;z-index:9999;pointer-events:none;background:radial-gradient(110% 110% at 50% 32%, #7c5cf62e 0%, #0b0e13 72%)';
  ov.innerHTML='<div class="pl"></div><div class="plogo"><img class="pnew" src="/starry-new.png"><img class="pold" src="/starry-old.png"><div class="pwipe"></div></div><div class="pword"><img src="/starry-wordmark.png"></div><div class="ptag">'+tr('bootStarryTag')+'</div>';
  document.body.appendChild(ov);
  var pl=ov.querySelector('.pl'),plogo=ov.querySelector('.plogo'),pold=ov.querySelector('.pold'),pnew=ov.querySelector('.pnew'),pwipe=ov.querySelector('.pwipe'),pword=ov.querySelector('.pword'),ptag=ov.querySelector('.ptag');
  var prog=0,iv=setInterval(function(){prog+=1.2;if(prog>66){prog=66;clearInterval(iv);}pl.style.width=prog+'%';},20);
  setTimeout(function(){plogo.style.transition='transform .9s cubic-bezier(.2,.7,.3,1)';plogo.style.transform='scaleY(1)';pword.style.transition='transform .9s cubic-bezier(.2,.7,.3,1)';pword.style.transform='scaleY(1)';},1300);
  setTimeout(function(){pwipe.style.opacity='1';pnew.style.visibility='visible';pnew.style.clipPath='inset(0 100% 0 0)';var p=0,iv2=setInterval(function(){p+=2;if(p>108){p=108;clearInterval(iv2);pwipe.style.opacity='0';}pwipe.style.left=p+'%';pold.style.clipPath='inset(0 0 0 '+p+'%)';pnew.style.clipPath='inset(0 '+(100-p)+'% 0 0)';},18);},2700);
  setTimeout(function(){ptag.style.transition='opacity .5s';ptag.style.opacity='1';},3800);
  setTimeout(function(){ov.style.transition='opacity .6s';ov.style.opacity='0';},5600);
  setTimeout(function(){ov.remove();},6300);
}
function playSpecialVideo(sv){
  // 上限与卡播守卫(M-20260911-53): 与桌面壳启动画面同一口径(服务端 /api/efx/boot 的 maxMs), 原来是硬编码 120s
  var maxMs=(sv&&typeof sv.maxMs==='number')?sv.maxMs:0;
  var vurl='/api/special/video'+(sv&&sv.video?('?file='+encodeURIComponent(sv.video)):'');
  var ov=document.createElement('div');ov.style.cssText='position:fixed;inset:0;z-index:9999;background:#000;cursor:pointer';
  ov.innerHTML='<video src="'+vurl+'" autoplay playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain"></video>'+(sv&&sv.title?('<div style="position:absolute;bottom:26px;left:0;right:0;text-align:center;color:rgba(255,255,255,.7);font-size:13px;letter-spacing:2px;pointer-events:none">'+tr('clickToSkip')+'</div>'):'');
  document.body.appendChild(ov);
  // 播放取证(M-20260927-07): 把 <video> 的卡顿事件与 rAF 掉帧记下来, 结束时 POST 给服务端 ——
  // 与主进程的事件循环延迟/CPU/视频响应时序拼成同一时轴, 才能分清"是数据没到、还是渲染/解码跟不上"。
  var probe={t0:Date.now(),events:[],longFrames:[],frames:0,last:0,lastPost:0};
  // 每次上报"到目前为止的全量快照"(2026-09-27 修正): 原来有 sent 标记只报一次, 抓到的永远是前 10 秒, 而卡顿恰恰在后面。
  // 现在每 10 秒覆盖上报一次, 跳过/播完再补一次, 服务端保留最后一份。附带解码/丢帧/缓冲区: 区分"数据没到"与"解码跟不上"。
  function pVid(v){ return {dec:(v&&v.webkitDecodedFrameCount)||0,drop:(v&&v.webkitDroppedFrameCount)||0,buf:(v&&v.buffered&&v.buffered.length)?Math.round(v.buffered.end(v.buffered.length-1)*1000)/1000:0}; }
  function pSend(v){ if(Date.now()-probe.lastPost<3000)return; probe.lastPost=Date.now(); probe.durMs=Date.now()-probe.t0; probe.final=pVid(v); try{fetch('/api/diag/perf',{method:'POST',body:JSON.stringify({video:probe})}).catch(function(){});}catch(e){} }
  var skipped=false; var skip=function(){if(skipped)return;skipped=true;probe.lastPost=0;pSend(v);ov.remove();};
  ov.addEventListener('click',skip);
  var v=ov.querySelector('video');
  if(v&&sv&&sv.mute)v.muted=true;   // 静音播放(排障开关 efx.videoMute: 用于区分"音频时钟卡住"与"解码跟不上")
  if(v){
    ['waiting','stalled','playing','suspend','error','ended','seeking','seeked'].forEach(function(n){
      v.addEventListener(n,function(){ var o=pVid(v); probe.events.push({at:Date.now()-probe.t0,name:n,ct:Math.round((v.currentTime||0)*1000)/1000,rs:v.readyState,dec:o.dec,drop:o.drop,buf:o.buf}); });
    });
    (function loop(ts){ if(skipped)return; probe.frames++; if(probe.last){var dd=ts-probe.last; if(dd>=60) probe.longFrames.push({at:Math.round(ts-probe.t0),ms:Math.round(dd)});} probe.last=ts; requestAnimationFrame(loop); })(performance.now());
    setInterval(function(){ pSend(v); },10000);   // 每 10 秒覆盖上报一次全量快照(播放中随时可读)
  }
  // 可观测性(2026-09-27, M-20260927-06): 以前"彩蛋不播"没有任何痕迹 —— 出错/卡播都只静默收尾。
  // 现在走既有的失败上报出口(apiFail -> 控制台提示 + 服务端日志), 消息保持 ASCII 以免触发硬编码中文门禁。
  if(v){v.addEventListener('ended',skip);v.addEventListener('error',function(){if(!skipped){try{apiFail('efx-video','video error code='+((v.error&&v.error.code)||'?'));}catch(e){}skip();}});}
  if(maxMs>0)setTimeout(skip,maxMs);
  setTimeout(function(){if(v&&!v.videoWidth&&v.readyState<2){try{apiFail('efx-video-stall','no playback within 8s (readyState='+(v.readyState)+')');}catch(e){}skip();}},8000);
}
function simpleBoot(c1,c2,greet,deco,title,tag){
  var ov=document.createElement('div');ov.style.cssText='position:fixed;inset:0;z-index:9998;pointer-events:none;background:radial-gradient(110% 110% at 50% 32%, '+c1+'40 0%, #0b0e13 72%);display:flex;align-items:center;justify-content:center;transition:opacity .55s';
  ov.innerHTML='<div class="bwrap" style="display:flex;flex-direction:column;align-items:center;gap:12px;opacity:0;transition:opacity .45s"><img src="/icon-256.png" onerror="if(!this.dataset.fb){this.dataset.fb=1;this.src=\'/api/icon\';}else{this.style.display=\'none\';}" style="width:78px;height:78px;border-radius:20px;filter:drop-shadow(0 0 20px '+c1+'99)"><div style="font-size:30px;font-weight:800;background:linear-gradient(90deg,'+c1+','+c2+');-webkit-background-clip:text;background-clip:text;color:transparent">'+title+'</div><div style="color:#9aa7ba;font-size:13px;letter-spacing:3px">'+tag+'</div><div style="color:'+c2+';font-size:14px;font-weight:600">'+(greet?deco+' '+greet:'')+'</div></div>';
  document.body.appendChild(ov);
  // 图标是异步取的; 原来源是 /api/icon(软件图标.png, 2.4MB / 1728x1728, 每次刷新都重下),
  // 现改用 icon-256.png(107KB)并配合 head 里的 preload; 加载晚了仍是"文字先到、图标后蹦":
  // 背景立即盖上(否则会先闪一下控制台页面), 图标+文字整组等图标就绪后再一起淡入; 600ms 兜底, 图标再慢也不至于整段不显示(M-20260911-10)
  var bwrap=ov.querySelector?ov.querySelector('.bwrap'):null;var bimg=ov.querySelector?ov.querySelector('img'):null;var bshown=false;
  function bshow(){if(bshown)return;bshown=true;if(bwrap)bwrap.style.opacity='1';else ov.style.opacity='1';}
  if(bimg&&bimg.addEventListener){if(bimg.complete)bshow();else{bimg.addEventListener('load',bshow);bimg.addEventListener('error',bshow);}}else bshow();
  setTimeout(bshow,600);
  setTimeout(function(){ov.style.opacity='0';},2100);
  setTimeout(function(){ov.remove();},2700);
}
// 启动动画(品牌感知) —— 特殊彩蛋与「动效开关」的判定统一交给服务端(M-20260911-50):
// 桌面壳启动画面与这里读的是同一个 /api/efx/boot(两套判定必然漂移, 而"已播记录"只能由服务端写回 config)
(async function(){var bc=null;try{bc=await (await fetch('/api/config')).json();}catch(e){apiFail('sec-sources',e);}
 var _bs=document.getElementById('bootscrim');if(_bs)_bs.remove();
 // 开关的权威来源是 config.efx.enabled(设计 §2): localStorage 只当首屏防闪的本地缓存, 拿到 config 后以它为准
 try{if(bc&&bc.efx&&typeof bc.efx.enabled==='boolean'){var _lm=bc.efx.enabled?'0':'1';if(localStorage.getItem('vrcbAnimMaster')!==_lm){localStorage.setItem('vrcbAnimMaster',_lm);applyAnim();}var _at=$('animTop');if(_at)_at.classList.toggle('on',bc.efx.enabled);}}catch(e){}
 var _dec=null;try{_dec=await (await fetch('/api/efx/boot')).json();}catch(e){apiFail('sec-sources',e);}
 if(_dec&&_dec.action==='special'&&_dec.event&&_dec.event.video){playSpecialVideo(_dec.event);return;}
 if(_dec&&_dec.action==='off'){return;}   // 开关关且今天没有特殊彩蛋 → 不播启动动画(设计 §2/§4)
 var _d0=new Date();var _ds=_d0.getFullYear()+'-'+('0'+(_d0.getMonth()+1)).slice(-2)+'-'+('0'+_d0.getDate()).slice(-2);
 var _r=(window.VRCB_SKIN&&window.VRCB_SKIN.resolve)?window.VRCB_SKIN.resolve(_ds,[],(bc&&bc.lang)||'zh-CN'):null;
 var brd=(bc&&bc.branding)||'default';
 if(brd==='starry'){starryBoot();return;}
 if(_r){simpleBoot(_r.c1,_r.c2,_r.greet,_r.deco,'VRCLiveBoard',tr('bootTagline'));return;}
 simpleBoot('#3b82f6','#7dd3fc','','✦','VRCLiveBoard',tr('bootTagline'));return;
})();
syncQuickPlg();

// 常用插件快捷开关 + 各插件设置
function syncQuickPlg(){document.querySelectorAll('.sw[data-plg]').forEach(function(sw){var p=plgArr.find(function(x){return x.id===sw.dataset.plg;});if(p)sw.classList.toggle('on',!!(p.enabled||p.run));});}
document.querySelectorAll('.sw[data-plg]').forEach(function(sw){sw.addEventListener('click',async function(){var wantOn=!sw.classList.contains('on');sw.classList.toggle('on',wantOn);var url=wantOn?'/api/plugins/enable':'/api/plugins/disable';try{await fetch(url,{method:'POST',body:JSON.stringify({id:sw.dataset.plg})});setTimeout(loadPlugins,500);}catch(e){apiFail('sec-sources',e);}});});
function tblRows(body,sel,cols,rows,keys){
  var tb=body.querySelector(sel);if(!tb)return;tb.innerHTML='';
  rows.forEach(function(x,i){var rowEl=document.createElement('tr');
    cols.forEach(function(c){var td=document.createElement('td');
      if(c.type==='text'){var ip=document.createElement('input');ip.type='text';ip.value=x[c.k]||'';ip.dataset.i=i;ip.dataset.k=c.k;ip.onchange=function(){rows[+this.dataset.i][this.dataset.k]=this.value;};td.appendChild(ip);}
      else if(c.type==='num'){var ip2=document.createElement('input');ip2.type='number';ip2.value=x[c.k]||c.def||'';ip2.style.width='60px';ip2.dataset.i=i;ip2.dataset.k=c.k;ip2.onchange=function(){rows[+this.dataset.i][this.dataset.k]=Number(this.value)||0;};td.appendChild(ip2);}
      else if(c.type==='chk'){var ip3=document.createElement('input');ip3.type='checkbox';ip3.checked=!!x[c.k];ip3.dataset.i=i;ip3.dataset.k=c.k;ip3.onchange=function(){rows[+this.dataset.i][this.dataset.k]=this.checked;};td.appendChild(ip3);}
      else if(c.type==='btn'){var b=document.createElement('button');b.className='small gray';b.textContent=c.label;b.dataset.i=i;b.dataset.act=c.act;b.onclick=function(){c.fn(+this.dataset.i,rows);};td.appendChild(b);}
      else if(c.type==='del'){var d=document.createElement('button');d.className='small danger';d.textContent=(window.UI_TXT&&window.UI_TXT.del)||tr('delBtn');d.dataset.i=i;d.onclick=function(){rows.splice(+this.dataset.i,1);render();};td.appendChild(d);}
      rowEl.appendChild(td);});
    tb.appendChild(rowEl);});
}
function plugCall(id,method,args){return fetch('/api/plugins/call',{method:'POST',body:JSON.stringify({id:id,method:method,args:args||{}})}).then(function(r){return r.json();});}
// ===== 通用插件设置(2026-09-20, 新版控制台唯一路径) =====
// manifest.settings 声明字段 → 控制台自动渲染。三条硬约定:
//   ① secret 字段的值**服务端从不回传**(只有一个"已保存/未填写"占位提示), 留空保存 = 不修改;
//   ② 插件提供的 label/hint 是外部输入 → 一律 esc() 后再进 DOM, 避免 manifest 里塞 HTML;
//   ③ 值用 DOM API 赋(value/checked), 不做字符串拼 HTML。
function plgFieldRow(f){
  var row=document.createElement('div');row.className='row';row.style.margin='6px 0';row.style.alignItems='center';
  var lab=document.createElement('span');lab.className='sub';lab.style.minWidth='170px';lab.innerHTML=esc(f.label||f.key);row.appendChild(lab);
  var inp=document.createElement('input');
  if(f.type==='bool'){inp.type='checkbox';inp.checked=!!f.value;}
  else{inp.type=(f.type==='number')?'number':(f.secret?'password':'text');inp.style.width=(f.type==='number')?'96px':'240px';if(!f.secret)inp.value=(f.value==null?'':f.value);if(f.secret)inp.placeholder=f.set?tr('plgSecretSet'):tr('plgSecretEmpty');}
  inp.setAttribute('data-plgk',f.key);row.appendChild(inp);
  if(f.hint){var h=document.createElement('span');h.className='sub';h.style.marginLeft='8px';h.style.opacity='0.75';h.innerHTML=esc(f.hint);row.appendChild(h);}
  return row;
}
function plgSettingsForm(p,body){
  var fields=Array.isArray(p.settingsUi)?p.settingsUi:[];
  body.innerHTML='';
  var head=document.createElement('div');head.className='sub';head.style.margin='0 0 6px';head.textContent=tr('plgSetTitle');body.appendChild(head);
  if(!fields.length){var none=document.createElement('div');none.className='sub';none.textContent=tr('plgNoFields');body.appendChild(none);return;}
  fields.forEach(function(f){body.appendChild(plgFieldRow(f));});
  var bar=document.createElement('div');bar.className='row';bar.style.marginTop='8px';
  var bSave=document.createElement('button');bSave.className='small';bSave.textContent=tr('btnSave');bar.appendChild(bSave);
  var bTest=null;
  if((p.apiMethods||[]).indexOf('test')>=0){bTest=document.createElement('button');bTest.className='small gray';bTest.textContent=tr('plgTestBtn');bar.appendChild(bTest);}
  var msg=document.createElement('span');msg.className='sub';msg.style.marginLeft='8px';bar.appendChild(msg);
  body.appendChild(bar);
  function collect(){var cfg={};Array.prototype.forEach.call(body.querySelectorAll('[data-plgk]'),function(el){var k=el.getAttribute('data-plgk');cfg[k]=(el.type==='checkbox')?el.checked:el.value;});return cfg;}
  function save(){return fetch('/api/plugins/config',{method:'POST',body:JSON.stringify({id:p.id,cfg:collect()})}).then(function(r){return r.json();});}
  function markSaved(){Array.prototype.forEach.call(body.querySelectorAll('input[type=password][data-plgk]'),function(el){el.value='';el.placeholder=tr('plgSecretSet');});}
  function applyNow(){if((p.apiMethods||[]).indexOf('reloadConfig')<0)return Promise.resolve();return plugCall(p.id,'reloadConfig',{}).catch(function(){});}
  bSave.onclick=function(){msg.style.color='';msg.textContent=tr('plgSaving');save().then(function(j){if(j&&j.ok){markSaved();return applyNow().then(function(){msg.textContent=tr('plgSetSaved');});}msg.textContent=tr('failed')+': '+((j&&j.error)||'');}).catch(function(e){msg.textContent=tr('failed')+': '+e.message;});};
  if(bTest)bTest.onclick=function(){msg.style.color='';msg.textContent=tr('plgTesting');save().then(function(){return plugCall(p.id,'test',{});}).then(function(j){if(j&&j.ok){markSaved();msg.textContent=tr('plgTestOk').replace('{game}',(j.gameId||'-')).replace('{ms}',String(j.ms||0))+(j.started?' '+tr('plgTestStarted'):'');}else{msg.style.color='var(--warn)';msg.textContent=tr('plgTestFail')+': '+((j&&j.error)||'');}}).catch(function(e){msg.style.color='var(--warn)';msg.textContent=tr('plgTestFail')+': '+e.message;});};
}
function xlsxReady(id,cb){if(window.XLSX)return cb();var s=document.createElement('script');s.src='/api/plugins/asset?id='+id+'&file=vendor/xlsx.full.min.js';s.onload=function(){cb();};s.onerror=function(){};document.head.appendChild(s);}
function exportAoa(id,sheet,aoa,fn){xlsxReady(id,function(){if(!window.XLSX)return;var wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(aoa),sheet);XLSX.writeFile(wb,fn);});}
// 好友欢迎
window.__plgset_friend_welcome=function(p,body){
  body.innerHTML='<div class="sub" style="margin:0 0 6px">'+tr('fwTitle')+'</div><table><thead><tr><th>'+tr('fwThName')+'</th><th>'+tr('fwThLines')+'</th><th>'+tr('fwThLoops')+'</th><th>'+tr('fwThSec')+'</th><th>'+tr('fwThEnable')+'</th><th></th></tr></thead><tbody class="fwTb"></tbody></table><div class="row" style="margin-top:8px"><button class="small gray" data-fwadd>'+tr('btnAdd')+'</button><button class="small" data-fwsave>'+tr('btnSave')+'</button><button class="small gray" data-fwexp>'+tr('fwExp')+'</button><button class="small gray" data-fwimp>'+tr('fwImp')+'</button><input type="file" accept=".xlsx" class="fwFile" style="display:none"><span class="sub" data-fwmsg></span></div>';
  var rows=[],msg=body.querySelector('[data-fwmsg]');
  function render(){tblRows(body,'.fwTb',[{type:'text',k:'name'},{type:'text',k:'lines'},{type:'num',k:'loops',def:2},{type:'num',k:'eachSec',def:6},{type:'chk',k:'enabled'},{type:'del'}],rows,{});}
  body.querySelector('[data-fwadd]').onclick=function(){rows.push({name:'',lines:tr('fwWelcomeDefault'),loops:2,eachSec:6,enabled:true});render();};
  body.querySelector('[data-fwsave]').onclick=function(){var rows2=rows.map(function(x){return [x.name||'',x.lines||'',Number(x.loops)||2,Number(x.eachSec)||6,x.enabled!==false];});plugCall('friend-welcome','saveRows',{rows:rows2}).then(function(j){msg.textContent=j&&j.ok?(tr('fwSaved').replace('{n}',(j.count||rows2.length))):(tr('failed')+': '+(j&&j.error||''));});};body.querySelector('[data-fwexp]').onclick=function(){exportAoa('friend-welcome',tr('fwTitle'),[[tr('fwThName'),tr('fwThLines'),tr('fwThLoops'),tr('fwThSec'),tr('fwThEnable')]].concat(rows.map(function(x){return [x.name||'',x.lines||'',x.loops||2,x.eachSec||6,x.enabled!==false?'':'否'];})),'好友欢迎名单.xlsx');};body.querySelector('[data-fwimp]').onclick=function(){body.querySelector('.fwFile').click();};body.querySelector('.fwFile').onchange=function(ev){var f=ev.target.files&&ev.target.files[0];if(!f)return;xlsxReady('friend-welcome',function(){var rd=new FileReader();rd.onload=function(e){try{var wb=XLSX.read(new Uint8Array(e.target.result),{type:'array'});var sh=wb.Sheets[wb.SheetNames[0]];var aoa=XLSX.utils.sheet_to_json(sh,{header:1});plugCall('friend-welcome','importRows',{rows:aoa}).then(function(j){msg.textContent=j&&j.ok?(tr('fwImported').replace('{n}',(j.count||0))):(tr('fwImportFail')+': '+(j&&j.error||''));plugCall('friend-welcome','getRows',{}).then(function(j2){rows=Array.isArray(j2)?j2:[];render();});});}catch(err){msg.textContent=tr('fwImportFail')+': '+err.message;}};rd.readAsArrayBuffer(f);});};
  plugCall('friend-welcome','getRows',{}).then(function(j){rows=Array.isArray(j)?j:((j&&j.rows)||[]);render();});
};
// 定时公告
window.__plgset_scheduled_board=function(p,body){
  body.innerHTML='<div class="sub" style="margin:0 0 6px">'+tr('sbTitle')+'</div><div class="sub">'+tr('sbRegular')+'</div><textarea class="sbItems" rows="3" style="width:100%"></textarea>'
    +'<div class="row" style="margin:8px 0"><label class="sub"><input type="number" class="sbInterval" value="30" style="width:64px"> '+tr('sbMinutes')+'</label><label class="sub"><input type="checkbox" class="sbOnHour"> '+tr('sbOnHour')+'</label><label class="sub"><input type="checkbox" class="sbOnHalf"> '+tr('sbOnHalf')+'</label><label class="sub"><input type="checkbox" class="sbHourIntr"> '+tr('sbHourIntr')+'</label></div>'
    +'<div class="sub">'+tr('sbHourly')+'</div><input type="text" class="sbHourly" style="width:100%">'
    +'<div class="sub" style="margin:8px 0 4px">'+tr('sbSpecial')+'</div><table><thead><tr><th>'+tr('sbThAt')+'</th><th>'+tr('sbThContent')+'</th><th>'+tr('sbThInterrupt')+'</th><th></th></tr></thead><tbody class="sbTb"></tbody></table>'
    +'<div class="row" style="margin-top:8px"><button class="small gray" data-sbadd>'+tr('btnAdd')+'</button><button class="small" data-sbsave>'+tr('btnSave')+'</button><button class="small gray" data-sbtest>'+tr('sbTest')+'</button><button class="small gray" data-sbexp>'+tr('sbExp')+'</button><button class="small gray" data-sbimp>'+tr('sbImp')+'</button><input type="file" accept=".xlsx" class="sbFile" style="display:none"><span class="sub" data-sbmsg></span></div>';
  var rows=[],msg=body.querySelector('[data-sbmsg]');
  function render(){tblRows(body,'.sbTb',[{type:'text',k:'at'},{type:'text',k:'text'},{type:'chk',k:'interrupt'},{type:'del'}],rows,{});}
  body.querySelector('[data-sbadd]').onclick=function(){rows.push({at:'',text:'',interrupt:false});render();};
  body.querySelector('[data-sbsave]').onclick=function(){var args={items:body.querySelector('.sbItems').value.split('\n'),intervalMin:Number(body.querySelector('.sbInterval').value)||30,onHour:body.querySelector('.sbOnHour').checked,onHalf:body.querySelector('.sbOnHalf').checked,hourlyText:body.querySelector('.sbHourly').value.split('|'),interruptHourly:body.querySelector('.sbHourIntr').checked,specials:rows.map(function(x){return [x.at||'',x.text||'',x.interrupt?'':'否'];})};plugCall('scheduled-board','saveAll',args).then(function(j){msg.textContent=j&&j.ok?(tr('sbSaved').replace('{items}',(j.items||0)).replace('{specials}',(j.specials||0))):(tr('failed')+': '+(j&&j.error||''));}).catch(function(e){msg.textContent=tr('failed')+': '+e.message;});};
  body.querySelector('[data-sbtest]').onclick=function(){plugCall('scheduled-board','testFire',{type:'regular'}).then(function(j){msg.textContent=j&&j.ok?tr('sbFired'):tr('sbFireFail');});};body.querySelector('[data-sbexp]').onclick=function(){exportAoa('scheduled-board',tr('sbSpecial'),[[tr('sbThAt'),tr('sbThContent'),tr('sbThInterrupt')]].concat(rows.map(function(x){return [x.at||'',x.text||'',x.interrupt?'':'否'];})),'特殊公告.xlsx');};body.querySelector('[data-sbimp]').onclick=function(){body.querySelector('.sbFile').click();};body.querySelector('.sbFile').onchange=function(ev){var f=ev.target.files&&ev.target.files[0];if(!f)return;xlsxReady('scheduled-board',function(){var rd=new FileReader();rd.onload=function(e){try{var wb=XLSX.read(new Uint8Array(e.target.result),{type:'array'});var sh=wb.Sheets[wb.SheetNames[0]];var aoa=XLSX.utils.sheet_to_json(sh,{header:1});plugCall('scheduled-board','importRows',{rows:aoa}).then(function(j){msg.textContent=j&&j.ok?(tr('sbImported').replace('{n}',(j.count||0))):(tr('fwImportFail')+': '+(j&&j.error||''));plugCall('scheduled-board','getRows',{}).then(function(j2){rows=Array.isArray(j2)?j2:[];render();});});}catch(err){msg.textContent=tr('fwImportFail')+': '+err.message;}};rd.readAsArrayBuffer(f);});};
  plugCall('scheduled-board','status',{}).then(function(st){if(st&&st.ok){body.querySelector('.sbItems').value=(st.items||[]).join('\n');body.querySelector('.sbInterval').value=st.intervalMin||30;body.querySelector('.sbOnHour').checked=!!st.onHour;body.querySelector('.sbOnHalf').checked=!!st.onHalf;body.querySelector('.sbHourIntr').checked=!!st.interruptHourly;body.querySelector('.sbHourly').value=(st.hourlyText||[]).join('|');}});plugCall('scheduled-board','getRows',{}).then(function(j){rows=Array.isArray(j)?j:[];render();});
};
// 天气播报
window.__plgset_weather_board=function(p,body){
  body.innerHTML='<div class="sub" style="margin:0 0 6px">'+tr('wxTitle')+'</div><div class="row" style="margin:0 0 8px"><label class="sub"><input type="number" class="wxInterval" value="15" style="width:60px"> '+tr('sbMinutes')+'</label><label class="sub"><input type="number" class="wxDisplay" value="60" style="width:60px"> '+tr('wxDisplaySec')+'</label><label class="sub"><input type="checkbox" class="wxContinuous"> '+tr('wxContinuous')+'</label><label class="sub">'+tr('wxPrefix')+' <input type="text" class="wxPrefix" value="【天气】"></label></div>'
    +'<table><thead><tr><th>'+tr('wxThCity')+'</th><th>'+tr('wxThEnable')+'</th><th></th><th></th></tr></thead><tbody class="wxTb"></tbody></table>'
    +'<div class="row" style="margin-top:8px"><button class="small gray" data-wxadd>'+tr('btnAdd')+'</button><button class="small gray" data-wxpreset>'+tr('wxPresetCn')+'</button><button class="small gray" data-wxpresetw>'+tr('wxPresetWorld')+'</button><button class="small" data-wxsave>'+tr('btnSave')+'</button><button class="small gray" data-wxexp>'+tr('wxExp')+'</button><span class="sub" data-wxmsg></span></div>';
  var rows=[],msg=body.querySelector('[data-wxmsg]');
  function render(){tblRows(body,'.wxTb',[{type:'text',k:'name'},{type:'chk',k:'enabled'},{type:'btn',label:tr('btnTest'),act:'test',fn:function(i){plugCall('weather-board','testCity',{index:i}).then(function(j){msg.textContent=j&&j.ok?(tr('wxSent').replace('{text}',j.text)):tr('wxTestFail');});}},{type:'del'}],rows,{});}
  body.querySelector('[data-wxadd]').onclick=function(){rows.push({name:'',enabled:true});render();};
  body.querySelector('[data-wxpreset]').onclick=function(){plugCall('weather-board','addPresets',{kind:'cn'}).then(function(j){msg.textContent=j&&j.ok?(tr('wxAddedCn').replace('{n}',(j.added||0))):tr('failed');plugCall('weather-board','getRows',{}).then(function(j2){rows=Array.isArray(j2)?j2:[];render();});});};body.querySelector('[data-wxpresetw]').onclick=function(){plugCall('weather-board','addPresets',{kind:'world'}).then(function(j){msg.textContent=j&&j.ok?(tr('wxAddedWorld').replace('{n}',(j.added||0))):tr('failed');plugCall('weather-board','getRows',{}).then(function(j2){rows=Array.isArray(j2)?j2:[];render();});});};
  body.querySelector('[data-wxexp]').onclick=function(){exportAoa('weather-board',tr('wxTitle'),[[tr('wxThCity'),tr('wxThEnable')]].concat(rows.map(function(x){return [x.name||'',x.enabled?'':'否'];})),'天气城市.xlsx');};body.querySelector('[data-wxsave]').onclick=function(){var cfg={intervalMin:Number(body.querySelector('.wxInterval').value)||15,displaySec:Number(body.querySelector('.wxDisplay').value)||60,continuous:body.querySelector('.wxContinuous').checked,prefix:body.querySelector('.wxPrefix').value||'【天气】'};plugCall('weather-board','saveRows',{rows:rows.map(function(x){return [x.name||'',x.enabled?'':'否'];})}).then(function(j){if(!j||!j.ok){msg.textContent=tr('failed')+': '+(j&&j.error||'');return;}plugCall('weather-board','saveConfig',cfg).then(function(){msg.textContent=tr('wxSaved');});});};
  plugCall('weather-board','status',{}).then(function(st){if(st&&st.ok){body.querySelector('.wxInterval').value=st.intervalMin||15;body.querySelector('.wxDisplay').value=st.displaySec||60;body.querySelector('.wxContinuous').checked=!!st.continuous;body.querySelector('.wxPrefix').value=st.prefix!==undefined?st.prefix:'【天气】';}});plugCall('weather-board','getRows',{}).then(function(j){rows=Array.isArray(j)?j:[];render();});
};
// 网易云歌词
window.__plgset_netease_lyrics=function(p,body){
  body.innerHTML='<div class="sub" style="margin:0 0 6px">'+tr('nlTitle')+'</div>'
    +'<div class="row" style="gap:8px;flex-wrap:wrap"><label class="sub"><input type="number" class="nlUpdate" value="4" style="width:56px"> '+tr('nlUpdateSec')+'</label><label class="sub"><input type="number" class="nlPrio" value="35" style="width:56px"> '+tr('nlPriority')+'</label><label class="sub"><input type="number" class="nlPort" value="9234" style="width:64px"> '+tr('nlCdpPort')+'</label></div>'
    +'<div class="row" style="gap:8px;flex-wrap:wrap;margin:6px 0"><label class="sub"><input type="checkbox" class="nlTrans" checked> '+tr('nlTrans')+'</label><label class="sub" title="'+tr('nlOtherTitle')+'"><input type="checkbox" class="nlOther"> '+tr('nlOther')+'</label><label class="sub"><input type="checkbox" class="nlRhythm"> '+tr('nlRhythm')+'</label><label class="sub"><input type="checkbox" class="nlTitle" checked> '+tr('nlTitleTop')+'</label></div>'
    +'<div class="sub">'+tr('nlExePath')+'</div><input type="text" class="nlExe" style="width:100%">'
    +'<div class="sub" style="margin:8px 0">'+tr('nlExeHint')+'</div>'
    +'<div class="row" style="margin-top:8px"><button class="small" data-nlsave>'+tr('btnSave')+'</button><button class="small gray" data-nltest>'+tr('btnTest')+'</button><button class="small gray" data-nlcdp>'+tr('nlCdpRestart')+'</button><span class="sub" data-nlmsg></span></div>';
  var msg=body.querySelector('[data-nlmsg]');
  function collect(){return {updateSec:Number(body.querySelector('.nlUpdate').value)||4,showTranslation:body.querySelector('.nlTrans').checked,allowOtherPlayers:body.querySelector('.nlOther').checked,rhythmMode:body.querySelector('.nlRhythm').checked,showTitle:body.querySelector('.nlTitle').checked,priority:Number(body.querySelector('.nlPrio').value)||35,cdpPort:Number(body.querySelector('.nlPort').value)||9234,cloudExe:body.querySelector('.nlExe').value.trim()};}
  body.querySelector('[data-nlsave]').onclick=function(){plugCall('netease-lyrics','saveConfig',collect()).then(function(j){msg.textContent=j&&j.ok?tr('wxSaved'):tr('failed')+': '+(j&&j.error||'');});};
  body.querySelector('[data-nltest]').onclick=function(){plugCall('netease-lyrics','testNow',{}).then(function(j){msg.textContent=j&&j.ok?(tr('wxSent').replace('{text}',j.text)):tr('wxTestFail');});};
  body.querySelector('[data-nlcdp]').onclick=function(){if(!confirm(tr('nlRestartConfirm')))return;plugCall('netease-lyrics','launchCdp',{}).then(function(j){msg.textContent=j&&j.ok?(j.note||tr('nlSuccess')):tr('failed')+': '+(j&&j.error||'');});};
  plugCall('netease-lyrics','status',{}).then(function(j){if(j&&j.cfg){var c=j.cfg;body.querySelector('.nlUpdate').value=c.updateSec||4;body.querySelector('.nlPrio').value=c.priority||35;body.querySelector('.nlPort').value=c.cdpPort||9234;body.querySelector('.nlExe').value=c.cloudExe||'';body.querySelector('.nlTrans').checked=c.showTranslation!==false;body.querySelector('.nlOther').checked=!!c.allowOtherPlayers;body.querySelector('.nlRhythm').checked=!!c.rhythmMode;body.querySelector('.nlTitle').checked=c.showTitle!==false;}});
};

// 品牌选择: 变更即保存 + 回显已保存值
if($('brandSel'))$('brandSel').onchange=function(){try{fetch('/api/config',{method:'POST',body:JSON.stringify({branding:this.value})});}catch(e){apiFail('#brandSel',e);}};
(async function(){try{var _c=await (await fetch('/api/config')).json();var _bs=$('brandSel');if(_bs)_bs.value=_c.branding||'auto';}catch(e){apiFail('#brandSel',e);}})();

// 新手引导(M-20260911-29): 旧版首访自动弹一次并可勾选"不再自动"(localStorage vrcbGuideDone), 移植时整块丢失。
function guideShow(){var ov=$('guideOverlay');if(ov)ov.hidden=false;}
function guideHide(){var ov=$('guideOverlay');if(ov)ov.hidden=true;try{var no=$('guideNoAuto');if(no&&no.checked)localStorage.setItem('vrcbGuideDone','1');else localStorage.removeItem('vrcbGuideDone');}catch(e){}}
(function(){var ov=$('guideOverlay');if(!ov)return;var done=false;try{done=localStorage.getItem('vrcbGuideDone')==='1';}catch(e){}
  var no=$('guideNoAuto');if(no){try{no.checked=done;}catch(e){}}
  var b=$('guideOk');if(b)b.onclick=guideHide;
  var gb=$('guideBtn');if(gb)gb.onclick=guideShow;
  if(!done)setTimeout(guideShow,700);
})();

// 截图区域信息(M-20260911-35): 旧版 capInfo 显示当前模式与自定义区域坐标, 区域没设置也在这里提示
function capInfoShow(){fetch('/api/config').then(function(r){return r.json();}).then(function(c){var cap=((c.ocrtl||{}).capture)||{};var el=$('capInfo');if(!el)return;var md=cap.mode||'window';var key=md==='region'?'capModeReg':(md==='screen'?'capModeScr':'capModeWin');var s=tr(key);if(md==='region'){var rg=cap.region||{};s+=' '+(rg.w>0?((rg.x||0)+','+(rg.y||0)+' '+(rg.w||0)+'x'+(rg.h||0)):tr('capNoRegion'));}el.textContent=s;}).catch(function(e){apiFail('#capInfo',e);});}
capInfoShow();
// 插件面板关闭(M-20260911-40): 关闭时把 iframe 置空, 避免残留页面在后台继续跑
// 面板关闭(2026-09-25 复核后保留): 事实是**容器就在 index.html 里**(#plgPanelOverlay + 沙箱 iframe #plgPanelFrame),
// 缺的是 `GET /api/plugins/panel` 的**HTML 渲染壳与 api 桥**(现在只回 JSON, iframe 里只会看到一段 JSON),
// 所以"打开页面"按钮已摘除、只留一行说明; 但关闭按钮仍然要有反应 —— 万一面板被别的方式打开, 用户得能关掉它。
(function(){var c=$('plgPanelClose');if(!c)return;c.onclick=function(){var ov=$('plgPanelOverlay'),fr=$('plgPanelFrame');if(ov)ov.hidden=true;if(fr)fr.src='about:blank';};})();

// init

pollStatus();setInterval(pollStatus,5000);
loadPages();loadPlugins();renderEnv();loadTrans();loadLogs();
// ===== 插件市场(1.4.0 MVP, M-20260911-51): 目录 / 分级标记 / 安装(sha256) / 更新提示 / 吊销 =====
// 设计口径: 列表来自 /api/market(服务端已做白名单与哈希校验), 前端只负责呈现与点按钮; 安装仍会触发既有的红窗授权
var _mkt=null,_mktBusy=false;
function mktTierKey(t){return t==='official'?'mktTierOfficial':(t==='reviewed'?'mktTierReviewed':(t==='local'?'mktTierLocal':(t==='experimental'?'mktTierExperimental':'')));}
function mktTierColor(t){return t==='official'?'#3ddc84':(t==='reviewed'?'#7dd3fc':(t==='local'?'#8b98a8':'#f0b429'));}
function mktBadge(t){var k=mktTierKey(t);if(!k)return '';var c=mktTierColor(t);return '<span style="font-size:11px;border:1px solid '+c+'66;color:'+c+';border-radius:6px;padding:1px 6px;margin-left:6px;white-space:nowrap">'+esc(tr(k))+'</span>';}
function mktRow(it){
  var d=document.createElement('div');d.className='edrow';d.style.alignItems='flex-start';
  var right;
  if(it.revoked)right='<span style="color:var(--err);font-size:12px">'+esc(tr('mktRevoked'))+'</span>';
  else if(it.installable===false)right='<span class="sub" style="font-size:12px;color:var(--warn)">'+esc(tr('mktNeedApp').replace('{v}',String(it.minApp||'?')))+'</span>';   // 2026-09-25: 低于最低程序版本 -> 不给安装按钮
  else if(!it.installed)right='<button class="small pri" data-mkt="1" data-id="'+esc(it.id)+'">'+esc(tr('mktInstall'))+'</button>';
  else if(it.updateAvailable)right='<button class="small pri" data-mkt="1" data-id="'+esc(it.id)+'">'+esc(tr('mktUpdate'))+' '+esc(it.version)+'</button>';
  else right='<span class="sub" style="font-size:12px">'+esc(tr('mktInstalled'))+(it.installedApproved?'':(' · '+esc(tr('mktNeedApproval'))))+'</span>';
  var meta=esc(it.id)+(it.author&&it.author.name?(' · '+esc(it.author.name)):'')+(it.installed&&it.installedVersion?(' · '+esc(tr('mktLocalVer'))+' '+esc(it.installedVersion)):'')+(it.version?(' · '+esc(tr('mktLatest'))+' '+esc(it.version)):'');
  d.innerHTML='<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600">'+esc(it.name)+mktBadge(it.tier)+'</div><div class="sub" style="font-size:12px;margin-top:2px;overflow-wrap:anywhere">'+meta+'</div>'+(it.summary?('<div class="sub" style="font-size:12px;margin-top:2px;overflow-wrap:anywhere">'+esc(fl(it.summary))+'</div>'):'')+(it.revokeReason?('<div class="sub" style="font-size:12px;color:var(--err);margin-top:2px">'+esc(it.revokeReason)+'</div>'):'')+'</div><div style="flex:none;display:flex;gap:6px;align-items:center">'+right+'</div>';
  return d;
}
function renderMarket(){
  var el=$('mktList');if(!el)return;el.innerHTML='';
  var meta=$('mktMeta'),noteEl=$('mktNote');
  if(!_mkt){if(noteEl)noteEl.textContent=tr('mktLoading');return;}
  var items=_mkt.items||[];
  if(meta)meta.textContent=tr('mktSource')+': '+(_mkt.source?(String(_mkt.source).indexOf('jsdelivr')>=0?'jsDelivr':(String(_mkt.source).indexOf('raw.githubusercontent')>=0?'GitHub raw':tr('mktSourceCustom'))):tr('mktNoSource'))+(items.length?(' · '+items.length):'');
  if(noteEl){var p=(_mkt.problems||[]).slice(0,2);noteEl.textContent=p.length?(tr('mktProblems')+': '+p.join(' / ')):'';noteEl.style.color=p.length?'var(--warn)':'';}
  items.forEach(function(it){el.appendChild(mktRow(it));});
  if(!items.length){var e=document.createElement('div');e.className='sub';e.style.fontSize='12px';e.style.marginTop='6px';e.textContent=tr('mktNoItems');el.appendChild(e);}
  el.querySelectorAll('button[data-mkt]').forEach(function(b){b.onclick=function(){mktInstall(b.dataset.id,b);};});
}
async function loadMarket(force){
  if(_mktBusy)return;_mktBusy=true;
  var noteEl=$('mktNote');if(noteEl)noteEl.textContent=tr('mktLoading');
  try{if(force)await fetch('/api/market/refresh',{method:'POST',body:'{}'});_mkt=await (await fetch('/api/market')).json();}
  catch(e){_mkt={items:[],problems:[String((e&&e.message)||e)]};}
  _mktBusy=false;renderMarket();
}
async function mktInstall(id,btn){
  if(btn){btn.disabled=true;btn.textContent=tr('mktInstalling');}
  try{var r=await fetch('/api/market/install',{method:'POST',body:JSON.stringify({id:id})});var j=await r.json();
    if(j&&j.ok){note(tr('mktInstallOk')+' '+id+' @'+j.version);if(typeof loadPlugins==='function')loadPlugins();}
    else note(tr('mktInstallFail')+': '+((j&&j.error)||r.status),'warn');}
  catch(e){note(tr('mktInstallFail')+': '+((e&&e.message)||e),'warn');}
  _mkt=null;loadMarket(false);
}
if($('mktRefresh'))$('mktRefresh').onclick=function(){loadMarket(true);};
// tr() 由 app-security.js 提供(它在本文件之后加载), 所以首屏不能同步调用 —— 延后一拍, 与既有启动动画同一套路
if($('mktList'))setTimeout(function(){loadMarket(false);},0);
// ===== "点了哪张卡片"(M-20260911-55): 用户反馈按钮点完分不清是哪张卡响应了 =====
// 委托一个监听: 点到卡片里的按钮/开关时, 给它最近的那张卡(插件卡 > 列表行 > 开关行 > 卡片)加 .act;
// 下一次点到别处时自动换过去 —— 只加一个 class, 不碰任何既有逻辑。
(function () {
  if (!document.addEventListener) return;
  var last = null;
  document.addEventListener('click', function (ev) {
    var el = ev.target;
    if (!el || !el.closest) return;
    var hit = el.closest('button') || el.closest('.sw');
    if (!hit) return;
    var box = hit.closest('.plgcard') || hit.closest('.edrow') || hit.closest('.frow') || hit.closest('.card');
    if (!box) return;
    if (last && last !== box) { try { last.classList.remove('act'); } catch (e) {} }
    try { box.classList.add('act'); } catch (e) {}
    last = box;
  }, true);
})();
// 页头地址显示真实值(M-20260911-57): 原先是写死的 http://127.0.0.1:19190/ —— 端口回退后就不对了
(function(){var u=document.getElementById('hdrUrl');if(u&&location&&location.origin)u.textContent=location.origin+'/';
  // GitHub 入口: target/rel 用 JS 兜底(桌面壳只放行 https 且走系统浏览器打开; 新标签是必须的, 否则会被导航守卫拦下)
  var g=document.getElementById('ghRepo');if(g){g.setAttribute('target','_blank');g.setAttribute('rel','noopener noreferrer');}})();

// ===== 键盘页(网页版输入法, F-20260925-02 过渡链路): 字母 -> 拼音 -> 候选 -> 发送 =====
// 为什么先做网页版: 原生覆盖层的瞄准还差一次校准, 先用这条链路把"能打中文"跑通并验 UX。
(function(){
  var cur={py:'',text:'',digits:''};
  // 打字直接写进上面的聊天框(F-20260929-03 收尾: 去掉重复输入框)
  function kbdInsert(s){
    var box=$('box');
    if(!box){ return; }
    try {
      var a=box.selectionStart, b=box.selectionEnd;
      if(typeof a==='number' && typeof b==='number'){
        box.setRangeText(s, a, b, 'end');
      } else { box.value = (box.value||'') + s; }
    } catch(e){ box.value = (box.value||'') + s; }
    box.focus();
  }
  function kbdPaint(){
    if($('kbdPinyin'))$('kbdPinyin').textContent=(cur.py||cur.digits||'');
  }
  function kbdPageSize(){ return (typeof window.KBD_PAGE_SIZE === 'number' && window.KBD_PAGE_SIZE >= 5 && window.KBD_PAGE_SIZE <= 12) ? window.KBD_PAGE_SIZE : 9; }   // 候选条(F-20260929-03 切片 4): 一页 9 个 + 翻页 + 数字键直选
  function kbdPick(i){
    var c = cur.list && cur.list[i]; if(!c) return;
    kbdInsert(c.w); cur.py = ''; cur.digits = ''; cur.page = 0;
    kbdPaint(); kbdCands();
    fetch('/api/pinyin/learn',{method:'POST',body:JSON.stringify({word:c.w})}).catch(function(){});
  }
  function kbdRenderCands(){
    var el=$('kbdCands'); if(!el) return;
    el.innerHTML='';
    var list=cur.list||[];
    if(!list.length){ el.innerHTML='<span class="sub">'+tr('kbdNoCand')+'</span>'; return; }
    var pages=Math.max(1, Math.ceil(list.length/kbdPageSize()));
    if(cur.page>=pages) cur.page=pages-1;
    var from=cur.page*kbdPageSize(), slice=list.slice(from, from+kbdPageSize());
    var row=document.createElement('div'); row.style.cssText='display:flex;gap:6px;flex-wrap:wrap';
    slice.forEach(function(c, k){
      var b=document.createElement('button'); b.className='small';
      b.textContent=(k+1)+'. '+c.w;
      b.onclick=function(){ kbdPick(from+k); };
      row.appendChild(b);
    });
    el.appendChild(row);
    if(pages>1){
      var pr=document.createElement('div'); pr.style.cssText='display:flex;gap:6px;align-items:center;margin-top:6px';
      var prev=document.createElement('button'); prev.className='small gray'; prev.textContent='\u2039';
      prev.disabled=(cur.page===0); prev.onclick=function(){ if(cur.page>0){cur.page--; kbdRenderCands();} };
      var info=document.createElement('span'); info.className='sub'; info.style.fontSize='12px';
      info.textContent=tr('kbdPage').replace('{a}', cur.page+1).replace('{b}', pages);
      var next=document.createElement('button'); next.className='small gray'; next.textContent='\u203a';
      next.disabled=(cur.page>=pages-1); next.onclick=function(){ if(cur.page<pages-1){cur.page++; kbdRenderCands();} };
      pr.appendChild(prev); pr.appendChild(info); pr.appendChild(next);
      el.appendChild(pr);
    }
  }
  var kbdTimer=null, kbdSeq=0;
  function kbdCands(){
    var el=$('kbdCands'); if(!el) return;
    if(!cur.py && !cur.digits){ cur.list=[]; cur.page=0; el.innerHTML=''; if(kbdTimer){clearTimeout(kbdTimer);kbdTimer=null;} return; }
    // 防抖 70ms(F-20260929-03 手感修复): 打字是连击, 不防抖则每个字母都发一次请求,
    // 而长串的整句查询首帧可能要一两百毫秒(实测 9 音节 ~190ms, 6 音节 ~400ms)。
    // 只保留最后一次请求, 并用序号丢弃过期响应。
    if(kbdTimer) clearTimeout(kbdTimer);
    var seq=++kbdSeq;
    kbdTimer=setTimeout(function(){
      kbdTimer=null;
      // 缓冲区里有拼音走全拼; 只有数字就走九键(同一个界面里两套输入互不干扰)
      var keys=cur.py||cur.digits||'';
      var lc=(window.__lang?window.__lang():'zh-CN');   // 界面语言 -> 繁体候选(F-20260929-05)
      fetch('/api/pinyin?keys='+encodeURIComponent(keys)+(cur.py?'':'&t9=1')+'&lang='+encodeURIComponent(lc)+'&n=20').then(function(r){return r.json();}).then(function(j){
        if(seq!==kbdSeq) return;          // 已经又打了新字母, 这份结果作废
        cur.list=(j&&j.candidates)||[];
        cur.page=0;
        kbdRenderCands();
      }).catch(function(){ if(seq!==kbdSeq) return; cur.list=[]; kbdRenderCands(); });
    }, 70);
  }
  function kbdKey(ch){
    if(/^[a-z]$/.test(ch)){ if(cur.py.length<24){ cur.py+=ch; cur.digits=''; cur.page=0; } }
    else if(ch==='back'){ if(cur.py){ cur.py=cur.py.slice(0,-1); cur.page=0; } else if(cur.digits){ cur.digits=cur.digits.slice(0,-1); cur.page=0; } else { var bx=$("box"); if(bx){ bx.value=(bx.value||"").slice(0,-1); bx.focus(); } } }
    else if(ch==='space'){
      // 正在打字时空格 = 选第一个候选(输入法惯例); 没在打字才是真的空格
      if((cur.py||cur.digits) && (cur.list||[]).length){ kbdPick(cur.page*kbdPageSize()); return; }
      kbdInsert(" "); cur.py="";
    }
    else if(/^[1-9]$/.test(ch)){
      // 九键模式: 屏幕上的数字键是"打字"(数字进 digits); 26 键模式: 数字键是"选第 N 个候选"
      if(window.KBD_LAYOUT==='9' && !cur.py){ if((cur.digits||'').length<24) cur.digits=(cur.digits||'')+ch; cur.page=0; }
      else if((cur.py||cur.digits) && (cur.list||[]).length){ kbdPick(cur.page*kbdPageSize() + (parseInt(ch,10)-1)); return; }
    }
    else if(ch==='page-' || ch==='page+'){
      var pages=Math.max(1, Math.ceil(((cur.list||[]).length)/kbdPageSize()));
      cur.page=Math.min(pages-1, Math.max(0, cur.page + (ch==='page+'?1:-1)));
      kbdRenderCands(); return;
    }
    else if(ch==='clear'){ var bx2=$("box"); if(bx2){ bx2.value=""; bx2.focus(); } cur.py=""; cur.digits=""; cur.page=0; }
    kbdPaint(); kbdCands();
  }
  function kbdBuild(){
    var host=$('kbdKeys'); if(!host) return;
    host.innerHTML='';   // 重建前先清空(切换大写时要重建, 否则会重复叠加)
    // 数字行(用户要求): 26 键也带一排小键盘数字 —— 数字键是"打字", 与字母一致
    var num=document.createElement('div'); num.style.cssText='display:flex;gap:8px';
    '1234567890'.split('').forEach(function(c){
      var b=document.createElement('button'); b.textContent=c;
      b.style.cssText='width:50px;height:50px;font-size:18px';
      b.onclick=function(){ kbdDigit(c); };   // 有候选时优先选候选(用户要求), 否则当普通数字打进去
      num.appendChild(b);
    });
    host.appendChild(num);
    var rows=['qwertyuiop','asdfghjkl','zxcvbnm'];
    rows.forEach(function(row, ri){
      var d=document.createElement('div'); d.style.cssText='display:flex;gap:8px;align-items:center';
      var mk=function(txt,fn,gap){
        var b=document.createElement('button'); b.textContent=txt;
        b.style.cssText='width:50px;height:50px;font-size:18px'+(gap?';margin-left:12px':'');
        b.onclick=fn;
        return b;
      };
      // ZXC 行(用户要求): 左边加"大写", 右边加"中英切换", 与字母隔开一格
      if(ri===2){ var capsBtn=mk('\u21e7', function(){ window.KBD_CAPS=!window.KBD_CAPS; kbdBuild(); kbdPaintModes(); }, false); capsBtn.className='kbd-caps'; d.appendChild(capsBtn); }
      row.split('').forEach(function(c){
        d.appendChild(mk(window.KBD_CAPS ? c.toUpperCase() : c.toLowerCase(), function(){ kbdLetter(c); }, false));   // 键面跟着大小写状态变
      });
      if(ri===2){
        var cnBtn=mk(window.KBD_CN ? tr('kbdCnOn') : tr('kbdCnOff'), function(){ kbdCnSet(!window.KBD_CN); }, true);
        cnBtn.className='kbd-cn';
        d.appendChild(cnBtn);
      }
      host.appendChild(d);
    });
  }
  function kbdSend(){
    // 与聊天框共用同一个发送按钮(F-20260929-03 收尾: 两个输入框合并后, 发送也只留一条路)
    var btn=$('send'); if(btn){ btn.click(); if($('kbdStatus'))$('kbdStatus').textContent=tr('kbdSent'); return; }
    if($('kbdStatus'))$('kbdStatus').textContent=tr('kbdErr');
  }

(function(){
  var LAYOUT_KEY='kbdLayout';
  function readLayout(){ try { return localStorage.getItem(LAYOUT_KEY)==='9' ? '9' : '26'; } catch(e){ return '26'; } }
  window.KBD_LAYOUT=readLayout();
  var PAD9=[
    {d:'1',s:'，'}, {d:'2',s:'abc'}, {d:'3',s:'def'},
    {d:'4',s:'ghi'}, {d:'5',s:'jkl'}, {d:'6',s:'mno'},
    {d:'7',s:'pqrs'}, {d:'8',s:'tuv'}, {d:'9',s:'wxyz'},
    {d:'*',s:'。'}, {d:'0',k:'kbdSpaceMark'}, {d:'#',k:'kbdModeKey'}
  ];
  function padKey(d){
    // 用户定的版式(F-20260929-04 微调): * = 句号, # = 数字/拼音切换, 0 = 空格(放中间)
    // # 永远当切换键(否则切进数字态就出不来); 数字态下除 # 以外的键一律**直接上屏**——
    // 修 2026-10-05 用户实测: 数字态下按 0 还是打空格(0/1/* 之前被无条件当成空格/标点)。
    if(d==='#'){ window.KBD_NUM=!window.KBD_NUM; buildPad(); return; }
    if(window.KBD_LAYOUT==='9' && window.KBD_NUM){ kbdInsert(d); return; }
    if(d==='*'){ kbdInsert('。'); return; }
    if(d==='0'){ kbdKey('space'); return; }
    if(d==='1'){ kbdInsert('，'); return; }
    if(window.KBD_LAYOUT==='9' && !window.KBD_NUM){                // 拼音态: 数字进九键缓冲(查候选)
      if((cur.digits||'').length<24) cur.digits=(cur.digits||'')+d;
      cur.page=0; kbdPaint(); kbdCands();
    }
    else { kbdInsert(d); }                                        // 数字态: 数字当普通字符打进去
  }
  function buildPad(){
    var box=$('kbdKeys9'); if(!box) return;
    box.innerHTML='';
    PAD9.forEach(function(k){
      var b=document.createElement('button');
      b.className='k9';
      var mark = k.k ? tr(k.k==='kbdModeKey' ? (window.KBD_NUM ? 'kbdModeNumOn' : 'kbdModePyOn') : k.k) : (k.s || '');
      b.innerHTML='<b>'+k.d+'</b>'+(mark?('<i>'+mark+'</i>'):'');
      if(k.d==='#') b.style.borderColor='var(--accent)';
      b.onclick=function(){ padKey(k.d); };
      box.appendChild(b);
    });
  }
  function applyLayout(){
    var nine=(window.KBD_LAYOUT==='9');
    if($('kbdKeys'))$('kbdKeys').style.display=nine?'none':'flex';
    if($('kbdKeys9'))$('kbdKeys9').style.display=nine?'grid':'none';
    if($('kbdModeRow9'))$('kbdModeRow9').style.display=nine?'block':'none';
    if(window.__dsel && $('kbdLayout')) __dsel.set('kbdLayout', nine?'9':'26');
    if(typeof window.__kbdRefresh==='function') window.__kbdRefresh();
  }
  buildPad();
  (function(){ var r=$('kbdModeRow9'); if(r && !r.firstChild){ r.appendChild(kbdModeKeys()); } })();
  if(window.__dsel && $('kbdLayout')){
    __dsel.mount('kbdLayout',{ options:[{value:'26',labelKey:'kbdLayout26'},{value:'9',labelKey:'kbdLayout9'}], value:window.KBD_LAYOUT, width:110 });
    __dsel.onChange('kbdLayout',function(){
      window.KBD_LAYOUT = __dsel.get('kbdLayout')==='9' ? '9' : '26';
      try { localStorage.setItem(LAYOUT_KEY, window.KBD_LAYOUT); } catch(e){}
      kbdKey('clear');
      applyLayout();
    });
  }
  applyLayout();
  kbdPaintModes();
})();

  // ===== 中英切换 + 大写(F-20260929-05): 与界面语言联动 =====
  window.KBD_CN = (function(){
    try { var v=localStorage.getItem('kbdCn'); if(v==='1') return true; if(v==='0') return false; } catch(e){}
    var lc=(window.__lang?window.__lang():'zh-CN');
    return String(lc).toLowerCase().indexOf('zh')===0;   // 界面英文 -> 默认不调用中文输入法
  })();
  window.KBD_CAPS = false;
  function kbdCnSet(on){ window.KBD_CN=!!on; try{ localStorage.setItem('kbdCn', on?'1':'0'); }catch(e){} kbdPaintModes(); }
  // 用**类名**而不是 id: 大写/中英两个键在 26 键和九键里各有一份(之前只更新了九键那份, 26 键那个按了没反应)
  function kbdPaintModes(){
    var on=window.KBD_CAPS, cn=window.KBD_CN;
    Array.prototype.forEach.call(document.querySelectorAll('.kbd-caps'), function(b){
      b.textContent = '\u21e7' + (on ? (' ' + tr('kbdCapsOn')) : '');   // 开着时键面上直接写"大写"
      b.style.borderColor = on ? 'var(--accent)' : '';
      b.style.background = on ? 'var(--accent)' : '';
      b.style.color = on ? '#0b1020' : '';
      b.style.minWidth = on ? '104px' : '56px';
    });
    Array.prototype.forEach.call(document.querySelectorAll('.kbd-cn'), function(b){
      b.textContent = cn ? tr('kbdCnOn') : tr('kbdCnOff');
      b.style.borderColor = cn ? 'var(--accent)' : '';
    });
  }
  // 数字键(26 键那一排 / 物理键盘): **正在打拼音且有候选时, 数字=选第 N 个候选**; 否则才是打数字
  // (九键的九宫格不受影响 —— 那里的数字是输入本身, 选词靠点候选)
  function kbdDigit(d){
    var n = parseInt(d, 10);
    if(!isNaN(n) && n >= 1 && (cur.py || cur.digits) && (cur.list || []).length){
      var gi = cur.page * kbdPageSize() + (n - 1);
      if(cur.list[gi]){ kbdPick(gi); return; }
    }
    kbdInsert(d);
  }
  function kbdLetter(ch){
    // 物理键盘按住 Shift 时 ev.key 本身就是大写 -> 保留大写, 不要再被 KBD_CAPS 压回小写
    var raw = String(ch);
    var s = (window.KBD_CAPS || (raw >= 'A' && raw <= 'Z')) ? raw.toUpperCase() : raw.toLowerCase();
    if(!window.KBD_CN){ kbdInsert(s); return; }            // 英文态: 直接上屏, 不走中文候选
    if(window.KBD_CAPS){ kbdInsert(s); return; }           // 大写字母也不是拼音, 同样直接上屏
    kbdKey(s);
  }
  function kbdModeKeys(){
    var r=document.createElement('div'); r.style.cssText='display:flex;gap:8px;margin-top:8px;justify-content:center';
    var c=document.createElement('button'); c.className='small gray kbd-cn'; c.style.minWidth='64px';
    c.onclick=function(){ kbdCnSet(!window.KBD_CN); };
    var s=document.createElement('button'); s.className='small gray kbd-caps'; s.style.minWidth='56px';
    s.onclick=function(){ window.KBD_CAPS=!window.KBD_CAPS; kbdBuild(); kbdPaintModes(); };   // 重建键盘: 字母跟着变大写
    r.appendChild(s); r.appendChild(c);
    return r;
  }
  window.__kbdRefresh = function(){ kbdCands(); };
  function kbdInit(){
    kbdBuild(); kbdPaint();
    if($('kbdBack'))$('kbdBack').onclick=function(){kbdKey('back');};
    if($('kbdSpace'))$('kbdSpace').onclick=function(){kbdKey('space');};
    if($('kbdClear'))$('kbdClear').onclick=function(){kbdKey('clear');};
    if($('kbdSend'))$('kbdSend').onclick=kbdSend;
    // 物理键盘也能打(桌面/浏览器里测试用): 只在键盘页可见时接管
    document.addEventListener('keydown',function(ev){
      var p=document.getElementById('tab-kbd');
      if(!p||p.hidden) return;
      var tag=(ev.target&&ev.target.tagName)||'';
      // 焦点在聊天框里也要接管字母(否则浏览器会直接把拉丁字母塞进去, 中文输入就被绕过了);
      // 其它输入框/文本域一律不打扰。
      if((tag==='INPUT'||tag==='TEXTAREA') && (!ev.target || ev.target.id!=='box')) return;
      if(ev.key==='Enter'){ kbdSend(); ev.preventDefault(); return; }
      if(ev.key==='Backspace'){ kbdKey('back'); ev.preventDefault(); return; }
      if(ev.key===' '){ kbdKey('space'); ev.preventDefault(); return; }
      if(/^[1-9]$/.test(ev.key)){ kbdDigit(ev.key); ev.preventDefault(); return; }
      if(ev.key==='-'||ev.key==='PageUp'){ kbdKey('page-'); ev.preventDefault(); return; }
      if(ev.key==='='||ev.key==='PageDown'){ kbdKey('page+'); ev.preventDefault(); return; }
      if(/^[a-zA-Z]$/.test(ev.key)){ kbdLetter(ev.key); ev.preventDefault(); return; }
    });
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',kbdInit); else kbdInit();
})();


// ===== 动作播放页(F-20260929-01 路线 B): VMD -> 虚拟追踪器(VMT) =====
// 为什么放在控制台: 用户自己点"开始/停止/定住", 不用每次叫我起脚本。
(function(){
  var poll=null;
  function dancePaint(st){
    var el=$('danceStatus'); if(!el) return;
    if(!st){ el.textContent=tr('danceUnavailable'); return; }
    var s=tr('dancePlaying')+': '+(st.playing?tr('danceYes'):tr('danceNo'));
    s+='   |   '+tr('danceSent')+': '+(st.sent||0);
    if(st.current) s+='   |   '+tr('danceFileLabel')+': '+st.current;
    if(st.durationSec) s+='   |   '+tr('danceLen')+': '+Math.round(st.durationSec)+'s';
    s+='   |   '+tr('danceTarget')+': '+st.host+':'+st.port+'  '+st.hz+'Hz  '+(st.trackers||11)+tr('dancePoints');
    if(st.error) s+='   |   '+tr('danceErr')+': '+st.error;
    el.textContent=s;
  }
  var danceSig='';
  function danceFill(st){
    if(!st||!st.files) return;
    // 列表没变就不重建: 页面每 3 秒轮询一次状态, 每次都重建会动 DOM(下拉组件已就地更新, 这里是第二道保险)
    var sig=st.files.map(function(f){return f.file+':'+f.size;}).join('|');
    if(sig===danceSig) return;
    danceSig=sig;
    var cur=(window.__dsel?window.__dsel.get('danceFile'):null)||'';
    var opts=st.files.map(function(f){ return { value:f.file, label:f.file+'  ('+Math.round(f.durationSec)+'s / '+f.bones+tr('danceBones')+' / '+Math.round(f.size/1024)+'KB)' }; });
    if(window.__dsel){
      window.__dsel.mount('danceFile',{ options:opts, value:cur||(opts[0]&&opts[0].value)||'' });
    }
  }
  function danceLoad(){
    fetch('/api/mocap').then(function(r){return r.json();}).then(function(st){
      dancePaint(st); danceFill(st);
    }).catch(function(){ dancePaint(null); });
  }
  function dancePost(body,msgKey){
    fetch('/api/mocap',{method:'POST',body:JSON.stringify(body)}).then(function(r){return r.json();}).then(function(r){
      var el=$('danceStatus');
      if(el&&r&&!r.ok) el.textContent=tr('danceErr')+': '+(r.error||'');
      danceLoad();
    }).catch(function(){ var el=$('danceStatus'); if(el) el.textContent=tr('danceErr'); });
  }
  function danceInit(){
    if(!$('danceFile')) return;
    $('danceRefresh').onclick=danceLoad;
    $('danceStart').onclick=function(){ dancePost({action:'start',file:(window.__dsel?window.__dsel.get('danceFile'):'')},'danceStart'); };
    $('danceStop').onclick=function(){ dancePost({action:'stop'},'danceStop'); };
    $('danceHold').onclick=function(){ dancePost({action:'hold',sec:0,file:(window.__dsel?window.__dsel.get('danceFile'):'')},'danceHold'); };
    danceLoad();
    if(poll) clearInterval(poll);
    poll=setInterval(function(){
      var p=document.getElementById('tab-dance');
      if(p&&!p.hidden) danceLoad();
    },3000);
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',danceInit); else danceInit();
})();

// ===== 实验性功能门控(2026-09-29): 动作系统 / 听写 默认折叠, 由设置里的开关决定是否显示 =====
(function(){
  function applyExp(on){
    var tab=document.querySelector('.tab[data-tab="dance"]');
    var panel=document.getElementById('tab-dance');
    if(tab) tab.style.display=on?'':'none';
    if(panel&&!on) panel.hidden=true;
    // 高级设置里的"识别层"(听写)两行
    var e=document.getElementById('trigAsrEngine'), m=document.getElementById('trigAsrMine');
    [e,m].forEach(function(el){ if(!el) return; var r=el.closest?el.closest('.row'):null; if(r) r.style.display=on?'':'none'; });
  }
  var box=document.getElementById('advExperimental');
  function save(on){
    fetch('/api/config',{method:'POST',body:JSON.stringify({ui:{experimental:on}})}).catch(function(){});
  }
  function load(){
    fetch('/api/config').then(function(r){return r.json();}).then(function(c){
      var on=!!(c&&c.ui&&c.ui.experimental);
      if(box) box.checked=on;
      applyExp(on);
    }).catch(function(){ applyExp(false); });
  }
  if(box) box.onchange=function(){
    applyExp(box.checked); save(box.checked);
    // F-20261014-01: 实验插件按开关**即时**显隐 —— 过滤在 /api/plugins 里做, 这里重新拉一次列表即可,
    // 免得用户还要手动刷新页面(2026-10-14 用户要求"加上立刻生效")。
    try { if (typeof loadPlugins === 'function') loadPlugins(); } catch (e) {}
  };
  load();
})();

// ===== 常用页"功能开关"编辑: 选哪些插件/数据源出现在快捷开关里 =====
(function(){
  var hidden=[]; var editing=false;
  function rows(){ return Array.prototype.slice.call(document.querySelectorAll('#tab-dash .frow')); }
  function keyOf(row){ var sw=row.querySelector('.sw'); if(!sw) return null; return sw.getAttribute('data-plg')?'plg:'+sw.getAttribute('data-plg'):(sw.getAttribute('data-src')?'src:'+sw.getAttribute('data-src'):null); }
  function paint(){
    rows().forEach(function(row){
      var k=keyOf(row); if(!k) return;
      row.style.display=(!editing&&hidden.indexOf(k)>=0)?'none':'';
      var cb=row.querySelector('.swpick');
      if(editing&&!cb){
        cb=document.createElement('input'); cb.type='checkbox'; cb.className='swpick';
        cb.style.marginRight='6px'; cb.checked=hidden.indexOf(k)<0;
        cb.onchange=function(){ var i=hidden.indexOf(k); if(cb.checked){ if(i>=0) hidden.splice(i,1); } else if(i<0) hidden.push(k); };
        row.insertBefore(cb,row.firstChild);
      } else if(!editing&&cb){ cb.remove(); }
    });
    // 2026-10-05 修(用户实测: 勾了「B站直播互动」保存后不显示):
    // 快捷开关的行是**硬编码在 index.html 里的 8 行**, 而数据源/插件实际有 13 项 ->
    // 没被硬编码的项(直播互动、区域 OCR、测试插件…)勾了也没有对应行。这里把"未被隐藏但缺行"的补出来。
    if(!editing){
      // 2026-10-05 修(用户: 「插件功能的放到插件那一列里, 然后这个 ocregion 又是啥?」):
      //   ① 之前补的行都塞到容器末尾 -> 全跑到左边那列了; 卡片其实分 .fgroup 两组(数据源/插件), 要各自补到本组里;
      //   ② 数据源的名字要走现成的 i18n 映射 NM(id) / DSC(id)(app.js 里本来就有), 否则会显示成 ocregion 这种 id。
      var grid=document.querySelector('#tab-dash .funcgrid');
      var groups=grid?grid.querySelectorAll('.fgroup'):null;
      var srcGroup=groups&&groups[0], plgGroup=groups&&groups[1];
      if(srcGroup&&plgGroup){
        var seen={};
        var plgNameOf=function(pid){ var p=null; for(var i=0;i<panelPlgs.length;i++){ if(panelPlgs[i].k==='plg:'+pid){ p=panelPlgs[i]; break; } } return p?p.n:pid; };
        var addRow=function(container,it,isSrc){
          if(hidden.indexOf(it.k)>=0) return;
          if(seen[it.k]) return; seen[it.k]=1;                       // 同一项只补一行
          var key=it.k.slice(4);
          if(document.querySelector('#tab-dash .sw[data-'+(isSrc?'src':'plg')+'="'+key+'"]')) return;   // 已有行(静态或补过)
          var row=document.createElement('div'); row.className='frow';
          var kk=document.createElement('span'); kk.className='k';
          // 2026-10-05: 形如 "bilibili-live:roominfo" 的数据源是**插件提供的**(插件 id + ':' + 键),
          // 这种要按插件名显示并归到插件那一组, 否则用户看到的是 "bilibili-live:roominfo" 这种 id。
          var owner=(isSrc&&key.indexOf(':')>0)?key.split(':')[0]:'';
          var base=isSrc?(owner?plgNameOf(owner):tr(NM(key))):it.n;
          var label=function(on){ return on ? base : (base + ' (' + tr('swDisabled') + ')'); };
          var nm=document.createElement('span'); nm.textContent=label(!it.off);
          var ds=(isSrc&&!owner)?tr(DSC(key)):'';
          if(ds){ var d=document.createElement('span'); d.className='d'; d.textContent=' '+ds; kk.appendChild(nm); kk.appendChild(d); }
          else kk.appendChild(nm);
          var sw=document.createElement('div'); sw.className='sw'+(it.off?'':' on');
          sw.setAttribute(isSrc?'data-src':'data-plg',key);
          sw.onclick=async function(){
            var wantOn=!sw.classList.contains('on'); sw.classList.toggle('on',wantOn);
            nm.textContent=label(wantOn);
            try{
              if(isSrc){ await fetch('/api/sources',{method:'POST',body:JSON.stringify({id:key,enabled:wantOn})}); pollStatus(); }
              else { await fetch(wantOn?'/api/plugins/enable':'/api/plugins/disable',{method:'POST',body:JSON.stringify({id:key})}); }
            }catch(e){}
          };
          row.appendChild(kk); row.appendChild(sw);
          container.appendChild(row);
        };
        panelSrcs.forEach(function(it){
          // 2026-10-05 修(用户: 「怎么两个B站互动?」):
          // 形如 "bilibili-live:roominfo" 的是**插件自己的数据源**, 它和插件本体共用一个开关语义 ->
          // 在面板里**不再单独列一行**(否则插件名会重复出现两次)。
          // 例外: 若它已被隐藏(dashHide 里有), 仍然列出来, 否则用户没法把它勾回来。
          var k=String(it.k||'').slice(4);
          if(k.indexOf(':')>0 && hidden.indexOf(it.k)<0) return;
          addRow(srcGroup, it, true);                                    // 内置数据源 -> 左列(插件数据源只在"被隐藏过"时出现, 也放左列)
        });
        panelPlgs.forEach(function(it){ addRow(plgGroup,it,false); });   // 插件本体 -> 右列

      }
    }
  }
  function load(){
    fetch('/api/config').then(function(r){return r.json();}).then(function(c){
      hidden=(c&&c.ui&&Array.isArray(c.ui.dashHide))?c.ui.dashHide.slice():[];
      paint();
    }).catch(function(){ paint(); });
  }
  var btn=document.getElementById('swEditBtn');
  if(typeof window!=='undefined') window.__swPanel=function(){ buildPanel(); return fullPanel; };   // 测试钩子(GBOOT 断言用: 直接返回面板对象)
  var snapshot=[];   // 进入编辑前的勾选状态: 取消时还原(F-20261005-01 切片 3)
  function showCancel(v){ var cb=document.getElementById('swCancelBtn'); if(cb) cb.style.display=v?'':'none'; }
  if(btn) btn.onclick=function(){
    if(!editing){ editing=true; snapshot=hidden.slice(); btn.textContent=tr('btnSaveSwitches'); showCancel(true); paint(); return; }
    editing=false; btn.textContent=tr('btnEditSwitches'); showCancel(false); paint();
    fetch('/api/config',{method:'POST',body:JSON.stringify({ui:{dashHide:hidden}})}).catch(function(){});
  };
  var cbtn=document.getElementById('swCancelBtn');
  if(cbtn) cbtn.onclick=function(){
    hidden=snapshot.slice();                       // 还原, 不落库
    editing=false;
    if(btn) btn.textContent=tr('btnEditSwitches');
    showCancel(false);
    paint();
  };
  load();
  // ===== 快捷开关自定义(F-20261005-01): 编辑模式列出**全量**数据源/插件 =====
  // 背景: 原来的编辑模式只给"已经渲染出来的行"加复选框, 被停用/被隐藏的项根本不出现在列表里,
  // 于是成了单向开关("只能关掉, 不能勾回来")。这里在编辑模式下自己渲染一份全量清单。
  var fullPanel=null;
  function esc0(s){ return String(s==null?'':s).replace(/[&<>"]/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]; }); }
  function buildPanel(){
    // 2026-10-05 修: 原来按 id="switches" 找卡片, 但页面里**根本没有这个 id** -> buildPanel 每次都提前 return,
    // 全量清单从来没渲染出来过(这个"死代码"是被 GBOOT 的新行为断言当场抓出来的)。改成从编辑按钮往上找卡片。
    var anchor=document.getElementById('swEditBtn');
    var card=anchor?(anchor.closest?anchor.closest('.card'):anchor.parentNode):null;
    if(!card) return;
    if(!editing){ if(fullPanel){ fullPanel.remove(); fullPanel=null; } return; }
    if(!fullPanel){
      fullPanel=document.createElement('div');
      fullPanel.id='swFull';
      fullPanel.style.cssText='margin:8px 0 4px;padding:8px 10px;border:1px dashed var(--border);border-radius:8px';
      var head=card.querySelector('.card-head');
      if(head&&head.parentNode) head.parentNode.insertBefore(fullPanel, head.nextSibling); else card.insertBefore(fullPanel, card.firstChild);
    }
    // 切片 2: 数量提示 —— 计数必须与**实际列出的行**一致(插件自己的数据源不列, 就不该算进总数)
    var listedSrcs=panelSrcs.filter(function(x){ return !(String(x.k).slice(4).indexOf(':')>0 && hidden.indexOf(x.k)<0); });
    var allKeys=listedSrcs.concat(panelPlgs).map(function(x){ return x.k; });
    var shownCnt=allKeys.filter(function(k){ return hidden.indexOf(k)<0; }).length;                // 纯数字, 不新增 i18n 键
    fullPanel.innerHTML='<div class="sub" style="font-size:12px;margin-bottom:6px">'+esc0(tr('swFullHint'))+'  <b>'+shownCnt+' / '+allKeys.length+'</b></div>';
    var sec=function(title,items){
      var d=document.createElement('div');
      d.innerHTML='<div style="font-size:12px;opacity:.8;margin:6px 0 2px">'+esc0(title)+'</div>';
      items.forEach(function(it){
        var lab=document.createElement('label');
        lab.style.cssText='display:inline-flex;align-items:center;gap:4px;margin:2px 12px 2px 0;font-size:13px;cursor:pointer';
        var cb=document.createElement('input'); cb.type='checkbox';
        cb.checked=hidden.indexOf(it.k)<0;                       // 打钩 = 显示
        cb.onchange=function(){ var i=hidden.indexOf(it.k); if(cb.checked){ if(i>=0) hidden.splice(i,1); } else if(i<0) hidden.push(it.k); paint(); };
        var s=document.createElement('span'); s.textContent=it.n+(it.off?(' ('+tr('swDisabled')+')'):'');
        if(it.off) s.style.opacity='.6';
        lab.appendChild(cb); lab.appendChild(s); d.appendChild(lab);
      });
      if(!items.length) d.innerHTML+='<span class="sub" style="font-size:12px">'+esc0(tr('swNone'))+'</span>';
      return d;
    };
    fullPanel.appendChild(sec(tr('swSecSources'), panelSrcs));
    fullPanel.appendChild(sec(tr('swSecPlugins'), panelPlgs));
  }
  var panelSrcs=[], panelPlgs=[];
  function loadFull(){
    fetch('/api/config').then(function(r){return r.json();}).then(function(c){
      var srcs=(c&&Array.isArray(c.sources))?c.sources:[];
      panelSrcs=srcs.map(function(s){ return { k:'src:'+(s&&(s.id||s.name)), n:String((s&&(s.name||s.id))||'?'), off: !!s && s.enabled === false }; });
      buildPanel();
    }).catch(function(){ buildPanel(); });
    fetch('/api/plugins').then(function(r){return r.json();}).then(function(j){
      var list=(j&&(j.plugins||j.list))||[];
      panelPlgs=list.map(function(p){ return { k:'plg:'+(p&&(p.id||p.name)), n:String((p&&(p.name||p.id))||'?'), off: !!p && p.enabled === false }; });
      buildPanel();
    }).catch(function(){ buildPanel(); });
  }
  var swBtn=document.getElementById('swEditBtn');
  if(swBtn) swBtn.addEventListener('click', function(){ setTimeout(buildPanel, 0); });
  loadFull();
})();

// 翻译系统三处下拉改为自绘(VR 桌面视图里原生下拉点不着, F-20260929-02 切片 3)
if(window.__dsel){
  window.__dsel.mount('transMode',{ options:[
    { value:'auto',   labelKey:'visModeAuto' },
    { value:'vision', labelKey:'visModeVision' },
    { value:'ocr',    labelKey:'visModeOcr' }
  ], value:'auto' });
  window.__dsel.mount('transScope',{ options:[
    { value:'full',  labelKey:'visScopeFull' },
    { value:'smart', labelKey:'visScopeSmart' }
  ], value:'full' });
  window.__dsel.mount('transRegion',{ options:[
    { value:'window', labelKey:'capModeWin' },
    { value:'region', labelKey:'capModeReg' },
    { value:'screen', labelKey:'capModeScr' }
  ], value:'window' });
  window.__dsel.onChange('transMode',function(){saveOcrtl({mode:window.__dsel.get('transMode')},'#transMode');});
  window.__dsel.onChange('transScope',function(){scopeDesc();saveOcrtl({promptMode:window.__dsel.get('transScope')},'#transScope');});
  window.__dsel.onChange('transRegion',function(){fetch('/api/capture/set',{method:'POST',body:JSON.stringify({mode:window.__dsel.get('transRegion')})}).catch(function(e){apiFail('#transRegion',e);});});
}
// 高级设置/环境检测/语言/皮肤 的下拉改为自绘(F-20260929-02 切片 4)
if(window.__dsel){
  window.__dsel.mount('advHwAccel',{ options:[
    { value:'off',    labelKey:'hwOff' },
    { value:'decode', labelKey:'hwDecode' },
    { value:'auto',   labelKey:'hwAuto' }
  ], value:'off' });
  window.__dsel.mount('psNet',{ options:[
    { value:'whitelist', labelKey:'polWhitelist' },
    { value:'localOnly', labelKey:'polLocalOnly' },
    { value:'off',       labelKey:'polOff' }
  ], value:'whitelist' });
  window.__dsel.mount('psProc',{ options:[
    { value:'consent', labelKey:'polConsent' },
    { value:'deny',    labelKey:'polDeny' }
  ], value:'consent' });
  window.__dsel.mount('psFsW',{ options:[
    { value:'sandbox',  labelKey:'polSandbox' },
    { value:'declared', labelKey:'polDeclared' },
    { value:'deny',     labelKey:'polDeny' }
  ], value:'sandbox' });
  window.__dsel.mount('psFsR',{ options:[
    { value:'self',     labelKey:'polSelf' },
    { value:'declared', labelKey:'polDeclared' },
    { value:'deny',     labelKey:'polDeny' }
  ], value:'self' });
  window.__dsel.mount('psAi',{ options:[
    { value:'allow',     labelKey:'polAllow' },
    { value:'localOnly', labelKey:'polLocalOnly' },
    { value:'off',       labelKey:'polOff' }
  ], value:'allow' });
  window.__dsel.mount('brandSel',{ options:[
    { value:'auto',   labelKey:'brandAuto' },
    { value:'starry', labelKey:'brandStarry' },
    { value:'normal', labelKey:'brandDefault' }
  ], value:'auto' });
  // 语言名的显示不翻译(专有名词: 各语言用自己写), 所以这里用 label 而不是 labelKey
  // 语言名走 i18n 键(三语里的值相同: 每种语言用它自己的写法显示, 不做翻译)
  window.__dsel.mount('langSel',{ buttonTextKey:'langButton', options:[
    { value:'zh-CN', labelKey:'langNameZhCN' },
    { value:'zh-TW', labelKey:'langNameZhTW' },
    { value:'en',    labelKey:'langNameEn' }
  ], value:'zh-CN' });
}
// 公告板变量插入(F-20260929-02 切片 5): 变量名做前缀不翻译, 说明沿用 app-security.js 已有 var* 键
if(window.__dsel){
  window.__dsel.mount('bdVar',{ options:[
    { value:'{cpu_util}', labelPrefix:'{cpu_util} · ', labelKey:'varCpuUtil' },
    { value:'{cpu_temp}', labelPrefix:'{cpu_temp} · ', labelKey:'varCpuTemp' },
    { value:'{gpu_util}', labelPrefix:'{gpu_util} · ', labelKey:'varGpuUtil' },
    { value:'{gpu_temp}', labelPrefix:'{gpu_temp} · ', labelKey:'varGpuTemp' },
    { value:'{mem_used}', labelPrefix:'{mem_used} · ', labelKey:'varMemUsed' },
    { value:'{mem_total}', labelPrefix:'{mem_total} · ', labelKey:'varMemTotal' },
    { value:'{net_down}', labelPrefix:'{net_down} · ', labelKey:'varNetDown' },
    { value:'{net_up}', labelPrefix:'{net_up} · ', labelKey:'varNetUp' },
    { value:'{song}', labelPrefix:'{song} · ', labelKey:'varSong' },
    { value:'{artist}', labelPrefix:'{artist} · ', labelKey:'varArtist' },
    { value:'{album}', labelPrefix:'{album} · ', labelKey:'varAlbum' },
    { value:'{date}', labelPrefix:'{date} · ', labelKey:'varDate' },
    { value:'{time}', labelPrefix:'{time} · ', labelKey:'varTime' }
  ], value:'{cpu_util}' });
}

// ===== 词库迁移(F-20260929-03 切片 3): 导入自己输入法导出的词表 =====
(function(){
  function dictPaint(j){
    var el=$('dictStatus'); if(!el||!j) return;
    var s=tr('dictStatusFmt').replace('{u}', j.user||0).replace('{b}', j.builtin||0);
    if(j.source) s+=' · '+j.source;
    if(j.skippedNoPinyin) s+=' · '+tr('dictSkipped')+' '+(j.skippedNoPinyin+j.skippedNonHan||0);
    el.textContent=s;
  }
  function dictLoad(){ fetch('/api/pinyin/dict').then(function(r){return r.json();}).then(dictPaint).catch(function(){}); }
  function dictImport(text, source){
    fetch('/api/pinyin/import',{method:'POST',body:JSON.stringify({text:text,source:source})}).then(function(r){return r.json();}).then(function(r){
      if(!r||!r.ok){ note(tr('dictFail'),'warn'); return; }
      note(tr('dictDoneFmt').replace('{a}', r.added||0).replace('{s}', r.skipped||0),'ok');
      dictLoad();
    }).catch(function(){ note(tr('dictFail'),'warn'); });
  }
  var f=$('dictFile');
  if(f)f.onchange=function(){
    var file=f.files&&f.files[0]; if(!file) return;
    var rd=new FileReader();
    rd.onload=function(){ dictImport(String(rd.result||''), file.name); };
    rd.readAsText(file,'utf-8');
  };
  if($('dictImport'))$('dictImport').onclick=function(){
    var pasted=$('dictPaste')?$('dictPaste').value:'';
    if(!pasted.trim()){ note(tr('dictEmpty'),'warn'); return; }
    dictImport(pasted, tr('dictPasteSource'));
  };
  if($('dictClear'))$('dictClear').onclick=function(){
    fetch('/api/pinyin/import',{method:'POST',body:JSON.stringify({clear:true})}).then(function(r){return r.json();}).then(function(){ dictLoad(); }).catch(function(){});
  };
  dictLoad();
})();

// ===== 候选数量设置(F-20260929-03 收尾): 每页显示几个候选, 存在本机浏览器里 =====
(function(){
  var KEY='kbdPageSize';
  var def=9;
  function read(){ try { var v=parseInt(localStorage.getItem(KEY)||'',10); return (v>=5&&v<=12)?v:def; } catch(e){ return def; } }
  if(typeof window.KBD_PAGE_SIZE==='undefined') window.KBD_PAGE_SIZE=read();
  if(window.__dsel && $('kbdPageSize')){
    __dsel.mount('kbdPageSize',{
      options:[5,6,7,8,9,10,11,12].map(function(v){ return { value:String(v), label:String(v) }; }),
      value:String(window.KBD_PAGE_SIZE),
      width:110
    });
    __dsel.onChange('kbdPageSize',function(){
      var v=parseInt(__dsel.get('kbdPageSize'),10)||def;
      window.KBD_PAGE_SIZE=v;
      try { localStorage.setItem(KEY,String(v)); } catch(e){}
      if(window.__kbdRefresh) window.__kbdRefresh();
    });
  }
})();

// ===== 主控制台混音台 Tab(M2: 主程序引擎) =====
var _mixerPageLoaded=false;
function mixerMainAdapter(){
  var base='/api/mixer/';
  function get(p){return fetch(base+p).then(function(r){return r.json();});}
  function post(p,body){return fetch(base+p,{method:'POST',body:JSON.stringify(body||{})}).then(function(r){return r.json();});}
  return {
    save: function(cfg){return post('config',{cfg:cfg});},
    call: function(method,args){
      args=args||{};
      if(method==='liveConfig') return get('status').then(function(s){
        if(!s||!s.ok) return s;
        var c=s.config||{};
        return {ok:true,config:{output:c.masterOutputDevice,capture:c.systemCaptureDevice,mic:c.micCaptureDevice,custom:c.customCaptureDevice,micGainDb:c.micGainDb,musicGain:c.musicGain,systemGain:c.systemGain,duckEnabled:c.duckEnabled,duckDepthDb:c.duckDepthDb,duckThresholdDb:c.duckThresholdDb,duckAttackMs:c.duckAttackMs,duckReleaseMs:c.duckReleaseMs,duckHoldMs:c.duckHoldMs,duckLookaheadMs:c.duckLookaheadMs,sidechainHpfHz:c.sidechainHpfHz,cueDuck:c.cueDuck,cueLeadMs:c.cueLeadMs}};
      });
      if(method==='devices') return get('devices');
      if(method==='meter') return get('meter');
      if(method==='start') return post('start',{});
      if(method==='stop') return post('stop',{});
      if(method==='cue') return post('cue',args);
      if(method==='cueStop') return post('cue/stop',{});
      if(method==='cueClear') return post('cue/clear',{});
      if(method==='cueStatus') return get('cue/status');
      return Promise.resolve({ok:false,error:'UNKNOWN_MIXER_METHOD:'+method});
    }
  };
}
function initMixerPage(){
  if(_mixerPageLoaded)return;
  var host=$('mixerPage');if(!host)return;
  _mixerPageLoaded=true;
  host.innerHTML='<div class="mxWrap"><div class="mxPageHead"><div><h1 class="mxTitle">'+tr('tabMixer')+'</h1><p class="mxDesc">'+tr('mixerPageDesc')+'</p></div><div class="mxActions"><span class="mxPill" id="mxStatePill">'+tr('vmStopped')+'</span></div></div><div class="mxRoute"><div><div class="mxRl">'+tr('vmOutput')+'</div><div class="mxRv" id="mxOut">—</div></div><div class="mxArrow">→</div><div><div class="mxRl">VRChat '+tr('vmMic')+'</div><div class="mxRv">CABLE Output</div></div><div class="mxArrow">·</div><div><div class="mxRl">'+tr('vmSystem')+'</div><div class="mxRv" id="mxSys">—</div></div></div><div class="sub" id="mxMsg" style="min-height:16px;color:var(--warn)"></div><div id="mixerBody"></div></div><style>.mxWrap{padding:2px 0 4px}.mxPageHead{display:flex;align-items:flex-end;justify-content:space-between;gap:14px;flex-wrap:wrap;margin:2px 0 12px}.mxTitle{font-size:24px;margin:0 0 6px;letter-spacing:.4px}.mxDesc{margin:0;color:var(--muted);font-size:12.5px;line-height:1.7;max-width:760px}.mxActions{display:flex;gap:8px;align-items:center}.mxPill{font-size:11.5px;border:1px solid var(--border2);background:var(--deep);padding:6px 10px;border-radius:999px;color:var(--muted)}.mxPill.on{color:var(--ok);border-color:#2c6a4f;background:rgba(61,220,132,.08)}.mxRoute{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;margin:0 0 12px;background:linear-gradient(90deg,rgba(61,220,132,.08),rgba(59,130,246,.06));border:1px solid rgba(61,220,132,.25);border-radius:10px}.mxRl{font-size:11px;color:var(--muted);letter-spacing:.4px}.mxRv{font-size:13px;font-weight:600;margin-top:2px}.mxArrow{color:var(--faint);font-size:15px}#mixerBody .vmHead{margin-top:0}</style>';
  fetch('/api/mixer/status').then(function(r){return r.json();}).then(function(s){
    if(!s||!s.ok){host.querySelector('#mxMsg').textContent=tr('mixerNotReady');return;}
    var c=s.config||{};
    var out=host.querySelector('#mxOut'),sys=host.querySelector('#mxSys'),pill=host.querySelector('#mxStatePill');
    if(out)out.textContent=c.masterOutputDevice||'—';
    if(sys)sys.textContent=(c.systemCaptureDevice&&c.systemCaptureDevice!=='__none__')?c.systemCaptureDevice:tr('mixerNone');
    if(pill){pill.textContent=s.running?tr('vmRunning'):tr('vmStopped');pill.className='mxPill'+(s.running?' on':'');}
    buildMainMixerPage(host.querySelector('#mixerBody'),s);
  }).catch(function(e){var m=host.querySelector('#mxMsg');if(m)m.textContent=String((e&&e.message)||e);});
}
document.addEventListener('click',function(ev){try{var tabEl=ev.target&&ev.target.closest?ev.target.closest('#tabs .tab'):null;if(tabEl&&tabEl.dataset.tab==='mixer')initMixerPage();}catch(e){}});
setTimeout(function(){try{var p=$('tab-mixer');if(p&&!p.hidden)initMixerPage();}catch(e){}},0);
