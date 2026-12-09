// Map only the published Argentine USD sovereign metrics. No raw dataset or
// instrument terms are re-exported; this is an end-of-day reference, never live.
export const IAMC_URL='https://www.iamc.com.ar/informesmes/';
export const IAMC_SOURCE='BYMA / IAMC';
const finite=v=>typeof v==='number'&&Number.isFinite(v);
function parsePublishedReport(html){
 const match=String(html??'').match(/<script\s+id=["']payload["']\s+type=["']application\/json["']\s*>([\s\S]*?)<\/script>/i);
 if(!match)throw new Error('BYMA/IAMC: informe no disponible');
 return JSON.parse(match[1]);
}
export function parseSovereignReference(html, todayISO) {
 const sheet=parsePublishedReport(html)?.tp,asOf=String(sheet?.fecha??'');
 const iso=/^\d{4}-\d{2}-\d{2}$/;
 const lag=iso.test(asOf)&&iso.test(todayISO)?(Date.parse(todayISO)-Date.parse(asOf))/864e5:Infinity;
 if(!Number.isFinite(lag)||lag<0||lag>7||new Date(Date.parse(asOf)).toISOString().slice(0,10)!==asOf||!Array.isArray(sheet?.rows))throw new Error('BYMA/IAMC: fecha de rueda no verificable');
 const bonds=[];
 for(const row of sheet.rows){
  if(row?.seg!=='sob'||row?.me!=='USD'||row?.mp!=='USD'||row?.fxr!=='MEP'||!['NY','ARG'].includes(row?.ley)||!/^(?:AL|GD|AE|AN)\d{2}$/.test(row?.tk||''))continue;
  if(!finite(row.ytm)||!finite(row.dm)||row.dm<=0||!finite(row.vol)||row.vol<=0)continue;
  bonds.push({ticker:row.tk,tir:row.ytm,duration:row.dm,paridad:finite(row.par)?row.par:null,precio:null,moneda:'USD',ley:row.ley,vencimiento:iso.test(row.fv)?row.fv:null,tipo:'Bono soberano'});
 }
 if(new Set(bonds.map(x=>x.ticker)).size<2)throw new Error('BYMA/IAMC: cobertura soberana insuficiente');
 return {available:true,source:IAMC_SOURCE,sourceUrl:IAMC_URL,asOf,reference:true,basis:'Cierre BYMA 24 h valuado al MEP; no es una cotización en dólares.',bonds:bonds.sort((a,b)=>a.duration-b.duration)};
}

const canonicalDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(Date.parse(d)).toISOString().slice(0,10)===d;
const validCloseDate=(d,today)=>canonicalDate(d)&&canonicalDate(today)&&d<=today&&Date.parse(today)-Date.parse(d)<=7*864e5;
export function parseMervalCloses(html,today){
 const series=parsePublishedReport(html)?.mer, asOf=series?.fecha;
 if(!validCloseDate(asOf,today)||!Array.isArray(series?.f)||!Array.isArray(series?.ars)||
    series.f.length!==series.ars.length||series.st?.ars?.fecha!==asOf)
   throw new Error('BYMA/IAMC: fecha del Merval no verificable');
 const bars=[];
 for(let i=0;i<series.f.length;i++){
  const date=series.f[i],close=series.ars[i];
  if(!canonicalDate(date)||date>asOf||!finite(close)||close<=0||date<=(bars.at(-1)?.date??''))
   throw new Error('BYMA/IAMC: serie de cierres inválida');
  // Noon local is a chart date anchor, not an asserted trading timestamp.
  bars.push({date,time:Date.parse(date+'T15:00:00Z')/1000,close});
 }
 const tail=bars.at(-1);
 if(bars.length<22||tail?.date!==asOf||tail.close!==series.ult||tail.close!==series.st.ars.ult)
  throw new Error('BYMA/IAMC: cierres del Merval insuficientes');
 return {ok:true,available:true,asOf,date:asOf,source:IAMC_SOURCE+' · cierres ARS',sourceUrl:IAMC_URL,endOfDay:true,last:tail.close,time:tail.time,changePct:(tail.close/bars.at(-2).close-1)*100,bars:bars.slice(-750)};
}
export function convertMervalCloses(bars,mepRows){
 const fx=new Map(mepRows.filter(r=>canonicalDate(r.date)&&finite(r.value)&&r.value>0).map(r=>[r.date,r.value]));
 return bars.flatMap(b=>fx.has(b.date)?[{date:b.date,time:b.time,close:b.close/fx.get(b.date)}]:[]);
}
export function mervalMepReference(index,mepRows,today){
 const bars=convertMervalCloses(index.bars,mepRows),q=bars.at(-1),p=bars.at(-2);
 if(!p||!q||!validCloseDate(q.date,today))throw new Error('Sin cierres recientes con MEP de la misma fecha');
 const consecutive=index.bars.findIndex(b=>b.date===q.date)-index.bars.findIndex(b=>b.date===p.date)===1;
 return {available:true,value:q.close,changePct:consecutive?(q.close/p.close-1)*100:null,
  symbol:'MERVAL_MEP_EST',name:'Merval ARS convertido a MEP',source:'BYMA / IAMC + ArgentinaDatos · valor de referencia',
  date:q.date,official:false,reference:true,endOfDay:true,bars};
}
