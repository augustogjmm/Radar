// Map only the published Argentine USD sovereign metrics. No raw dataset or
// instrument terms are re-exported; this is an end-of-day reference, never live.
export const IAMC_URL='https://www.iamc.com.ar/informesmes/';
export const IAMC_SOURCE='BYMA / IAMC';
const finite=v=>typeof v==='number'&&Number.isFinite(v);
export function parseSovereignReference(html, todayISO) {
 const match=String(html??'').match(/<script\s+id=["']payload["']\s+type=["']application\/json["']\s*>([\s\S]*?)<\/script>/i);
 if(!match)throw new Error('BYMA/IAMC: informe no disponible');
 const sheet=JSON.parse(match[1])?.tp,asOf=String(sheet?.fecha??'');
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
