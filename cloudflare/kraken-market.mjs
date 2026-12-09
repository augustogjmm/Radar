// Public Spot statistics only. An exchange-level alternative keeps the quoted
// asset intact; a USD index/reference is never promoted to an executable USDT pair.
export const krakenHost='https://api.kraken.com/0/public';
export const krakenMinutes=Object.freeze({'15m':15,'30m':30,'1h':60,'4h':240,'1d':1440,'1wk':10080});
const val=v=>(typeof v==='number'||typeof v==='string'&&v.trim())&&Number.isFinite(Number(v))?Number(v):NaN;
export function krakenPair(symbol){
 const m=String(symbol).match(/^([A-Z0-9]{1,16}?)(USDT|USDC|USD)$/);
 if(!m)return null;
 return {id:(m[1]==='BTC'?'XBT':m[1])+m[2],quote:m[2]};
}
export function krakenBars(payload, expected){
 if(!Array.isArray(payload?.error)||payload.error.length)throw new Error('Kraken OHLC no disponible');
 const items=Object.entries(payload.result||{}).filter(([name,bars])=>name!=='last'&&Array.isArray(bars));
 if(items.length!==1||items[0][0]!==expected)throw new Error('Kraken no devolvió el par solicitado');
 const rows=[];
 for(const a of items[0][1]){
  if(!Array.isArray(a))continue;
  const [t,o,h,l,c,v]=[a[0],a[1],a[2],a[3],a[4],a[6]].map(val);
  if(![t,o,h,l,c,v].every(Number.isFinite)||t<=0||l<=0||h<Math.max(o,c)||l>Math.min(o,c)||v<0)continue;
  rows.push([t*1000,String(o),String(h),String(l),String(c),String(v)]);
 }
 if(rows.length<30)throw new Error('Kraken histórico insuficiente');
 return rows.sort((a,b)=>a[0]-b[0]);
}
export function krakenUniverse(pairs, tickers, top){
 if(!Array.isArray(pairs?.error)||pairs.error.length||!Array.isArray(tickers?.error)||tickers.error.length)throw new Error('Kraken no devolvió un universo verificable');
 const seen=new Set(),all=[];
 for(const [key,pair] of Object.entries(pairs.result||{})){
  const m=String(pair.wsname||'').match(/^([A-Z0-9]{1,16})\/USDT$/);
  if(!m||pair.status!=='online')continue;
  const baseAsset=m[1]==='XBT'?'BTC':m[1],symbol=baseAsset+'USDT',tick=tickers.result?.[key];
  const quoteVolume=val(tick?.v?.[1])*val(tick?.p?.[1]);
  if(seen.has(symbol)||!Number.isFinite(quoteVolume)||quoteVolume<=0)continue;
  seen.add(symbol);all.push({symbol,baseAsset,quoteAsset:'USDT',quoteVolume});
 }
 if(!all.length)throw new Error('Kraken sin pares Spot USDT con volumen disponible');
 all.sort((a,b)=>b.quoteVolume-a.quoteVolume||a.symbol.localeCompare(b.symbol));
 return {items:top>0?all.slice(0,top):all,totalAvailable:all.length};
}
