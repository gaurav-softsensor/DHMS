(function(){
"use strict";
var D=JSON.parse(document.getElementById('d').textContent);
var ROS=D.ro, PAL=D.pal, outline=D.outline;
var W=700,H=720,PAD=10;

function isDark(){
  var a=document.documentElement.getAttribute('data-theme');
  if(a==='dark')return true; if(a==='light')return false;
  return window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;
}
function roColor(n){var p=isDark()?PAL.dark:PAL.light; return p[n]||'#888';}

var x1=180,y1=90,x2=-180,y2=-90;
ROS.forEach(function(f){f.geometry.coordinates.forEach(function(p){p.forEach(function(r){
  r.forEach(function(c){if(c[0]<x1)x1=c[0];if(c[0]>x2)x2=c[0];if(c[1]<y1)y1=c[1];if(c[1]>y2)y2=c[1];});});});});
var kx=Math.cos((y1+y2)/2*Math.PI/180), sw=(x2-x1)*kx, sh=(y2-y1);
var s=Math.min((W-PAD*2)/sw,(H-PAD*2)/sh), ox=(W-sw*s)/2, oy=(H-sh*s)/2;
function px(c){return [ox+(c[0]-x1)*kx*s, oy+(y2-c[1])*s];}
function path(coords){var d='';
  for(var i=0;i<coords.length;i++)for(var j=0;j<coords[i].length;j++){
    var r=coords[i][j];
    for(var k=0;k<r.length;k++){var p=px(r[k]);d+=(k?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1);}
    d+='Z';}
  return d;}
function anchor(coords){var best=null,ba=-1;
  coords.forEach(function(p){var r=p[0],a=0,cx=0,cy=0;
    for(var i=0;i<r.length-1;i++){var cr=r[i][0]*r[i+1][1]-r[i+1][0]*r[i][1];
      a+=cr;cx+=(r[i][0]+r[i+1][0])*cr;cy+=(r[i][1]+r[i+1][1])*cr;}
    a=a/2; if(Math.abs(a)>ba&&a!==0){ba=Math.abs(a);best=[cx/(6*a),cy/(6*a)];}});
  return best?px(best):null;}

var kms=ROS.map(function(r){return r.properties.length_km;});
var lo=Math.min.apply(null,kms), hi=Math.max.apply(null,kms);
ROS.forEach(function(f){var t=(f.properties.length_km-lo)/(hi-lo||1);
  f._b=t<0.2?1:t<0.38?2:t<0.58?3:t<0.78?4:5;});

var NS='http://www.w3.org/2000/svg';
var vp=document.getElementById('vp'), svg=document.getElementById('map');
function el(n,a){var e=document.createElementNS(NS,n);for(var k in a)e.setAttribute(k,a[k]);return e;}
var gFill=el('g',{}), gLine=el('g',{}), gLab=el('g',{});
vp.appendChild(gFill);vp.appendChild(gLine);vp.appendChild(gLab);

var nodes=[];
ROS.forEach(function(f,i){
  var p=el('path',{d:path(f.geometry.coordinates),class:'pc',tabindex:'0',
    role:'button','aria-label':f.properties.ro_name+', '+
      Math.round(f.properties.length_km)+' kilometres'});
  p.__i=i; gFill.appendChild(p); nodes.push(p);
});
gLine.appendChild(el('path',{d:path(outline.coordinates),class:'outline'}));
ROS.forEach(function(f){
  var a=anchor(f.geometry.coordinates); if(!a) return;
  var t=el('text',{x:a[0].toFixed(1),y:a[1].toFixed(1),class:'roname'});
  t.textContent=f.properties.ro_name.replace(/^RO[- ]/,''); gLab.appendChild(t);
});

var mode='ro', only=null, sel=-1;
function paint(){
  nodes.forEach(function(n,i){
    n.setAttribute('fill', mode==='ro' ? roColor(ROS[i].properties.ro_name)
                                       : 'var(--r'+ROS[i]._b+')');
    n.setAttribute('fill-opacity','.92');
  });
  dim();
}
function dim(){
  nodes.forEach(function(n,i){
    var nm=ROS[i].properties.ro_name;
    n.classList.toggle('dim', (sel>=0&&sel!==i) || (!!only&&only!==nm));
    n.classList.toggle('sel', sel===i);
  });
}
document.querySelectorAll('.mode').forEach(function(btn){
  btn.addEventListener('click',function(){
    mode=btn.getAttribute('data-mode');
    document.querySelectorAll('.mode').forEach(function(b){b.classList.toggle('on',b===btn);});
    document.getElementById('skey').hidden=mode!=='ro';
    document.getElementById('ramp').hidden=mode!=='km';
    document.getElementById('rampx').hidden=mode!=='km';
    paint();
  });
});
document.querySelectorAll('.sw2').forEach(function(chip){
  chip.addEventListener('click',function(){
    var nm=chip.getAttribute('data-ro');
    only=(only===nm)?null:nm;
    document.querySelectorAll('.sw2').forEach(function(c){
      c.classList.toggle('dim', !!only&&c.getAttribute('data-ro')!==only);});
    dim();
  });
});

var rows=document.getElementById('rows'), tip=document.getElementById('tip'), box=svg.parentNode;
ROS.map(function(f,i){return i;})
  .sort(function(a,b){return ROS[b].properties.length_km-ROS[a].properties.length_km;})
  .forEach(function(i){
    var p=ROS[i].properties, b=document.createElement('button');
    b.className='rw'; b.type='button'; b.__i=i;
    b.innerHTML='<span class="sw" style="background:'+roColor(p.ro_name)+'"></span>'+
      '<span><span class="rname">'+p.ro_name+'</span>'+
      (p.out_upc>0?'<span class="flag">+'+p.out_states.length+' ST</span>':'')+
      '<span class="sub">'+p.upc_count+' projects &middot; '+p.district_count+' districts</span></span>'+
      '<span class="km">'+Math.round(p.length_km).toLocaleString()+'</span>';
    rows.appendChild(b);
  });

function tipHTML(i){
  var p=ROS[i].properties;
  var st=(p.states||[]).map(function(s){
    return (s.state===p.home_state?s.state:'<em>'+s.state+'</em>')+' '+s.n;}).join(' · ');
  return '<span class="rname">'+p.ro_name+'</span>'+
    '<span class="row"><span>Network</span><b>'+Math.round(p.length_km).toLocaleString()+' km</b></span>'+
    '<span class="row"><span>Projects</span><b>'+p.upc_count+'</b></span>'+
    '<span class="row"><span>Districts</span><b>'+p.district_count+'</b></span>'+
    '<span class="stx">'+st+'</span>'+
    '<span class="prov">'+p.real_geom+' of '+p.upc_count+
      ' projects placed by surveyed geometry</span>';
}
function place(ev){var b=box.getBoundingClientRect();
  var tx=ev.clientX-b.left+13, ty=ev.clientY-b.top+13;
  if(tx+250>b.width) tx=ev.clientX-b.left-250;
  if(ty+140>b.height) ty=Math.max(4,ev.clientY-b.top-140);
  tip.style.left=tx+'px'; tip.style.top=ty+'px';}
function show(i,ev){tip.innerHTML=tipHTML(i);tip.classList.add('on');if(ev)place(ev);}
function hide(){tip.classList.remove('on');}
function select(i){
  sel=(sel===i?-1:i);
  [].forEach.call(rows.children,function(b){b.classList.toggle('sel',b.__i===sel);});
  document.getElementById('cnt').textContent=sel>=0?ROS[sel].properties.ro_name:'25 offices';
  dim();
}
gFill.addEventListener('mousemove',function(e){if(e.target.__i===undefined)return;show(e.target.__i,e);});
gFill.addEventListener('mouseleave',hide);
gFill.addEventListener('click',function(e){if(e.target.__i===undefined)return;select(e.target.__i);});
gFill.addEventListener('focusin',function(e){
  if(e.target.__i===undefined)return;
  var bb=e.target.getBoundingClientRect(), b=box.getBoundingClientRect();
  tip.innerHTML=tipHTML(e.target.__i); tip.classList.add('on');
  tip.style.left=Math.min(bb.left-b.left+bb.width/2,b.width-250)+'px';
  tip.style.top=Math.max(4,bb.top-b.top-10)+'px';});
gFill.addEventListener('focusout',hide);
gFill.addEventListener('keydown',function(e){
  if(e.target.__i===undefined)return;
  if(e.key==='Enter'||e.key===' '){e.preventDefault();select(e.target.__i);}});
rows.addEventListener('click',function(e){var b=e.target.closest('.rw');if(b)select(b.__i);});
rows.addEventListener('mouseover',function(e){
  var b=e.target.closest('.rw'); if(!b)return;
  var bb=nodes[b.__i].getBoundingClientRect(), r=box.getBoundingClientRect();
  tip.innerHTML=tipHTML(b.__i); tip.classList.add('on');
  tip.style.left=Math.max(4,Math.min(bb.left-r.left+bb.width/2-110,r.width-250))+'px';
  tip.style.top=Math.max(4,bb.top-r.top+bb.height/2-60)+'px';});
rows.addEventListener('mouseleave',hide);

var z=1,tx=0,ty=0;
function apply(){vp.setAttribute('transform','translate('+tx+' '+ty+') scale('+z+')');
  gLab.style.display=z<1.35?'none':'';
  gFill.setAttribute('stroke-width',(0.6/z).toFixed(2));}
function clamp(){var mx=W-W*z,my=H-H*z;
  tx=Math.min(0,Math.max(mx,tx)); ty=Math.min(0,Math.max(my,ty));}
function zoomTo(nz,cx,cy){nz=Math.max(1,Math.min(9,nz));
  cx=cx===undefined?W/2:cx; cy=cy===undefined?H/2:cy;
  tx=cx-(cx-tx)*(nz/z); ty=cy-(cy-ty)*(nz/z); z=nz; clamp(); apply();}
document.getElementById('zi').onclick=function(){zoomTo(z*1.6);};
document.getElementById('zo').onclick=function(){zoomTo(z/1.6);};
document.getElementById('rs').onclick=function(){z=1;tx=0;ty=0;apply();};
svg.addEventListener('wheel',function(e){e.preventDefault();
  var r=svg.getBoundingClientRect(),k=W/r.width;
  zoomTo(z*(e.deltaY<0?1.16:1/1.16),(e.clientX-r.left)*k,(e.clientY-r.top)*k);},{passive:false});
var dg=false,lx=0,ly=0;
svg.addEventListener('pointerdown',function(e){dg=true;lx=e.clientX;ly=e.clientY;
  svg.classList.add('drag');svg.setPointerCapture(e.pointerId);});
svg.addEventListener('pointermove',function(e){if(!dg)return;
  var r=svg.getBoundingClientRect(),k=W/r.width;
  tx+=(e.clientX-lx)*k; ty+=(e.clientY-ly)*k; lx=e.clientX; ly=e.clientY;
  clamp(); apply(); hide();});
function up(e){if(dg){dg=false;svg.classList.remove('drag');
  try{svg.releasePointerCapture(e.pointerId);}catch(x){}}}
svg.addEventListener('pointerup',up); svg.addEventListener('pointercancel',up);

if(window.matchMedia){
  var mq=window.matchMedia('(prefers-color-scheme: dark)');
  (mq.addEventListener?mq.addEventListener.bind(mq,'change'):mq.addListener.bind(mq))(function(){
    paint();
    document.querySelectorAll('.sw2').forEach(function(c){
      c.querySelector('i').style.background=roColor(c.getAttribute('data-ro'));});
    [].forEach.call(rows.children,function(b){
      b.querySelector('.sw').style.background=roColor(ROS[b.__i].properties.ro_name);});
  });
}
paint(); apply();
})();
