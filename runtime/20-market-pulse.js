/* Explain the observed market, not a prediction. Same-window market bars only. */
((G)=>{
'use strict';
const horizons={day:{n:1,label:'Rueda',move:.25,vix:.7},week:{n:5,label:'5 ruedas',move:.85,vix:1.5},month:{n:21,label:'21 ruedas',move:2,vix:2.5}};
const fmtDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'});
const fmtUS=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const defs=[
 ['sp500','S&P 500','%',fmtUS],['nasdaq','Nasdaq Composite','%',fmtUS],
 ['vix','VIX','pts',fmtUS],['tnx','Tesoro EE. UU. 10 años','pb',fmtUS],
 ['dxy','Índice dólar','%',fmtUS],['merval','Merval en pesos','%',fmtDay]
];
const precision=new Intl.NumberFormat('es-AR',{minimumFractionDigits:2,maximumFractionDigits:2});
const integer=new Intl.NumberFormat('es-AR',{maximumFractionDigits:0});
const f=x=>typeof x==='number'&&Number.isFinite(x);
const asDate=t=>typeof t==='string'&&/^\d{4}-\d{2}-\d{2}/.test(t)?t.slice(0,10):'';
const days=(a,b)=>(Date.parse(b)-Date.parse(a))/864e5;
function obs(m,n,formatter,unit,now){
 if(!m?.ok||m.dataQuality?.state!=='verified'||!f(m.dataQuality.observedAt)||!f(m.dataQuality.ttl)||now-m.dataQuality.observedAt>m.dataQuality.ttl||m.dataQuality.observedAt>now+30000)return null;
 const byDate=new Map();
 for(const x of (m.bars||[]))if(f(x.time)&&x.time>0&&x.time*1000<=now+120000&&f(x.close)&&x.close>0)byDate.set(m.endOfDay&&asDate(x.date)?x.date:formatter.format(new Date(x.time*1000)),x.close);
 const points=[...byDate].sort(([a],[b])=>a.localeCompare(b));
 const b=points.at(-1),a=points.at(-1-n);
 if(!a||!b)return null;
 const lag=days(b[0],formatter.format(new Date(now)));
 if(!f(lag)||lag<0||lag>4)return null;
 return {asOf:b[0],from:a[0],value:b[1],prev:a[1],delta:unit==='%'?(b[1]/a[1]-1)*100:(b[1]-a[1])*(unit==='pb'?100:1),unit,source:m.source||'Fuente sin identificar',lag,session:m.endOfDay===true?'último cierre publicado':lag===0?'rueda de hoy · puede estar en curso':'última rueda disponible'};
}
function evidence(marketFor,fx,risk,key='day',now=Date.now()){
 const h=horizons[key]||horizons.day,indicators=Object.fromEntries(defs.map(([id,label,unit,fmt])=>[id,{label,q:obs(marketFor(id),h.n,fmt,unit,now)}]));
 const q=(id)=>indicators[id]?.q;
 const bench=q('sp500'),nasdaq=q('nasdaq');
 const comparable=(x,y)=>!!x&&!!y&&x.asOf===y.asOf&&x.from===y.from;
 const aligned=comparable(bench,nasdaq);
 const vol=comparable(bench,q('vix'))?q('vix'):null;
 const relevant=['sp500','nasdaq','vix','tnx','dxy'].filter(id=>comparable(bench,q(id))).length;
 let mode='incomplete',headline='Todavía no hay una lectura comparable',note='Para interpretar la dirección, Radar necesita S&P 500 y Nasdaq verificados para las mismas ruedas.';
 let next='Volvé a consultar cuando ambos índices tengan datos de la misma ventana. Verificá si la rueda está abierta.';
 if(aligned){
   const a=bench.delta,b=nasdaq.delta;
   if(a>=h.move&&b>=h.move&&(!vol||vol.delta<h.vix)){
     mode='constructive';headline='Las acciones avanzan en conjunto';note=vol?'S&P 500 y Nasdaq suben sin un repunte marcado del VIX en la misma ventana.':'S&P 500 y Nasdaq coinciden al alza. Falta una lectura comparable del VIX.';
     next='Si el VIX repunta y uno de los dos índices devuelve la suba, la señal de avance pierde respaldo.';
   }else if(a<=-h.move&&b<=-h.move){
     mode='cautious';headline='Cautela: los dos índices retroceden';note=vol?.delta>=h.vix?'Caen ambos índices y sube el VIX: las tres lecturas apuntan a cautela.':'Caen S&P 500 y Nasdaq. La volatilidad no confirma una ampliación clara de la tensión en esta ventana.';
     next='Una recuperación de ambos índices, acompañada por un VIX que deje de subir, aliviaría esta lectura.';
   }else{
     mode='mixed';headline='No hay una dirección compartida clara';note='Los dos índices se mueven en distinto sentido, con poca magnitud o sin confirmación del VIX.';
     next='Una dirección pasa a ser más clara si ambos índices se mueven en el mismo sentido y el VIX acompaña.';
   }
 }
 const mv=q('merval'),mepByDate=new Map();
 // Use the same observation dates for the comparison: never apply today's FX to an older close.
 for(const row of fx?.history||[]){
   const day=asDate(row.date||row.fecha),value=row.value??row.venta;
   if(day&&f(value)&&value>0)mepByDate.set(day,value);
 }
 const base=mv&&mepByDate.get(mv.from),end=mv&&mepByDate.get(mv.asOf);
 const realLocal=mv&&f(base)&&f(end)?((mv.value/end)/(mv.prev/base)-1)*100:null;
 const currentDay=fmtDay.format(new Date(now)),rd=asDate(risk?.date),rdLag=days(rd,currentDay);
 const riskPoint=f(risk?.value)&&risk.value>0&&risk.status!=='STALE'&&f(rdLag)&&rdLag>=0&&rdLag<=4?{value:risk.value,asOf:rd,source:risk.source||'Fuente sin identificar'}:null;
 return {h,mode,headline,note,next,asOf:aligned?bench.asOf:null,prior:aligned?bench.from:null,aligned:relevant,indicators,local:{realLocal,riskPoint}};
}
G.RadarPulseModel=Object.freeze({evidence});
if(!G.document)return;
const dayspan=d=>d?d.split('-').reverse().join('/'):'—';
const signed=(v,unit)=>f(v)?(v>0?'+':'')+(unit==='pb'?integer.format(v):precision.format(v))+(unit==='%'?' %':' '+unit):'—';
let active='day',syncPending=false;
function render(){
 const host=document.getElementById('radarMarketPulse'),cc=G.RadarGlobalCommandCenter;if(!host||!cc)return;
 const refs=cc.state.markets;
 const byId={sp500:'^GSPC',nasdaq:'^IXIC',vix:'^VIX',tnx:'^TNX',dxy:'DX-Y.NYB',merval:'^MERV'};
 const d=typeof dashboardData!=='undefined'?dashboardData:{};
 const q=evidence(id=>{
  const row=refs.get(byId[id]); if(!row?.dataQuality)return row;
  return {...row,dataQuality:G.RadarMarketData?.quality(row)||row.dataQuality};
 },d.fx?.mep,d.risk,active);
 host.dataset.mode=q.mode;
 const refresh=host.querySelector('[data-pulse-refresh]');
 refresh.disabled=cc.state.loading;refresh.textContent=cc.state.loading?'Actualizando…':'Actualizar';
 host.querySelector('[data-pulse-title]').textContent=q.headline;
 host.querySelector('[data-pulse-note]').textContent=q.note;
 host.querySelector('[data-pulse-next]').textContent=q.next;
 host.querySelector('[data-pulse-stamp]').textContent=q.asOf?`${dayspan(q.prior)} al ${dayspan(q.asOf)} · ${q.aligned}/5 referencias globales comparables`:'Esperando ruedas comparables';
 const m=q.indicators.merval.q, p=q.local.riskPoint;
 const native=m?signed(m.delta,'%')+' · '+dayspan(m.asOf)+' · '+m.session:'Sin período verificado';
 const local=host.querySelector('[data-pulse-local]');
 local.textContent=m?`Merval en pesos: ${native}. ${f(q.local.realLocal)?'Convertido a MEP: '+signed(q.local.realLocal,'%')+' en las mismas ruedas.':'Sin MEP histórico comparable para convertir ese período.'}`:'Sin serie local suficiente para esta ventana.';
 const risk=host.querySelector('[data-pulse-risk]');
 risk.textContent=p?`Riesgo país: ${integer.format(p.value)} pb · ${dayspan(p.asOf)} · ${p.source}.`:'Riesgo país sin observación reciente verificable.';
 for(const [id,{label,q:e}] of Object.entries(q.indicators)){
   const card=host.querySelector('[data-pulse-indicator="'+id+'"]');
   card.querySelector('strong').textContent=signed(e?.delta,e?.unit);
   card.querySelector('small').textContent=e?`${dayspan(e.asOf)} · ${e.session}`:'Sin dato verificable';
   card.querySelector('span').textContent=label;
   if(e)card.title=`${e.source} · ${dayspan(e.from)} al ${dayspan(e.asOf)}. No indica hora de cierre.`;else card.removeAttribute('title');
   card.dataset.sign=f(e?.delta)?e.delta>0?'up':e.delta<0?'down':'flat':'flat';
 }
 host.querySelectorAll('[data-pulse-period]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.pulsePeriod===active)));
}
function mount(){
 const root=document.getElementById('rtGlobalRadar');
 if(!root||document.getElementById('radarMarketPulse'))return;
 const node=document.createElement('section');
 node.id='radarMarketPulse';node.setAttribute('aria-labelledby','radarPulseHeading');
 node.innerHTML=`<div class="pulse-top"><p class="pulse-kicker">INFORME DE MERCADO</p><div class="pulse-horizons" role="group" aria-label="Horizonte de la lectura">${Object.entries(horizons).map(([k,h])=>`<button type="button" aria-pressed="${k===active}" data-pulse-period="${k}">${h.label}</button>`).join('')}</div></div>
 <div class="pulse-heading"><h1 id="radarPulseHeading">Pulso de mercado</h1><div class="pulse-meta"><span data-pulse-stamp>Esperando ruedas comparables</span><button type="button" data-pulse-refresh>Actualizar</button></div></div>
 <div class="pulse-hero"><div class="pulse-main" aria-live="polite"><p class="pulse-label"><i></i> LECTURA GLOBAL</p><h2 data-pulse-title>Verificando datos</h2><p data-pulse-note></p></div>
 <div class="pulse-next"><p class="pulse-label">QUÉ CAMBIARÍA ESTA LECTURA</p><p data-pulse-next>Esperando datos de mercado.</p></div></div>
 <div class="pulse-evidence" aria-label="Variaciones observadas">${defs.map(([id,label])=>`<div class="pulse-indicator" data-pulse-indicator="${id}"><span>${label}</span><strong>—</strong><small>Sin dato verificable</small></div>`).join('')}</div>
 <div class="pulse-local"><b>Argentina</b><div><p data-pulse-local>Consultando mercado local…</p><p data-pulse-risk></p></div></div>
 <details class="pulse-method"><summary>Cómo leer estos datos</summary><p>Compara la última observación diaria de cada serie con 1, 5 o 21 ruedas anteriores. S&P 500 y Nasdaq deben coincidir en ambas fechas; VIX, tasas y dólar cuentan como evidencia comparable solo si comparten esa ventana. Durante la rueda, las variaciones pueden cambiar. La lectura describe lo observado: no predice la próxima rueda ni recomienda comprar o vender.</p></details>`;
 root.prepend(node);
 node.addEventListener('click',ev=>{const refresh=ev.target.closest('[data-pulse-refresh]');if(refresh){refresh.disabled=true;refresh.textContent='Actualizando…';G.RadarGlobalCommandCenter?.refresh(true).finally(render);return;}const b=ev.target.closest('[data-pulse-period]');if(!b)return;active=b.dataset.pulsePeriod;render();});
 render();
}
function schedule(){if(syncPending)return;syncPending=true;G.requestAnimationFrame(()=>{syncPending=false;mount();render();});}
G.RadarMarketPulse=Object.freeze({render:schedule});
G.addEventListener('radar:market-brief-refresh',schedule);
G.addEventListener('radar:data-quality',schedule);
G.setInterval(()=>{if(document.visibilityState==='visible')schedule();},30000);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',schedule,{once:true});else schedule();
})(globalThis);
