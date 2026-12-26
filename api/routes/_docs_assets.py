"""CSS and JavaScript for the docs page and the playground, inlined into the HTML.

Both pages follow the reader's light or dark setting and use system fonts, so
the only request either makes before first paint is the document itself.
"""

BASE_CSS = """
:root{color-scheme:light dark;
--bg:#fff;--panel:#f6f6f7;--panel-2:#ebebee;--ink:#121214;--muted:#46464e;--faint:#63636c;--line:#dcdce1;--line-2:#b9b9c2;
--link:#b71c1c;--accent:#e53935;--accent-ink:#050506;--ok:#1a7f37;--bad:#b71c1c;
--sans:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;
--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace}
@media(prefers-color-scheme:dark){:root{
--bg:#000;--panel:#0b0b0d;--panel-2:#17171a;--ink:#f5f5f6;--muted:#b0b0b8;--faint:#8f8f99;--line:#232327;--line-2:#3c3c44;
--link:#ff6f69;--ok:#4cc264;--bad:#ff6f69}}
@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
*,*::before,*::after{box-sizing:border-box}
html{scroll-padding-top:80px;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 var(--sans)}
a{color:var(--link);text-underline-offset:3px;text-decoration-thickness:1px}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:3px solid var(--link);outline-offset:2px;border-radius:3px}
h1,h2,h3{font-family:var(--mono);line-height:1.2;letter-spacing:-.03em;text-wrap:balance}
h1{font-size:clamp(30px,5.4vw,50px);letter-spacing:-.05em;margin:0 0 18px}
h2{font-size:24px;margin:0 0 10px}
h3{font-size:15px;letter-spacing:-.01em;margin:30px 0 8px}
p{margin:0 0 14px;max-width:66ch}
code,pre,kbd{font-family:var(--mono);font-size:.9em}
p code,dd code,li code{background:var(--panel-2);border-radius:4px;padding:.1em .35em;overflow-wrap:anywhere}
.skip{position:absolute;left:-999px;top:8px;background:var(--bg);padding:8px 14px;z-index:9}
.skip:focus{left:8px}
.top{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line)}
.top>div{display:flex;align-items:center;gap:20px;max-width:1180px;margin:0 auto;padding:0 24px;height:56px}
.brand{display:flex;align-items:center;gap:10px;margin-right:auto;color:var(--ink);font:600 15px var(--mono);letter-spacing:-.02em;text-decoration:none;white-space:nowrap}
.brand svg{width:26px;height:26px;flex:none}
.top nav{display:flex;gap:4px}
.top nav a{color:var(--muted);text-decoration:none;font-size:14px;padding:8px 10px;border-radius:6px}
.top nav a:hover{color:var(--ink);background:var(--panel-2)}
.top nav a[aria-current]{color:var(--ink);box-shadow:inset 0 -2px var(--accent);border-radius:0}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border:1px solid var(--line-2);border-radius:8px;background:transparent;color:var(--ink);font:600 15px var(--sans);text-decoration:none;cursor:pointer}
.btn:hover{background:var(--panel-2)}
.btn.go{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.btn.go:hover{filter:brightness(1.08)}
.btn[aria-disabled]{opacity:.6;cursor:default}
.row{display:flex;flex-wrap:wrap;gap:10px}
.code{position:relative;margin:14px 0}
.code pre{margin:0;padding:14px 16px;overflow:auto;max-height:380px;background:var(--panel);border:1px solid var(--line);border-radius:8px;font-size:13px;line-height:1.65;tab-size:2}
.code .cp{position:absolute;top:8px;right:8px;background:var(--panel-2);color:var(--muted);border:1px solid var(--line);border-radius:6px;font:12px var(--mono);padding:5px 9px;cursor:pointer}
.code .cp:hover{color:var(--ink);border-color:var(--line-2)}
.code.sh pre{white-space:pre-wrap;overflow-wrap:anywhere;padding-right:78px}
.ep{border-top:1px solid var(--line)}
.ep:last-child{border-bottom:1px solid var(--line)}
.ep summary{display:flex;align-items:baseline;gap:4px 18px;padding:11px 26px 11px 0;cursor:pointer;list-style:none;position:relative}
.ep summary::-webkit-details-marker{display:none}
.ep summary::after{content:"+";position:absolute;right:6px;top:9px;font:18px/1.4 var(--mono);color:var(--faint)}
.ep[open] summary::after{content:"\\2212"}
.ep summary:hover code{text-decoration:underline;text-underline-offset:4px;text-decoration-thickness:1px}
.ep summary code{font-size:14px;overflow-wrap:anywhere}
.ep summary code i{font-style:normal;color:var(--faint)}
.ep summary code b{font-weight:400;color:var(--link)}
.ep summary span{margin-left:auto;color:var(--muted);font-size:14px;text-align:right}
.ep .b{padding:2px 0 20px}
.foot{border-top:1px solid var(--line);margin-top:72px;color:var(--faint);font-size:14px}
.foot>div{max-width:1180px;margin:0 auto;padding:26px 24px 48px}
.foot a{color:var(--muted)}
.foot ul{display:flex;flex-wrap:wrap;gap:6px 20px;list-style:none;padding:0;margin:0 0 12px}
.foot p{margin:0}
@media(max-width:760px){
.top>div{padding:0 16px;gap:8px}
.top .x{display:none}
.top nav a{padding:12px 8px}
.ep summary{flex-direction:column}
.ep summary span{margin:0;text-align:left}
.foot>div{padding:24px 16px 40px}}
"""

DOCS_CSS = """
.wrap{display:grid;grid-template-columns:190px minmax(0,1fr);gap:56px;max-width:1180px;margin:0 auto;padding:0 24px}
.side{position:sticky;top:57px;align-self:start;padding:48px 0;max-height:calc(100vh - 57px);overflow:auto}
.side ul{list-style:none;margin:0;padding:0}
.side a{display:flex;align-items:center;gap:12px;padding:7px 0;color:var(--muted);font-size:14px;text-decoration:none}
.side a::before{content:"";flex:none;width:12px;height:12px;border:3px solid var(--rail);border-radius:50%}
.side a:hover,.side a[aria-current]{color:var(--ink)}
.side a[aria-current]::before{background:var(--rail)}
main{padding:48px 0 0;min-width:0}
.lede{font-size:19px;line-height:1.55;max-width:60ch}
.note{color:var(--muted)}
.trip{margin:34px 0 0;border:1px solid var(--line);border-radius:12px;background:var(--panel)}
.trip .q{display:block;padding:14px 20px;border-bottom:1px solid var(--line);font:13px/1.6 var(--mono);color:var(--ink);text-decoration:none;overflow-wrap:anywhere}
.trip .q:hover{text-decoration:underline}
.trip .q b{color:var(--link);font-weight:600}
.trip ol{display:flex;list-style:none;margin:0;padding:26px 20px 4px}
.trip li{position:relative;flex:var(--n) 1 128px;padding:30px 12px 0 0;font-size:14px;line-height:1.45}
.trip li::before{content:"";position:absolute;left:8px;right:-8px;top:6px;height:8px;background:var(--c)}
.trip li::after{content:"";position:absolute;left:0;top:0;width:20px;height:20px;border:4px solid var(--ink);border-radius:50%;background:var(--bg)}
.trip li:last-child{flex:0 0 auto;padding-right:0}
.trip li:last-child::before{display:none}
.trip strong{display:block;font-size:15px}
.trip li span{color:var(--muted);display:block}
.trip dl{display:flex;flex-wrap:wrap;gap:8px 36px;margin:0;padding:18px 20px 20px}
.trip dt{color:var(--faint);font-size:13px}
.trip dd{margin:0;font:600 20px var(--mono);letter-spacing:-.03em}
.trip figcaption{padding:12px 20px;border-top:1px solid var(--line);color:var(--faint);font-size:13px}
.find{display:flex;align-items:center;gap:14px;margin:52px 0 0}
.find label{font-weight:600;font-size:15px;white-space:nowrap}
.find input{flex:1;min-width:0;min-height:44px;padding:0 14px;border:1px solid var(--line-2);border-radius:8px;background:var(--bg);color:var(--ink);font:16px var(--sans)}
.find output{color:var(--faint);font-size:14px;min-width:7ch}
.line{margin-top:36px}
.stop{position:relative;padding:0 0 60px 46px}
.stop::before{content:"";position:absolute;left:6px;top:14px;bottom:-14px;width:8px;background:var(--rail)}
.stop::after{content:"";position:absolute;left:0;top:4px;width:20px;height:20px;border:4px solid var(--rail);border-radius:50%;background:var(--bg)}
.stop:last-child::before{display:none}
.stop[hidden]{display:none}
.ps{margin:12px 0 0;display:grid;grid-template-columns:minmax(150px,auto) 1fr;gap:8px 20px;font-size:14px}
.ps dt code{color:var(--ink)}
.ps dt small{color:var(--link);font-size:12px;display:block}
.ps dd{margin:0;color:var(--muted)}
.b>p{font-size:15px;color:var(--muted);margin-bottom:8px}
.live{font-size:14px;display:inline-block;margin-top:14px}
@media(max-width:960px){
.wrap{display:block}
.side{position:static;padding:14px 0 0;margin:0 -24px;overflow-x:auto;max-height:none}
.side ul{display:flex;gap:20px;padding:0 24px;width:max-content}
.side a{padding:10px 0;white-space:nowrap;gap:8px}
main{padding-top:26px}}
@media(max-width:760px){
.wrap{padding:0 16px}.side{margin:0 -16px}.side ul{padding:0 16px}
.lede{font-size:17px}
.trip ol{flex-direction:column;padding:20px 16px 0}
.trip li{flex:none;padding:0 0 22px 36px}
.trip li::before{left:6px;right:auto;top:10px;bottom:-10px;width:8px;height:auto}
.trip li:last-child{padding-bottom:4px}
.trip .q,.trip dl,.trip figcaption{padding-left:16px;padding-right:16px}
.find{flex-wrap:wrap}.find label{width:100%}
.stop{padding-left:32px}
.ps{grid-template-columns:1fr;gap:2px}.ps dd{margin-bottom:10px}}
"""

PLAYGROUND_CSS = """
main{max-width:860px;margin:0 auto;padding:48px 24px 0}
.trip{display:grid;grid-template-columns:1fr 1fr auto;gap:14px;align-items:end;margin:28px 0 8px;padding:20px;border:1px solid var(--line);border-radius:12px;background:var(--panel)}
label{display:block;font-size:14px;font-weight:600}
label small{display:block;font-weight:400;color:var(--faint);font-size:13px;line-height:1.45}
input{width:100%;min-height:44px;margin-top:6px;padding:0 12px;border:1px solid var(--line-2);border-radius:8px;background:var(--bg);color:var(--ink);font:16px var(--mono)}
.recent{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:14px;color:var(--faint);min-height:32px}
.recent button{background:none;border:1px solid var(--line);border-radius:6px;color:var(--muted);font:13px var(--mono);padding:6px 10px;cursor:pointer}
.recent button:hover{color:var(--ink);border-color:var(--line-2)}
h2{margin-top:44px}
.st{font:13px var(--mono);color:var(--faint);white-space:nowrap}
.st:empty{display:none}
.st.ok{color:var(--ok)}.st.bad{color:var(--bad)}
.ep summary .st{margin-left:0;font-size:13px}
.f{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:0 0 14px}
.url{font:13px/1.5 var(--mono);color:var(--muted);overflow-wrap:anywhere;margin:16px 0 8px}
.tabs{display:flex;gap:6px;margin:0 0 10px}
.tabs button{background:none;border:1px solid var(--line);border-radius:6px;color:var(--muted);font:13px var(--sans);padding:7px 12px;cursor:pointer}
.tabs button[aria-pressed=true]{background:var(--panel-2);color:var(--ink);border-color:var(--line-2)}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px 20px;margin:0 0 18px}
.cards dt{font-size:13px;color:var(--faint)}
.cards dd{margin:0;font:600 14px var(--mono);overflow-wrap:anywhere}
.tw{overflow:auto;max-height:360px;border:1px solid var(--line);border-radius:8px;margin:0 0 18px}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis}
th{position:sticky;top:0;background:var(--panel-2);font-weight:600}
td{font-family:var(--mono);color:var(--muted)}
.lbl{font-weight:600;font-size:14px;margin:0 0 8px}
@media(max-width:760px){main{padding:30px 16px 0}.trip{grid-template-columns:1fr;padding:16px}}
"""

COPY_JS = """
function copyButton(box,text){
  var b=document.createElement('button');b.type='button';b.className='cp';b.textContent='Copy';
  b.addEventListener('click',function(){navigator.clipboard.writeText(text()).then(function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy'},1200)})});
  box.appendChild(b);
}
"""

DOCS_JS = (
    COPY_JS
    + """
document.querySelectorAll('.code').forEach(function(box){var pre=box.querySelector('pre');copyButton(box,function(){return pre.innerText})});

var input=document.getElementById('find'),count=document.getElementById('found');
var eps=[].slice.call(document.querySelectorAll('.ep'));
function filter(){
  var q=input.value.trim().toLowerCase(),n=0;
  eps.forEach(function(ep){var hit=ep.querySelector('summary').textContent.toLowerCase().indexOf(q)>-1;ep.hidden=!hit;if(hit)n++});
  document.querySelectorAll('.group').forEach(function(g){g.hidden=!g.querySelector('.ep:not([hidden])')});
  document.querySelectorAll('.stop').forEach(function(s){s.hidden=!!q&&!s.querySelector('.ep:not([hidden])')});
  count.textContent=q?n+(n===1?' match':' matches'):'';
}
input.addEventListener('input',filter);
document.addEventListener('keydown',function(e){
  if(e.key==='/'&&!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)){e.preventDefault();input.focus()}
  if(e.key==='Escape'&&document.activeElement===input){input.value='';filter()}
});

/* A link to something the filter hides clears the filter. */
function reveal(id){var t=document.getElementById(id);if(t&&t.closest('[hidden]')){input.value='';filter()}return t}
document.addEventListener('click',function(e){var a=e.target.closest('a[href^="#"]');if(a)reveal(a.hash.slice(1))});
function openTarget(){var t=reveal(location.hash.slice(1));if(t&&t.tagName==='DETAILS'){t.open=true;t.scrollIntoView()}}
addEventListener('hashchange',openTarget);openTarget();

var links={};document.querySelectorAll('.side a').forEach(function(a){links[a.hash.slice(1)]=a});
var seen=new IntersectionObserver(function(es){es.forEach(function(e){
  if(!e.isIntersecting)return;
  Object.keys(links).forEach(function(k){links[k].removeAttribute('aria-current')});
  if(links[e.target.id])links[e.target.id].setAttribute('aria-current','true');
})},{rootMargin:'-15% 0px -75% 0px'});
document.querySelectorAll('.stop').forEach(function(s){seen.observe(s)});
"""
)

PLAYGROUND_JS = (
    COPY_JS
    + r"""
var KEY='pg_recent_delhi-metro';
var trip=document.getElementById('trip'),recent=document.getElementById('recent'),runAll=trip.querySelector('button');
function all(s,r){return [].slice.call((r||document).querySelectorAll(s))}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}

/* From and To at the top fill the same two fields in every row. */
function syncTrip(){all('.ep input[name$=_station_code]').forEach(function(i){var t=trip.elements[i.name];if(t)i.value=t.value})}
trip.addEventListener('input',syncTrip);

function readRecent(){try{var v=JSON.parse(localStorage.getItem(KEY));return Array.isArray(v)?v.filter(function(x){return typeof x==='string'}):[]}catch(e){return []}}
function writeRecent(v){try{localStorage.setItem(KEY,JSON.stringify(v.slice(0,6)))}catch(e){}}
function drawRecent(){
  var v=readRecent();recent.textContent=v.length?'Recent':'';
  v.forEach(function(label){
    var b=document.createElement('button');b.type='button';b.textContent=label;
    b.addEventListener('click',function(){
      var pair=label.split(' \u2192 ');
      trip.elements.from_station_code.value=pair[0]||'';trip.elements.to_station_code.value=pair[1]||'';syncTrip();
    });
    recent.appendChild(b);
  });
}
drawRecent();

function scalar(v){return v===null||typeof v!=='object'}
function show(v){return v===null||v===undefined||v===''?'\u2013':typeof v==='boolean'?(v?'yes':'no'):String(v)}
function cards(o,keys){return '<dl class="cards">'+keys.map(function(k){return '<div><dt>'+esc(k)+'</dt><dd>'+esc(show(o[k]))+'</dd></div>'}).join('')+'</dl>'}
function table(rows){
  if(!rows.length)return '<p>Empty list.</p>';
  var cap=25,cols=[],part=rows.slice(0,cap);
  part.forEach(function(r){if(!scalar(r)&&!Array.isArray(r))Object.keys(r).forEach(function(k){if(cols.indexOf(k)<0)cols.push(k)})});
  cols=cols.slice(0,8);
  if(!cols.length)return '<p>'+part.map(function(v){return esc(scalar(v)?show(v):JSON.stringify(v))}).join(', ')+'</p>';
  return '<div class="tw" tabindex="0"><table><thead><tr>'+cols.map(function(c){return '<th scope="col">'+esc(c)+'</th>'}).join('')+'</tr></thead><tbody>'+
    part.map(function(r){return '<tr>'+cols.map(function(c){var v=r&&r[c];return '<td>'+esc(v===undefined||scalar(v)?show(v):JSON.stringify(v))+'</td>'}).join('')+'</tr>'}).join('')+
    '</tbody></table></div>'+(rows.length>cap?'<p>First '+cap+' of '+rows.length+' rows. Raw JSON has all of them.</p>':'');
}
function pretty(v){
  if(Array.isArray(v))return table(v);
  if(scalar(v))return '<p>'+esc(show(v))+'</p>';
  var keys=Object.keys(v),flat=keys.filter(function(k){return scalar(v[k])});
  return (flat.length?cards(v,flat):'')+keys.filter(function(k){return !scalar(v[k])}).map(function(k){
    var x=v[k],sub=Object.keys(x);
    return '<p class="lbl">'+esc(k)+'</p>'+(Array.isArray(x)?table(x):sub.every(function(s){return scalar(x[s])})?cards(x,sub):'<div class="code"><pre tabindex="0">'+esc(JSON.stringify(x,null,2))+'</pre></div>');
  }).join('');
}

function target(form){
  var url=form.dataset.path,q=new URLSearchParams();
  new FormData(form).forEach(function(v,k){
    v=v.trim();
    if(url.indexOf('{'+k+'}')>-1)url=url.replace('{'+k+'}',encodeURIComponent(v));
    else if(v)q.append(k,v);
  });
  var s=q.toString();return url+(s?'?'+s:'');
}

/* `disabled` would drop keyboard focus to the top of the page while a request runs. */
function busy(btn,on){if(on)btn.setAttribute('aria-disabled','true');else btn.removeAttribute('aria-disabled')}
function isBusy(btn){return btn.getAttribute('aria-disabled')==='true'}

function run(ep){
  var form=ep.querySelector('form'),out=ep.querySelector('.out'),st=ep.querySelector('.st'),btn=form.querySelector('button');
  if(isBusy(btn)||!form.reportValidity())return Promise.resolve();
  var url=target(form),t=performance.now();
  if(form.dataset.file){window.open(url,'_blank','noopener');return Promise.resolve()}
  ep.open=true;busy(btn,true);st.className='st';st.textContent='running';
  return fetch(url).then(function(r){return r.text().then(function(body){
    var ms=Math.round(performance.now()-t),data;
    try{data=JSON.parse(body)}catch(e){}
    st.className='st '+(r.ok?'ok':'bad');st.textContent=r.status+' in '+ms+' ms';
    out.innerHTML='<p class="url">GET '+esc(url)+'</p>'+(data===undefined?'':'<div class="tabs"><button type="button" aria-pressed="true">Formatted</button><button type="button" aria-pressed="false">Raw JSON</button></div><div>'+pretty(data)+'</div>')+
      '<div class="code"'+(data===undefined?'':' hidden')+'><pre tabindex="0"></pre></div>';
    var raw=data===undefined?body:JSON.stringify(data,null,2),box=out.lastElementChild;
    box.querySelector('pre').textContent=raw;copyButton(box,function(){return raw});
    var tabs=all('.tabs button',out);
    tabs.forEach(function(b,i){b.addEventListener('click',function(){
      tabs.forEach(function(x){x.setAttribute('aria-pressed',x===b)});
      box.hidden=i===0;box.previousElementSibling.hidden=i===1;
    })});
  })}).catch(function(e){
    st.className='st bad';st.textContent='failed';out.innerHTML='<p class="url">'+esc(e.message||'Request failed.')+'</p>';
  }).finally(function(){busy(btn,false)});
}

all('.ep').forEach(function(ep){ep.querySelector('form').addEventListener('submit',function(e){e.preventDefault();run(ep)})});
trip.addEventListener('submit',function(e){
  e.preventDefault();if(isBusy(runAll))return;syncTrip();
  var label=trip.elements.from_station_code.value.trim()+' \u2192 '+trip.elements.to_station_code.value.trim();
  writeRecent([label].concat(readRecent().filter(function(x){return x!==label})));drawRecent();
  var core=all('.ep[data-core]'),done=0,text=runAll.textContent;
  busy(runAll,true);runAll.textContent='0 of '+core.length+' done';
  Promise.all(core.map(function(ep){return run(ep).then(function(){runAll.textContent=(++done)+' of '+core.length+' done'})})).finally(function(){busy(runAll,false);runAll.textContent=text});
});
"""
)
