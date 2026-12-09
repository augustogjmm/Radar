import {krakenHost,krakenMinutes,krakenPair,krakenBars,krakenUniverse} from '../cloudflare/kraken-market.mjs';
import {IAMC_URL,parseSovereignReference} from '../cloudflare/sovereign-reference.mjs';
const UA='Mozilla/5.0 RadarTecnico/5.0';
const BYMA='https://open.bymadata.com.ar/vanoms-be-core/rest/api/bymadata/free';
const BINANCE_PUBLIC='https://data-api.binance.vision';

function send(res,status,body,headers={}){
  res.statusCode=status;
  res.setHeader('content-type',typeof body==='string'?'text/plain; charset=utf-8':'application/json; charset=utf-8');
  res.setHeader('cache-control','public, max-age=0, s-maxage=60, stale-while-revalidate=300');
  for(const [k,v] of Object.entries(headers))res.setHeader(k,v);
  res.end(typeof body==='string'?body:JSON.stringify(body));
}
function arr(x){
  return Array.isArray(x)?x:
    Array.isArray(x?.results)?x.results:
    Array.isArray(x?.data)?x.data:
    Array.isArray(x?.data?.results)?x.data.results:
    Array.isArray(x?.content?.data)?x.content.data:
    x&&x.symbol?[x]:[];
}
function num(v){
  if(typeof v==='number')return Number.isFinite(v)?v:null;
  let s=String(v??'').trim().replace(/\s+/g,'').replace(/%/g,'');
  if(!s)return null;
  if(s.includes(',')&&s.includes('.')){
    if(s.lastIndexOf(',')>s.lastIndexOf('.'))s=s.replace(/\./g,'').replace(',','.');
    else s=s.replace(/,/g,'');
  }else if(s.includes(',')){
    s=s.replace(',','.');
  }
  const n=Number(s);return Number.isFinite(n)?n:null;
}
function plain(html){
  return String(html||'')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ')
    .replace(/<[^>]+>/g,' ')
    .replace(/&nbsp;|&#160;/gi,' ')
    .replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'")
    .replace(/\s+/g,' ').trim();
}
function arDate(){
  return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
}
function dateAr(v){
  const d=new Date(v);if(!Number.isFinite(d.getTime()))return String(v||'');
  return new Intl.DateTimeFormat('es-AR',{timeZone:'America/Argentina/Buenos_Aires',day:'2-digit',month:'2-digit',year:'numeric'}).format(d);
}
function spanishDateIso(day,month,year){
  const m={enero:'01',febrero:'02',marzo:'03',abril:'04',mayo:'05',junio:'06',julio:'07',agosto:'08',septiembre:'09',setiembre:'09',octubre:'10',noviembre:'11',diciembre:'12'}[String(month||'').toLowerCase()];
  return m?String(year).padStart(4,'0')+'-'+m+'-'+String(day).padStart(2,'0'):'';
}
// Public upstream reads are shared within a warm serverless instance. No failures
// or stale fallback payloads are cached; the browser owns stale-data presentation.
const upstreamCache=new Map(),upstreamPending=new Map();
let upstreamCacheBytes=0;
let coalesceRequests=true;
// A Worker cannot share in-flight network I/O between requests. Resolved public strings remain reusable.
export function useIsolatedUpstreamRequests(){coalesceRequests=false;}
async function request(url,options={}){
 const method=String(options.method||'GET').toUpperCase();
 const cacheable=method==='GET'||(method==='POST'&&url.startsWith(BYMA+'/'));
 if(!cacheable)return requestLive(url,options);
 const key=JSON.stringify([url,method,options.body??null,options.headers||{}]);
 const saved=upstreamCache.get(key);
 const retention=/[?&]interval=1(?:d|wk)(?:&|$)/.test(url)?300000:60000;
 if(saved&&Date.now()-saved.time<retention)return saved.text;
 if(coalesceRequests&&upstreamPending.has(key))return upstreamPending.get(key);
 const job=requestLive(url,options).then(text=>{
  const bytes=new TextEncoder().encode(text).byteLength;
  if(bytes>0&&bytes<=1000000){
   // JSON error envelopes with HTTP 200 must remain retryable.
   let valid=true;try{const j=JSON.parse(text);valid=!j?.error&&j?.ok!==false&&j?.s!=='error'&&!j?.chart?.error;}catch{if(!options.headers?.accept||options.headers.accept.includes('application/json'))valid=false;}
   if(valid){
    const old=upstreamCache.get(key);if(old)upstreamCacheBytes-=old.bytes;
    upstreamCache.delete(key);upstreamCache.set(key,{text,time:Date.now(),bytes});upstreamCacheBytes+=bytes;
    while(upstreamCache.size>64||upstreamCacheBytes>5000000){const oldest=upstreamCache.keys().next().value;upstreamCacheBytes-=upstreamCache.get(oldest).bytes;upstreamCache.delete(oldest);}
   }
  }
  return text;
 }).finally(()=>{if(coalesceRequests)upstreamPending.delete(key);});
 if(coalesceRequests)upstreamPending.set(key,job);return job;
}
async function requestLive(url,{method='GET',body,timeout=16000,headers={}}={}){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),timeout);
  try{
    const r=await fetch(url,{method,body:body===undefined?undefined:JSON.stringify(body),signal:c.signal,headers:{'user-agent':UA,'accept':'application/json,text/plain,*/*',...(body===undefined?{}:{'content-type':'application/json'}),...headers}});
    const text=await r.text();
    if(!r.ok)throw new Error('HTTP '+r.status+' '+text.slice(0,240));
    return text;
  }finally{clearTimeout(t)}
}
async function getJson(url,opt){return JSON.parse(await request(url,opt))}
async function postByma(endpoint,body={page_size:5000}){return JSON.parse(await request(BYMA+'/'+endpoint,{method:'POST',body,timeout:22000}))}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function postBymaRows(endpoint,bodies){
  const payloads=Array.isArray(bodies)&&bodies.length?bodies:[{page_size:5000,T1:true},{page_size:5000},{T1:true},{}];
  const errors=[];
  for(let round=0;round<2;round++){
    for(const body of payloads){
      try{
        const x=await postByma(endpoint,body),rows=arr(x);
        if(rows.length)return {rows,errors,body,round};
        errors.push(endpoint+' vacío '+JSON.stringify(body));
      }catch(e){errors.push(endpoint+' '+String(e?.message||e).slice(0,160))}
    }
    if(round===0)await wait(220);
  }
  return {rows:[],errors};
}
const ARG_EQUITY_FALLBACK=['GGAL.BA','YPFD.BA','PAMP.BA','VIST.BA','TGSU2.BA','BMA.BA','BBAR.BA','SUPV.BA','CEPU.BA','EDN.BA','TRAN.BA','TXAR.BA','ALUA.BA','LOMA.BA','COME.BA','MIRG.BA'];
const ARG_CEDEAR_FALLBACK=['AAPL.BA','NVDA.BA','MELI.BA','MSFT.BA','AMZN.BA','GOOGL.BA','META.BA','TSLA.BA','SPY.BA','QQQ.BA','KO.BA','WMT.BA','XOM.BA','JPM.BA','BRKB.BA'];
async function yahooLocalUniverse(symbols,sourcePanel){
  const u=new URL('https://radar.local/api/yahoo-batch');
  u.searchParams.set('symbols',symbols.join(','));u.searchParams.set('range','1mo');u.searchParams.set('interval','1d');
  const x=await yahooBatch(u),items=[];
  for(const q of (x.items||[])){
    if(!q?.ok)continue;
    const last=num(q.last),volume=num(q.volume)??num(q.bars?.at(-1)?.volume)??0;
    if(last===null||last<=0)continue;
    items.push({
      symbol:String(q.symbol||'').toUpperCase().replace(/\.BA$/,''),
      trade:last,closingPrice:last,changePct:num(q.changePct),volume,tradeVolume:volume,
      volumeAmount:volume>0?last*volume:0,
      settlementType:'2',denominationCcy:'ARS',
      sourcePanel,sourceSymbol:String(q.symbol||'').toUpperCase(),source:'Yahoo Finance fallback',fallback:true
    });
  }
  return items.sort((a,b)=>(b.volumeAmount||0)-(a.volumeAmount||0)||a.symbol.localeCompare(b.symbol));
}
function uniqueBest(rows){
  const m=new Map();
  for(const x of rows){
    const s=String(x?.symbol||'').trim().toUpperCase(); if(!s)continue;
    const score=(num(x.volumeAmount)||0)+(num(x.tradeVolume)||0)+(num(x.volume)||0);
    const prev=m.get(s),prevScore=prev?((num(prev.volumeAmount)||0)+(num(prev.tradeVolume)||0)+(num(prev.volume)||0)):-1;
    if(!prev||score>prevScore)m.set(s,x);
  }
  return [...m.values()];
}
async function fxCurrent(){
  let rows=[];
  try{
    const x=await getJson('https://dolarapi.com/v1/dolares',{timeout:9000});
    if(Array.isArray(x))rows=x;
  }catch{}
  if(!rows.length){
    const defs=[['oficial','https://dolarapi.com/v1/dolares/oficial'],['bolsa','https://dolarapi.com/v1/dolares/bolsa'],['contadoconliqui','https://dolarapi.com/v1/dolares/contadoconliqui']];
    const out=await Promise.allSettled(defs.map(async ([c,u])=>({...(await getJson(u,{timeout:9000})),casa:c})));
    rows=out.filter(x=>x.status==='fulfilled').map(x=>x.value);
  }
  const pick=(casa)=>{
    const x=rows.find(r=>String(r.casa||'').toLowerCase()===casa);
    return x?{compra:num(x.compra),venta:num(x.venta),changePct:num(x.variacion),fecha:x.fechaActualizacion||'',source:'DolarApi'}:{compra:null,venta:null,changePct:null,fecha:'',source:'No disponible'};
  };
  const fx={mep:pick('bolsa'),ccl:pick('contadoconliqui'),official:pick('oficial')};
  for(const [k,series] of [['mep','mep'],['ccl','ccl'],['official','official']]){
    const x=fx[k];if(x.venta===null)continue;
    if(x.changePct===null){
      try{
        const h=await history(series,5),today=String(x.fecha||arDate()).slice(0,10);
        const prev=[...h].reverse().find(r=>String(r.date)<today&&num(r.value)!==null);
        if(prev&&num(prev.value)!==0)x.changePct=(x.venta/num(prev.value)-1)*100;
      }catch{}
    }
  }
  return {updated:new Date().toISOString(),fx};
}
async function history(series,limit=240){
  const map={
    risk:['https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais','index'],
    inflation:['https://api.argentinadatos.com/v1/finanzas/indices/inflacion','index'],
    mep:['https://api.argentinadatos.com/v1/cotizaciones/dolares/bolsa','fx'],
    ccl:['https://api.argentinadatos.com/v1/cotizaciones/dolares/contadoconliqui','fx'],
    official:['https://api.argentinadatos.com/v1/cotizaciones/dolares/oficial','fx']
  };
  const spec=map[series];if(!spec)throw new Error('Serie inválida');
  const x=await getJson(spec[0],{timeout:12000});
  const rows=arr(x).map(r=>{
    const date=String(r.fecha||r.date||'').slice(0,10);
    const value=num(spec[1]==='fx'?(r.venta??r.value):(r.valor??r.value));
    return {date,value,fecha:date,valor:value};
  }).filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&r.value!==null)
    .sort((a,b)=>a.date.localeCompare(b.date));
  return rows.slice(-limit);
}
async function riskNow(){
  const hist=await history('risk',10).catch(()=>[]);
  const previousFor=(date)=>[...hist].reverse().find(r=>r.date<date)?.value??(hist.length>1?hist.at(-2)?.value:null);
  try{
    const html=await request('https://www.rava.com/cotizaciones/historico/riesgo-pais/hoy/',{timeout:9000,headers:{accept:'text/html,*/*'}});
    const t=plain(html);
    const mv=t.match(/Riesgo\s+Pa[ií]s\s+hoy\s*:?\s*([0-9]{2,5})/i)||t.match(/([0-9]{2,5})\s+puntos\s+b[aá]sicos/i);
    const md=t.match(/Actualizado\s+al\s+(\d{1,2})\s+de\s+([A-Za-zÁÉÍÓÚáéíóú]+)\s+de\s+(\d{4})/i);
    const value=mv?num(mv[1]):null,date=md?spanishDateIso(md[1],md[2],md[3]):arDate();
    if(value!==null){
      const mp=t.match(/Cierre\s+anterior\s+([0-9]{2,5})/i),previous=mp?num(mp[1]):previousFor(date);
      return {value,previous,change:value!==null&&previous!==null?value-previous:null,date,source:'Rava Bursátil · Riesgo País',fallback:false,status:'ACTUAL',verifiedAt:new Date().toISOString()};
    }
  }catch{}
  try{
    const x=await getJson('https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais/ultimo',{timeout:8000});
    const value=num(x.valor??x.value),date=String(x.fecha||x.date||'').slice(0,10)||hist.at(-1)?.date||arDate(),previous=previousFor(date);
    if(value!==null)return {value,previous,change:previous!==null?value-previous:null,date,source:'ArgentinaDatos · riesgo país',fallback:true,status:'ACTUAL',verifiedAt:new Date().toISOString()};
  }catch{}
  if(hist.length){
    const q=hist.at(-1),p=hist.length>1?hist.at(-2):null;
    return {value:q.value,previous:p?.value??null,change:p?q.value-p.value:null,date:q.date,source:'ArgentinaDatos · histórico',fallback:true,status:'STALE',verifiedAt:new Date().toISOString()};
  }
  return {value:null,previous:null,change:null,date:'',source:'No disponible',fallback:true,status:'STALE'};
}
async function inflationNow(){
  const rows=await history('inflation',240);
  return {rows:rows.map(r=>({fecha:r.date,valor:r.value})),source:'ArgentinaDatos / BCRA'};
}
async function yahoo(url){
  const s=url.searchParams.get('symbol')||'SPY',interval=url.searchParams.get('interval')||'1d',range=url.searchParams.get('range')||'6mo';
  let last='';
  for(const host of ['query1.finance.yahoo.com','query2.finance.yahoo.com']){
    try{
      const u='https://'+host+'/v8/finance/chart/'+encodeURIComponent(s)+'?interval='+encodeURIComponent(interval)+'&range='+encodeURIComponent(range)+'&includePrePost=false&events=div%2Csplits';
      return JSON.parse(await request(u,{timeout:18000,headers:{accept:'application/json'}}));
    }catch(e){last=String(e.message||e)}
  }
  throw new Error('Yahoo Finance: '+last);
}
function compactYahooChart(symbol,payload,source='Yahoo Finance'){
  const r=payload?.chart?.result?.[0];if(!r)return {symbol,ok:false,error:'Sin datos',bars:[]};
  const q=r?.indicators?.quote?.[0]||{},ts=Array.isArray(r.timestamp)?r.timestamp:[],cl=Array.isArray(q.close)?q.close:[],op=Array.isArray(q.open)?q.open:[],hi=Array.isArray(q.high)?q.high:[],lo=Array.isArray(q.low)?q.low:[],vol=Array.isArray(q.volume)?q.volume:[],bars=[];
  for(let i=0;i<Math.min(ts.length,cl.length);i++){
    const c=num(cl[i]);if(c===null)continue;
    const o=num(op[i]),h=num(hi[i]),l=num(lo[i]);
    bars.push({time:Number(ts[i]),open:o,high:h,low:l,close:c,volume:num(vol[i])});
  }
  let last=bars.at(-1)?.close??num(r?.meta?.regularMarketPrice),previous=bars.length>1?bars.at(-2)?.close:num(r?.meta?.chartPreviousClose),time=bars.at(-1)?.time??Math.floor(Date.now()/1000);
  if(last===null)return {symbol,ok:false,error:'Sin cotización',bars};
  const changePct=previous!==null&&previous!==0?(last/previous-1)*100:null;
  const volume=bars.length?num(bars.at(-1)?.volume):null;
  return {symbol,ok:true,last,previous,changePct,time,volume,bars,source};
}
async function yahooBatch(url){
  const raw=String(url.searchParams.get('symbols')||''),range=url.searchParams.get('range')||'6mo',interval=url.searchParams.get('interval')||'1d';
  const symbols=[...new Set(raw.split(',').map(x=>x.trim()).filter(Boolean))].slice(0,40);
  if(!symbols.length)throw new Error('symbols requerido');
  const encoded=symbols.map(encodeURIComponent).join(',');
  let items=[],lastErr='';
  for(const host of (url.searchParams.get('technical')==='1'?[]:['query1.finance.yahoo.com','query2.finance.yahoo.com'])){
    try{
      const u='https://'+host+'/v7/finance/spark?symbols='+encoded+'&range='+encodeURIComponent(range)+'&interval='+encodeURIComponent(interval)+'&indicators=close&includeTimestamps=true&includePrePost=false&corsDomain=finance.yahoo.com&.tsrc=finance';
      const j=JSON.parse(await request(u,{timeout:18000,headers:{accept:'application/json'}}));
      if(j?.spark?.error)throw new Error(j.spark.error.description||'Yahoo Spark error');
      const found=new Map();
      for(const x of (j?.spark?.result||[])){
        const symbol=String(x?.symbol||'').trim(),r=Array.isArray(x?.response)?x.response[0]:null;if(!symbol||!r)continue;
        const payload={chart:{result:[r]}},q=compactYahooChart(symbol,payload,'Yahoo Finance Spark');found.set(symbol,q);
      }
      items=symbols.map(symbol=>found.get(symbol)||{symbol,ok:false,error:'Sin datos en Yahoo Spark',bars:[]});
      if(items.some(x=>x.ok))break;
    }catch(e){lastErr=String(e.message||e);items=[]}
  }
  if(!items.length||!items.some(x=>x.ok)){
    const out=[];
    for(let i=0;i<symbols.length;i+=6){
      out.push(...await Promise.allSettled(symbols.slice(i,i+6).map(async symbol=>{
        const u=new URL('https://radar.local/api/yahoo');u.searchParams.set('symbol',symbol);u.searchParams.set('range',range);u.searchParams.set('interval',interval);
        return compactYahooChart(symbol,await yahoo(u),'Yahoo Finance Chart');
      })));
    }
    items=out.map((r,i)=>r.status==='fulfilled'?r.value:{symbol:symbols[i],ok:false,error:String(r.reason?.message||r.reason||lastErr||'Yahoo sin datos'),bars:[]});
  }
  return {source:'Yahoo Finance',updated:new Date().toISOString(),count:items.length,items};
}
function cryptoBaseAsset(symbol){
  const s=String(symbol||'').replace(/[\/-]/g,'').toUpperCase();
  for(const q of ['FDUSD','USDT','USDC','BUSD','USD']){
    if(s.endsWith(q)&&s.length>q.length)return s.slice(0,-q.length);
  }
  return s;
}
function yahooCryptoSpec(interval){
  const x=String(interval||'1h').toLowerCase();
  if(x==='15m')return {interval:'15m',range:'60d',aggregateSeconds:0};
  if(x==='30m')return {interval:'30m',range:'60d',aggregateSeconds:0};
  if(x==='4h')return {interval:'1h',range:'6mo',aggregateSeconds:4*3600};
  if(x==='1d')return {interval:'1d',range:'5y',aggregateSeconds:0};
  if(x==='1wk')return {interval:'1wk',range:'10y',aggregateSeconds:0};
  return {interval:'1h',range:'3mo',aggregateSeconds:0};
}
function yahooCryptoRows(payload,aggregateSeconds=0){
  const r=payload?.chart?.result?.[0],q=r?.indicators?.quote?.[0],ts=Array.isArray(r?.timestamp)?r.timestamp:[];
  if(!r||!q||!ts.length)throw new Error('Yahoo Crypto sin histórico');
  let bars=[];
  for(let i=0;i<ts.length;i++){
    const open=num(q.open?.[i]),high=num(q.high?.[i]),low=num(q.low?.[i]),close=num(q.close?.[i]),volume=num(q.volume?.[i])||0,time=Number(ts[i]);
    if(!Number.isFinite(time)||[open,high,low,close].some(v=>v===null))continue;
    bars.push({time,open,high,low,close,volume});
  }
  if(aggregateSeconds>0){
    const groups=new Map();
    for(const b of bars){
      const key=Math.floor(b.time/aggregateSeconds)*aggregateSeconds,g=groups.get(key);
      if(!g)groups.set(key,{time:key,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume});
      else{g.high=Math.max(g.high,b.high);g.low=Math.min(g.low,b.low);g.close=b.close;g.volume+=b.volume}
    }
    bars=[...groups.values()].sort((a,b)=>a.time-b.time);
  }
  if(bars.length<30)throw new Error('Yahoo Crypto histórico insuficiente');
  return bars.slice(-1000).map(b=>[b.time*1000,String(b.open),String(b.high),String(b.low),String(b.close),String(b.volume)]);
}
async function yahooCryptoKlines(symbol,interval){
  const base=cryptoBaseAsset(symbol);
  if(!base)throw new Error('Símbolo crypto inválido');
  const spec=yahooCryptoSpec(interval),u=new URL('https://radar.local/api/yahoo');
  u.searchParams.set('symbol',base+'-USD');u.searchParams.set('interval',spec.interval);u.searchParams.set('range',spec.range);
  return yahooCryptoRows(await yahoo(u),spec.aggregateSeconds);
}
async function cryptoKlinesDetailed(url, runtime){
  const symbol=(url.searchParams.get('symbol')||'BTCUSDT').replace(/[\/-]/g,'').toUpperCase(),interval=url.searchParams.get('interval')||'1h';
  const bins=async()=>{
    const rows=await getJson(BINANCE_PUBLIC+'/api/v3/klines?symbol='+encodeURIComponent(symbol)+'&interval='+encodeURIComponent(interval)+'&limit=1000',{timeout:7500});
    if(!Array.isArray(rows)||rows.length<30)throw new Error('Binance histórico insuficiente');
    return {rows,source:'Binance Spot',fallback:false};
  };
  const kraken=async()=>{
    const pair=krakenPair(symbol),minutes=krakenMinutes[interval];
    if(!pair||!minutes)throw new Error('Par o temporalidad no disponible en Kraken');
    const raw=await getJson(krakenHost+'/OHLC?pair='+pair.id+'&interval='+minutes,{timeout:7500});
    return {rows:krakenBars(raw,pair.id),source:'Kraken Spot',fallback:false};
  };
  const errors=[];
  for(const provider of runtime==='cloudflare-workers'?[kraken,bins]:[bins,kraken]){
    try{return await provider()}catch(e){errors.push(String(e?.message||e).slice(0,180));}
  }
  try{
    const rows=await yahooCryptoKlines(symbol,interval);
    return {rows,source:'Yahoo Finance Crypto',fallback:true,primaryError:errors.join(' | ')};
  }catch(e){
    throw new Error('Crypto sin proveedor disponible: '+[...errors,String(e?.message||e)].join(' | '));
  }
}
async function coinGeckoUniverse(url,primaryError=''){
  const top=Math.max(0,Number(url.searchParams.get('top'))||0),limit=Math.min(100,Math.max(top||60,30));
  const rows=await getJson('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=volume_desc&per_page='+limit+'&page=1&sparkline=false',{timeout:18000});
  if(!Array.isArray(rows)||!rows.length)throw new Error('CoinGecko sin universo');
  const stable=new Set(['USDT','USDC','DAI','FDUSD','TUSD','USDE','PYUSD','USDS','USD1']);
  const seen=new Set(),items=[];
  for(const x of rows){
    const base=String(x?.symbol||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
    if(!base||stable.has(base)||seen.has(base))continue;
    seen.add(base);
    items.push({symbol:base+'USDT',baseAsset:base,quoteAsset:'USDT',quoteVolume:Number(x?.total_volume)||0});
  }
  const totalAvailable=items.length,cut=top>0?items.slice(0,top):items;
  return {source:'CoinGecko markets fallback',fallback:true,primaryError,updated:new Date().toISOString(),count:cut.length,totalAvailable,top,items:cut};
}
async function yahooCryptoUniverse(url,errors=[]){
  const top=Math.max(0,Number(url.searchParams.get('top'))||0);
  const bases=['BTC','ETH','SOL','XRP','BNB','DOGE','ADA','TRX','AVAX','LINK','BCH','LTC','DOT','UNI','NEAR','APT','ATOM','FIL','ETC','ARB','OP'];
  const symbols=bases.map(x=>x+'-USD'),u=new URL('https://radar.local/api/yahoo-batch');
  u.searchParams.set('symbols',symbols.join(','));u.searchParams.set('range','5d');u.searchParams.set('interval','1d');
  const batch=await yahooBatch(u),available=new Set((batch.items||[]).filter(x=>x.ok).map(x=>String(x.symbol||'').replace('-USD','').toUpperCase()));
  let items=bases.filter(x=>available.has(x)).map(base=>({symbol:base+'USDT',baseAsset:base,quoteAsset:'USDT',quoteVolume:null}));
  if(!items.length)throw new Error('Yahoo Crypto sin universo');
  const totalAvailable=items.length;if(top>0)items=items.slice(0,top);
  return {source:'Yahoo Finance curated crypto fallback',fallback:true,providerErrors:errors,updated:new Date().toISOString(),count:items.length,totalAvailable,top,items};
}
async function binanceUniverse(url,runtime){
  const top=Math.max(0,Number(url.searchParams.get('top'))||0);
  const fetchBinanceUniverse=async()=>{
    const [ex,tickers]=await Promise.all([
      getJson(BINANCE_PUBLIC+'/api/v3/exchangeInfo',{timeout:9000}),
      getJson(BINANCE_PUBLIC+'/api/v3/ticker/24hr',{timeout:9000})
    ]);
    const vol=new Map((Array.isArray(tickers)?tickers:[]).map(x=>[x.symbol,Number(x.quoteVolume)||0]));
    let items=(ex.symbols||[]).filter(x=>x.status==='TRADING'&&x.quoteAsset==='USDT'&&x.isSpotTradingAllowed!==false).map(x=>({symbol:x.symbol,baseAsset:x.baseAsset,quoteAsset:x.quoteAsset,quoteVolume:vol.get(x.symbol)||0})).sort((a,b)=>b.quoteVolume-a.quoteVolume||a.symbol.localeCompare(b.symbol));
    const totalAvailable=items.length;if(top>0)items=items.slice(0,top);
    if(!items.length)throw new Error('Binance universo vacío');
    return {source:'Binance Spot exchangeInfo',fallback:false,updated:new Date().toISOString(),count:items.length,totalAvailable,top,items};
  };
  const fetchKrakenUniverse=async()=>{
    const [pairs,tickers]=await Promise.all([getJson(krakenHost+'/AssetPairs',{timeout:9000}),getJson(krakenHost+'/Ticker',{timeout:9000})]);
    const {items,totalAvailable}=krakenUniverse(pairs,tickers,top);
    return {source:'Kraken Spot',fallback:false,updated:new Date().toISOString(),count:items.length,totalAvailable,top,items};
  };
  const errors=[];
  for (const provider of runtime==='cloudflare-workers'?[fetchKrakenUniverse,fetchBinanceUniverse]:[fetchBinanceUniverse,fetchKrakenUniverse]){
    try{return await provider()}catch(e){errors.push(String(e?.message||e).slice(0,180));}
  }
  try{return await coinGeckoUniverse(url,errors.join(' | '))}
  catch(e){return await yahooCryptoUniverse(url,[...errors,String(e?.message||e)])}
}
async function bymaEquities(url){
  const mode=url.searchParams.get('mode')||'all';
  const l=await postBymaRows('leading-equity',[{T1:true,page_size:5000},{page_size:5000},{T1:true},{}]);
  const g=await postBymaRows('general-equity',[{T1:true,page_size:5000},{page_size:5000},{T1:true},{}]);
  const leading=l.rows||[],general=g.rows||[],errors=[...(l.errors||[]),...(g.errors||[])];
  const leadingSet=new Set(leading.map(x=>String(x.symbol||'').toUpperCase()));
  let items=uniqueBest([...leading,...general].filter(x=>!x.securityType||x.securityType==='CS').filter(x=>!x.market||x.market==='BYMA').filter(x=>!x.denominationCcy||String(x.denominationCcy).toUpperCase()==='ARS')).map(x=>({symbol:String(x.symbol).toUpperCase(),trade:num(x.trade),closingPrice:num(x.closingPrice),volume:num(x.volume),tradeVolume:num(x.tradeVolume),volumeAmount:num(x.volumeAmount),settlementType:String(x.settlementType??''),denominationCcy:String(x.denominationCcy||''),sourcePanel:leadingSet.has(String(x.symbol||'').toUpperCase())?'Lider':'General',source:'Open BYMADATA'})).sort((a,b)=>(b.volumeAmount||0)-(a.volumeAmount||0)||a.symbol.localeCompare(b.symbol));
  let fallback=false,source='Open BYMADATA leading-equity + general-equity';
  if(!items.length){
    items=await yahooLocalUniverse(ARG_EQUITY_FALLBACK,'Fallback');
    fallback=items.length>0;
    if(fallback)source='Yahoo Finance fallback · curated BYMA equities';
  }
  if(mode==='leading'&&!fallback)items=items.filter(x=>x.sourcePanel==='Lider');
  if(mode==='general'&&!fallback)items=items.filter(x=>x.sourcePanel==='General');
  return {source,updated:new Date().toISOString(),mode,count:items.length,leadingCount:leadingSet.size,generalCount:new Set(general.map(x=>x.symbol)).size,fallback,errors,items};
}
async function bymaCedears(url){
  const liquidOnly=url.searchParams.get('liquid')==='1';
  const r=await postBymaRows('cedears',[{page_size:5000,T1:true},{page_size:5000},{T1:true},{}]);
  let rows=r.rows||[];
  const ars=rows.filter(x=>!x.denominationCcy||String(x.denominationCcy).toUpperCase()==='ARS');if(ars.length)rows=ars;
  const settled=rows.filter(x=>!x.settlementType||String(x.settlementType)==='2');if(settled.length)rows=settled;
  let items=uniqueBest(rows).map(x=>({symbol:String(x.symbol||'').toUpperCase(),trade:num(x.trade),closingPrice:num(x.closingPrice),volume:num(x.volume),tradeVolume:num(x.tradeVolume),volumeAmount:num(x.volumeAmount),tradeHour:String(x.tradeHour||''),settlementType:String(x.settlementType||''),denominationCcy:String(x.denominationCcy||''),source:'Open BYMADATA'})).sort((a,b)=>(b.volumeAmount||0)-(a.volumeAmount||0)||a.symbol.localeCompare(b.symbol));
  let fallback=false,source='Open BYMADATA /cedears';
  if(!items.length){
    items=await yahooLocalUniverse(ARG_CEDEAR_FALLBACK,'CEDEAR fallback');
    fallback=items.length>0;
    if(fallback)source='Yahoo Finance fallback · curated CEDEAR universe';
  }
  const liquidCount=items.filter(x=>(x.volume||0)>0||(x.tradeVolume||0)>0||(x.volumeAmount||0)>0).length;
  if(liquidOnly&&liquidCount)items=items.filter(x=>(x.volume||0)>0||(x.tradeVolume||0)>0||(x.volumeAmount||0)>0);
  return {source,updated:new Date().toISOString(),liquidOnly,liquidCount,count:items.length,rawCount:rows.length,filterMode:fallback?'YAHOO_FALLBACK':'WEB+ARS+24hs',fallback,errors:r.errors||[],items};
}

function cedearTechnicalAnalysis(bars){
  const closes=(bars||[]).map(x=>num(x?.close)).filter(x=>x!==null&&Number.isFinite(x));
  if(closes.length<8)return{kind:'wait',label:'SEGUIMIENTO',oppScore:42,setup:'Histórico insuficiente',trend:'Lateral'};
  const last=closes.at(-1);
  const ma5=closes.slice(-5).reduce((a,b)=>a+b,0)/Math.min(5,closes.length);
  const ma20=closes.slice(-20).reduce((a,b)=>a+b,0)/Math.min(20,closes.length);
  const previous=closes.slice(-20,-1),hi20=previous.length?Math.max(...previous):last,lo20=previous.length?Math.min(...previous):last;
  const mom5=closes.length>5&&closes.at(-6)?(last/closes.at(-6)-1)*100:0;
  if(last>hi20&&ma5>ma20&&mom5>1)return{kind:'buy',label:'OPORTUNIDAD',oppScore:88,setup:'Ruptura con momentum',trend:'Alcista'};
  if(ma5>ma20&&mom5>.25)return{kind:'near',label:'POSIBLE',oppScore:72,setup:'Tendencia alcista',trend:'Alcista'};
  if(last<lo20||(ma5<ma20&&mom5<-1))return{kind:'sell',label:'EVITAR',oppScore:22,setup:'Presión bajista',trend:'Bajista'};
  return{kind:'wait',label:'SEGUIMIENTO',oppScore:50,setup:'Esperar confirmación',trend:ma5>=ma20?'Alcista':'Lateral'};
}
async function bymaCedearsAnalysis(url){
  const force=url.searchParams.get('fresh')==='1';
  const u=new URL('https://radar.local/api/byma/cedears');u.searchParams.set('liquid','1');
  const universe=await bymaCedears(u);
  const liquid=(universe.items||[]).filter(x=>(num(x.volume)||0)>0||(num(x.tradeVolume)||0)>0||(num(x.volumeAmount)||0)>0);
  if(!liquid.length)return{source:universe.source,updated:new Date().toISOString(),count:0,liquidCount:0,fallback:!!universe.fallback,items:[]};

  const chunks=[];
  for(let i=0;i<liquid.length;i+=40)chunks.push(liquid.slice(i,i+40));
  const batchResults=await Promise.allSettled(chunks.map(async chunk=>{
    const b=new URL('https://radar.local/api/yahoo-batch');
    b.searchParams.set('symbols',chunk.map(x=>String(x.symbol||'').toUpperCase()+'.BA').join(','));
    b.searchParams.set('range','6mo');b.searchParams.set('interval','1d');
    if(force)b.searchParams.set('fresh','1');
    return yahooBatch(b);
  }));
  const market=new Map();
  for(const result of batchResults){
    if(result.status!=='fulfilled')continue;
    for(const q of (result.value?.items||[])){
      const raw=String(q?.symbol||'').toUpperCase(),symbol=raw.replace(/\.BA$/,'');
      if(symbol)market.set(symbol,q);
    }
  }
  const items=liquid.map(panel=>{
    const symbol=String(panel.symbol||'').toUpperCase(),q=market.get(symbol);
    const bars=(q?.bars||[]).slice(-60).map(b=>({time:Number(b.time),close:num(b.close),volume:num(b.volume)||0})).filter(b=>Number.isFinite(b.time)&&b.close!==null&&Number.isFinite(b.close));
    const analysis=cedearTechnicalAnalysis(bars);
    const last=num(panel.trade??panel.closingPrice)??num(q?.last);
    const changePct=num(q?.changePct);
    return{
      ...panel,
      symbol,
      trade:last,
      closingPrice:last,
      changePct,
      bars,
      analysis,
      historySource:q?.source||'Sin histórico externo',
      historyOk:bars.length>=8,
      source:panel.source||universe.source
    };
  }).sort((a,b)=>(num(b.volumeAmount)||0)-(num(a.volumeAmount)||0)||String(a.symbol).localeCompare(String(b.symbol)));
  return{
    source:universe.source+' + Yahoo Finance histórico',
    updated:new Date().toISOString(),
    count:items.length,
    liquidCount:liquid.length,
    fallback:!!universe.fallback,
    analyzedCount:items.filter(x=>x.historyOk).length,
    items
  };
}

function aggregateBymaUdf(j,mode){
  if(!j||j.s!=='ok'||!Array.isArray(j.t)||!j.t.length||!['week','month'].includes(mode))return j;
  const groups=new Map();
  for(let i=0;i<j.t.length;i++){
    const time=Number(j.t[i]),open=num(j.o?.[i]),high=num(j.h?.[i]),low=num(j.l?.[i]),close=num(j.c?.[i]),volume=num(j.v?.[i])||0;
    if(!Number.isFinite(time)||[open,high,low,close].some(x=>x===null))continue;
    const d=new Date(time*1000);
    let key;
    if(mode==='week'){
      const day=(d.getUTCDay()+6)%7;
      const monday=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()-day));
      key=monday.toISOString().slice(0,10);
    }else key=d.toISOString().slice(0,7);
    const g=groups.get(key);
    if(!g)groups.set(key,{time,open,high,low,close,volume});
    else{
      g.high=Math.max(g.high,high);g.low=Math.min(g.low,low);g.close=close;g.volume+=volume;
    }
  }
  const bars=[...groups.values()].sort((a,b)=>a.time-b.time);
  return {s:'ok',t:bars.map(x=>x.time),o:bars.map(x=>x.open),h:bars.map(x=>x.high),l:bars.map(x=>x.low),c:bars.map(x=>x.close),v:bars.map(x=>x.volume)};
}
async function bymaHistory(url){
  const symbol=String(url.searchParams.get('symbol')||'').toUpperCase().replace('.BA',''),days=Math.max(30,Number(url.searchParams.get('days'))||7300),tf=String(url.searchParams.get('tf')||'short').toLowerCase();
  if(!symbol)throw new Error('Ticker vacío');
  const from=Math.floor((Date.now()-days*86400000)/1000),to=Math.floor((Date.now()+86400000)/1000);
  const daily=await getJson(BYMA+'/chart/historical-series/history?symbol='+encodeURIComponent(symbol+' 24HS')+'&resolution=D&from='+from+'&to='+to,{timeout:18000});
  if(tf==='medium')return aggregateBymaUdf(daily,'week');
  if(tf==='macro')return aggregateBymaUdf(daily,'month');
  return daily;
}
async function bymaQuote(url){
  const symbol=String(url.searchParams.get('symbol')||'').toUpperCase().replace('.BA','');if(!symbol)throw new Error('Ticker vacío');
  const x=await postByma('bnown/fichatecnica/especies/cotizacion',{symbol,settlementType:'2'});
  const rows=arr(x);if(!rows.length)throw new Error('BYMA no devolvió cotización para '+symbol);
  return {quote:rows[0],serverTime:Math.floor(Date.now()/1000)};
}
async function bymaFixedIncome(url){
  const kind=(url.searchParams.get('kind')||'all').toLowerCase(),currency=(url.searchParams.get('currency')||'ALL').toUpperCase(),liquid=url.searchParams.get('liquid')==='1';
  const pub=await postBymaRows('public-bonds',[{page_size:5000,T1:true},{page_size:5000},{T1:true},{}]);
  const on=await postBymaRows('negociable-obligations',[{page_size:5000,T1:true},{page_size:5000},{T1:true},{}]);
  const publicRows=pub.rows||[],onRows=on.rows||[];
  const isLetterSymbol=s=>/^S[A-Z0-9]{4}$/.test(s)||/^T(?:[0-9]{2}[A-Z][0-9]|[0-9][A-Z][0-9])$/.test(s);
  const publicCategory=s=>{
    if(isLetterSymbol(s))return'LECAP/BONCAP';
    if(/^T?ZX|^X\d|^TX\d/.test(s))return'CER';
    if(/^D[A-Z0-9]/.test(s))return'Dollar-linked';
    if(/^TT[SD]/.test(s))return'Dual';
    return'Bono soberano';
  };
  const norm=(x,type)=>{
    const symbol=String(x.symbol||'').trim().toUpperCase();
    return {symbol,type,category:type==='on'?'ON':publicCategory(symbol),securityType:String(x.securityType||''),denominationCcy:String(x.denominationCcy||''),settlementType:String(x.settlementType||''),maturityDate:String(x.maturityDate||''),daysToMaturity:num(x.daysToMaturity),trade:num(x.trade),closingPrice:num(x.closingPrice),volume:num(x.volume),tradeVolume:num(x.tradeVolume),volumeAmount:num(x.volumeAmount)};
  };
  const publicItems=uniqueBest(publicRows.map(x=>norm(x,'bond')).filter(x=>x.symbol));
  const onItems=uniqueBest(onRows.map(x=>norm(x,'on')).filter(x=>x.symbol));
  let items=[...publicItems,...onItems];
  if(kind==='on')items=items.filter(x=>x.type==='on');
  else if(kind==='letters')items=items.filter(x=>x.type==='bond'&&x.category==='LECAP/BONCAP');
  else if(kind==='sovereign')items=items.filter(x=>x.type==='bond'&&x.category!=='LECAP/BONCAP');
  else if(kind==='public')items=items.filter(x=>x.type==='bond');
  else if(kind!=='all')items=items.filter(x=>x.type==='bond');
  if(currency!=='ALL')items=items.filter(x=>String(x.denominationCcy).toUpperCase()===currency);
  if(liquid)items=items.filter(x=>(x.volume||0)>0||(x.tradeVolume||0)>0||(x.volumeAmount||0)>0);
  items=uniqueBest(items).sort((a,b)=>(b.volumeAmount||0)-(a.volumeAmount||0)||a.symbol.localeCompare(b.symbol));

  let source='Open BYMADATA public-bonds + negociable-obligations',fallback=false,liquidityVerified=true;
  if(!items.length&&['all','public','sovereign'].includes(kind)){
    try{
      const curve=await primaryFixedIncomeCurve();
      const fallbackItems=(curve.bonds||[]).map(b=>({
        symbol:String(b.ticker||'').toUpperCase(),
        type:'bond',
        category:'Bono soberano',
        securityType:'BOND',
        denominationCcy:String(b.moneda||'USD').toUpperCase(),
        settlementType:'2',
        maturityDate:String(b.vencimiento||''),
        daysToMaturity:null,
        trade:Number.isFinite(num(b.precio))?num(b.precio):null,
        closingPrice:Number.isFinite(num(b.precio))?num(b.precio):null,
        volume:null,tradeVolume:null,volumeAmount:null,
        tir:num(b.tir),duration:num(b.duration),paridad:num(b.paridad),
        fallback:true,source:curve.source
      })).filter(x=>x.symbol&&(currency==='ALL'||x.denominationCcy===currency));
      if(fallbackItems.length){
        items=fallbackItems;
        source=curve.source+' · fallback del universo BYMA';
        fallback=true;
        liquidityVerified=false;
      }
    }catch(e){
      (pub.errors||[]).push('fallback curva soberana '+String(e?.message||e).slice(0,180));
    }
  }
  return {source,updated:new Date().toISOString(),count:items.length,publicCount:publicItems.length,onCount:onItems.length,kind,currency,liquidOnly:liquid,liquidityVerified,fallback,errors:[...(pub.errors||[]),...(on.errors||[])],items};
}
async function cedearPrograms(){
  const html=await request('https://www.comafi.com.ar/Programas-CEDEARs-2483.note.aspx',{timeout:18000,headers:{accept:'text/html,*/*'}});
  const clean=s=>String(s||'').replace(/<[^>]+>/gs,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(Number(n))).replace(/\s+/g,' ').trim();
  const items=[];
  for(const rm of html.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gis)){
    const cells=[...rm[1].matchAll(/<t[dh]\b[^>]*>(.*?)<\/t[dh]>/gis)].map(x=>clean(x[1])); if(cells.length<7)continue;
    const m=String(cells[2]).match(/(\d+(?:[.,]\d+)?)\s*:\s*(\d+(?:[.,]\d+)?)/);if(!m)continue;
    const cedears=Number(m[1].replace(',','.')),underlyingUnits=Number(m[2].replace(',','.'));if(!(cedears>0&&underlyingUnits>0))continue;
    const symbol=String(cells[5]||'').trim().toUpperCase().replace(/\*+$/,'');let underlying=String(cells[6]||'').trim().toUpperCase().replace(/\s+EQUITY$/,'').trim();
    const mm=underlying.match(/^([A-Z0-9.\-]{1,12})\s+(US|UN|UW|UQ|UR|UA|LI|LN|GY|GR|FP|IM|SM|NA|HK|JP|CN)$/);if(mm)underlying=mm[1];
    if(symbol)items.push({symbol,underlying,program:cells[0],ratioText:cells[2],cedears,underlyingUnits,ratioFactor:cedears/underlyingUnits,sector:cells[12]||'',source:'Banco Comafi · Programas CEDEARs'});
  }
  const seen=new Set(),unique=[];for(const x of items.sort((a,b)=>a.symbol.localeCompare(b.symbol)))if(!seen.has(x.symbol)){seen.add(x.symbol);unique.push(x)}
  return {source:'Banco Comafi · Programas CEDEARs',sourceUrl:'https://www.comafi.com.ar/Programas-CEDEARs-2483.note.aspx',updated:new Date().toISOString(),count:unique.length,items:unique};
}
async function fred(series,range='1y'){
  const csv=await request('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+encodeURIComponent(series),{timeout:16000,headers:{accept:'text/csv,*/*'}});
  const lines=csv.trim().split(/\r?\n/).slice(1),days={'1mo':31,'3mo':93,'6mo':186,'1y':366,'2y':732,'5y':1830,'10y':3660}[range]||366;
  const cutoff=Date.now()-days*86400000,rows=[];
  for(const line of lines){const [date,val]=line.split(','),value=num(val),ms=Date.parse(date);if(ms>=cutoff&&value!==null)rows.push({date,value,time:Math.floor(ms/1000),close:value})}
  return rows;
}
async function treasuryCurve(){
  const defs=[['1M','DGS1MO'],['3M','DGS3MO'],['6M','DGS6MO'],['1Y','DGS1'],['2Y','DGS2'],['3Y','DGS3'],['5Y','DGS5'],['7Y','DGS7'],['10Y','DGS10'],['20Y','DGS20'],['30Y','DGS30']];
  const settled=await Promise.allSettled(defs.map(async ([tenor,series])=>{const r=await fred(series,'1mo'),z=r.at(-1);return z?{tenor,value:z.value,date:z.date,series}:null}));
  const curve=settled.filter(x=>x.status==='fulfilled'&&x.value).map(x=>x.value);
  return {source:'FRED / U.S. Treasury',updated:new Date().toISOString(),curve,points:curve.map(x=>({label:x.tenor,yield:x.value,date:x.date,series:x.series}))};
}
async function lastSeries(url,source){
  try{
    const rows=arr(await getJson(url,{timeout:10000})).map(x=>({date:String(x.fecha||x.date||'').slice(0,10),value:num(x.valor??x.value)})).filter(x=>x.value!==null).sort((a,b)=>a.date.localeCompare(b.date));
    const q=rows.at(-1);return q?{value:q.value,date:q.date,source}:null;
  }catch{return null}
}
async function caucionByma(){
  try{
    const x=await postByma('cauciones',{page_size:5000});
    const rows=arr(x).map(r=>{
      const value=num(r.vwap_price??r.vwapPrice??r.vwap??r.trade??r.closing_price??r.closingPrice);
      const currency=String(r.currency??r.denominationCcy??r.currencyCode??'').toUpperCase();
      const symbol=String(r.symbol??'').toUpperCase();
      const settle=String(r.settlDate??r.settlementDate??r.settlement_date??'').replace(/\D/g,'');
      let days=999;
      if(/^\d{8}$/.test(settle)){
        const dt=Date.UTC(Number(settle.slice(0,4)),Number(settle.slice(4,6))-1,Number(settle.slice(6,8)));
        days=Math.max(0,Math.round((dt-Date.now())/86400000));
      }
      return {value,currency,symbol,days,date:String(r.Date??r.date??arDate())};
    }).filter(r=>r.value!==null&&r.value>0&&r.value<300&&(r.currency==='ARS'||!r.currency));
    if(!rows.length)return null;
    rows.sort((a,b)=>(a.symbol==='PESOS'?0:1)-(b.symbol==='PESOS'?0:1)||Math.abs(a.days-1)-Math.abs(b.days-1));
    const q=rows[0];
    return {value:q.value,date:q.date,source:'Open BYMADATA · caución ARS'};
  }catch{return null}
}
async function localRates(){
  let catalog=null;
  try{catalog=await getJson('https://api.bcra.gob.ar/estadisticas/v4.0/Monetarias?Limit=3000',{timeout:12000,headers:{'accept-language':'es-AR'}})}catch{}
  const bcra=(id,min,max)=>{
    const r=arr(catalog).find(x=>Number(x.idVariable)===id),value=num(r?.ultValorInformado);
    return r&&value!==null&&value>=min&&value<=max?{value,date:dateAr(r.ultFechaInformada),source:'BCRA API v4.0',idVariable:id}:null;
  };
  let tamar=bcra(44,0,300),badlar=bcra(7,0,300),tm20=bcra(8,0,300),cer=bcra(30,0,100000),uva=bcra(31,0,1000000);
  if(!tamar||!badlar||!tm20){
    try{
      const t=plain(await request('https://www.bcra.gob.ar/principales-variables/',{timeout:10000,headers:{accept:'text/html,*/*'}}));
      const page=(label)=>{
        const safe=String(label).replace(/[-/\\^$*+?.()|[\]{}]/g,'\\$&'),m=t.match(new RegExp(safe+'\\s*\\(en\\s*%\\s*n\\.?a\\.?\\)\\s*(\\d{2}\\/\\d{2}\\/\\d{4})\\s*([0-9]+(?:[\\.,][0-9]+)?)','i')),value=m?num(m[2]):null;
        return value!==null&&value>0&&value<300?{value,date:m[1],source:'BCRA Principales Variables'}:null;
      };
      tamar=tamar||page('TAMAR en pesos de bancos privados');
      badlar=badlar||page('BADLAR en pesos de bancos privados');
      tm20=tm20||page('TM20 en pesos de bancos privados');
    }catch{}
  }
  const deposit30=tm20||await lastSeries('https://api.argentinadatos.com/v1/finanzas/tasas/depositos30Dias','ArgentinaDatos / BCRA · depósitos 30d');
  uva=uva||await lastSeries('https://api.argentinadatos.com/v1/finanzas/indices/uva','ArgentinaDatos / BCRA · UVA');
  let caucion=null;
  try{
    const t=plain(await request('https://www.byma.com.ar/',{timeout:9000,headers:{accept:'text/html,*/*'}})),m=t.match(/[IÍ]ndice\s+Cauci[oó]n\s+BYMA\s+([0-9]+(?:[\.,][0-9]+)?)/i),value=m?num(m[1]):null;
    if(value!==null&&value>0&&value<300)caucion={value,date:dateAr(new Date()),source:'BYMA · Índice Caución BYMA'};
  }catch{}
  if(!caucion)caucion=await caucionByma();
  const values=[caucion,tamar,badlar,tm20||deposit30,cer,uva],available=values.filter(Boolean).length;
  return {source:available?'BCRA API v4.0 · BYMA · ArgentinaDatos':'Fuentes oficiales no disponibles',updated:new Date().toISOString(),available,caucion,tamar,badlar,tm20,deposit30,cer,uva};
}
async function mervalUsd(){
  let value=null,changePct=null,source='',date='';
  try{
    const from=Math.floor((Date.now()-20*86400000)/1000),to=Math.floor((Date.now()+86400000)/1000);
    const j=await getJson(BYMA+'/chart/index-historical-series/history?symbol=SPMERVDT&resolution=D&from='+from+'&to='+to,{timeout:15000});
    const ts=Array.isArray(j?.t)?j.t:[],cl=Array.isArray(j?.c)?j.c:[],bars=[];
    for(let i=0;i<Math.min(ts.length,cl.length);i++){const c=num(cl[i]);if(c!==null)bars.push({time:Number(ts[i]),close:c})}
    const q=bars.at(-1),p=bars.length>1?bars.at(-2):null;
    if(q){
      value=q.close;
      changePct=p&&p.close?(q.close/p.close-1)*100:null;
      date=new Date(q.time*1000).toISOString().slice(0,10);
      source='Open BYMADATA · SPMERVDT';
    }
  }catch{}
  if(value===null||value<=0){
    try{
      const t=plain(await request('https://www.byma.com.ar/',{timeout:9000,headers:{accept:'text/html,*/*'}})),m=t.match(/S&P\s+Merval\s+USD\s+([0-9\.,]+)\s+([+-]?[0-9\.,]+)/i);
      if(m){value=num(m[1]);changePct=num(m[2]);source='BYMA · SPMERVDT';date=arDate()}
    }catch{}
  }
  if(value===null||value<=0){
    const u=new URL('https://radar.local/api/yahoo');u.searchParams.set('symbol','^MERV');u.searchParams.set('range','5d');u.searchParams.set('interval','1d');
    const q=compactYahooChart('^MERV',await yahoo(u),'Yahoo Finance'),fx=await fxCurrent(),mep=num(fx?.fx?.mep?.venta),mepChg=num(fx?.fx?.mep?.changePct);
    if(q.ok&&mep!==null&&mep>0){
      value=q.last/mep;
      changePct=q.changePct!==null&&mepChg!==null?(((1+q.changePct/100)/(1+mepChg/100))-1)*100:q.changePct;
      source='Proxy ^MERV / MEP · Yahoo + DolarApi';date=arDate();
    }
  }
  if(value===null||value<=0)throw new Error('SPMERVDT no disponible');
  return {value,changePct,symbol:'SPMERVDT',name:'S&P Merval USD (MEP)',source,date,updated:new Date().toISOString(),official:/BYMA/.test(source)&&!/Proxy/.test(source)};
}
async function ecoBond(url){
  const ticker=String(url.searchParams.get('ticker')||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
  if(!ticker)throw new Error('ticker requerido');
  const html=await request('https://bonos.ecovalores.com.ar/eco/ticker.php?t='+encodeURIComponent(ticker),{timeout:16000,headers:{accept:'text/html,*/*'}});
  const text=plain(html);
  if(!new RegExp('(?:^|\\s)'+ticker+'(?:\\s|-)','i').test(text))throw new Error('Eco Valores no devolvió ficha para '+ticker);
  const field=(label)=>{
    const m=text.match(new RegExp(label+'\\s+([+-]?[0-9][0-9.]*(?:,[0-9]+)?%?)(?=\\s|$)','i'));
    return m?num(m[1]):null;
  };
  const date=(label)=>{
    const m=text.match(new RegExp(label+'\\s+(\\d{2}\\/\\d{2}\\/\\d{4})','i'));
    return m?m[1]:null;
  };
  const tir=field('TIR'),duration=field('Duration'),paridad=field('Paridad'),residual=field('Valor\\s+Residual'),technicalValue=field('Valor\\s+T[eé]cnico'),accruedInterest=field('Int\\.?\\s*Corrido'),nextPayment=date('Pr[oó]x\\.?\\s*Cup[oó]n');
  if([tir,duration,paridad,technicalValue].every(x=>x===null))throw new Error('Eco Valores: ficha sin métricas para '+ticker);
  return {ticker,tir,duration,paridad,residual,technicalValue,accruedInterest,nextPayment,source:'Eco Valores',sourceUrl:'https://bonos.ecovalores.com.ar/eco/ticker.php?t='+ticker,updated:new Date().toISOString()};
}

const sovereignSource='CompararFondos';
const sovereignQuotes=()=>getJson('https://compararfondos.com.ar/api/bonos',{timeout:12000});
async function primaryFixedIncomeCurve(){
  const x=await sovereignQuotes();
  const rows=Array.isArray(x?.bonds)?x.bonds:arr(x),bonds=[];
  for(const b of rows){
    const ticker=String(b?.ticker||b?.simbolo||'').trim().toUpperCase(),tir=num(b?.tir),duration=num(b?.duration),paridad=num(b?.paridad);
    const currency=String(b?.moneda??b?.currency??'').trim().toUpperCase();
    if(!/^(AL|GD|AE|AN)\d{2}$/.test(ticker)||!['USD','DOLAR','DÓLAR','DOLAR ESTADOUNIDENSE','DOLARES'].includes(currency)||b?.precioStale===true||b?.precioStale===1||tir===null||duration===null||duration<=0)continue;
    bonds.push({
      ticker,tir,duration,paridad,
      precio:num(b?.precio??b?.price),
      vencimiento:b?.vencimiento??b?.maturityDate??null,
      tipo:b?.tipo??b?.type??'Bono soberano',
      moneda:'USD'
    });
  }
  bonds.sort((a,b)=>a.duration-b.duration);
  if(new Set(bonds.map(b=>b.ticker)).size<2)throw new Error('sin suficientes soberanos con métricas USD verificables');
  return {available:true,source:sovereignSource,updated:new Date().toISOString(),bonds};
}
let recentIamc=null;
async function fixedIncomeCurve(){
  try{return await primaryFixedIncomeCurve();}
  catch{
    if(recentIamc&&Date.now()-recentIamc.receivedAt<15*60e3)return recentIamc.result;
    const raw=await request(IAMC_URL,{timeout:12000,headers:{accept:'text/html'}});
    const result=parseSovereignReference(raw,arDate());
    recentIamc={receivedAt:Date.now(),result};return result;
  }
}
const releaseInfo=(context={})=>({release:'5.3.0',gitSha:context.gitSha||globalThis.process?.env?.VERCEL_GIT_COMMIT_SHA||null,runtime:context.runtime||'vercel-serverless'});
async function deepHealth(context){
  const started=Date.now();
  const checks=[];
  const run=async(name,critical,fn)=>{
    const t=Date.now();
    try{
      const detail=await fn();
      checks.push({name,critical,ok:true,latencyMs:Date.now()-t,detail});
    }catch(e){
      checks.push({name,critical,ok:false,latencyMs:Date.now()-t,error:String(e?.message||e).slice(0,300)});
    }
  };
  await Promise.all([
    run('Yahoo SPY',true,async()=>{
      const u=new URL('https://radar.local/api/yahoo');u.searchParams.set('symbol','SPY');u.searchParams.set('interval','1d');u.searchParams.set('range','1mo');
      const q=compactYahooChart('SPY',await yahoo(u));
      if(!q.ok||!Array.isArray(q.bars)||q.bars.length<20)throw new Error(q.error||'histórico insuficiente');
      return {bars:q.bars.length,last:q.last};
    }),
    run('Crypto BTC',true,async()=>{
      const u=new URL('https://radar.local/api/binance');u.searchParams.set('symbol','BTCUSDT');u.searchParams.set('interval','1h');
      const x=await cryptoKlinesDetailed(u,context?.runtime),rows=x.rows;if(!Array.isArray(rows)||rows.length<50)throw new Error('klines insuficientes');
      return {bars:rows.length,source:x.source,fallback:x.fallback,primaryError:x.fallback?x.primaryError:undefined};
    }),
    run('Dólar',true,async()=>{
      const x=await fxCurrent();if(!(num(x?.fx?.mep?.venta)>0)&&!(num(x?.fx?.ccl?.venta)>0))throw new Error('MEP/CCL no disponible');
      return {mep:x.fx?.mep?.venta,ccl:x.fx?.ccl?.venta};
    }),
    run('Renta fija curva',false,async()=>{
      const x=await fixedIncomeCurve();if(!Array.isArray(x.bonds)||x.bonds.length<2)throw new Error('curva soberana insuficiente');
      return {count:x.bonds.length,source:x.source,asOf:x.asOf,reference:!!x.reference};
    }),
    run('Riesgo país',false,async()=>{
      const x=await riskNow();if(!(num(x?.value)>0))throw new Error('riesgo país no disponible');
      return {value:x.value,date:x.date,source:x.source};
    })
  ]);
  // BYMA list endpoints are deliberately checked in sequence. Open BYMADATA can
  // return empty payloads under concurrent bursts; the public API now retries and
  // falls back to live Yahoo quotes for the curated local universe.
  await run('BYMA acciones',true,async()=>{
    const u=new URL('https://radar.local/api/byma/equities');u.searchParams.set('mode','all');
    const x=await bymaEquities(u);if(!Array.isArray(x.items)||!x.items.length)throw new Error('universo vacío');
    return {count:x.items.length,source:x.source,fallback:!!x.fallback};
  });
  await run('BYMA CEDEAR',true,async()=>{
    const u=new URL('https://radar.local/api/byma/cedears');u.searchParams.set('liquid','1');
    const x=await bymaCedears(u);if(!Array.isArray(x.items)||!x.items.length)throw new Error('universo vacío');
    return {count:x.items.length,liquidCount:x.liquidCount,source:x.source,fallback:!!x.fallback};
  });
  await run('BYMA renta fija',true,async()=>{
    const u=new URL('https://radar.local/api/byma/fixed-income');u.searchParams.set('kind','all');u.searchParams.set('currency','ALL');u.searchParams.set('liquid','1');
    const x=await bymaFixedIncome(u);if(!Array.isArray(x.items)||!x.items.length)throw new Error('universo de renta fija vacío');
    return {count:x.items.length,source:x.source,fallback:!!x.fallback,liquidityVerified:x.liquidityVerified!==false};
  });
  await run('BYMA histórico GGAL',true,async()=>{
    const u=new URL('https://radar.local/api/byma/scan-history');u.searchParams.set('symbol','GGAL');u.searchParams.set('tf','short');
    const x=await bymaHistory(u);if(x?.s!=='ok'||!Array.isArray(x?.t)||x.t.length<30)throw new Error('histórico insuficiente');
    return {bars:x.t.length};
  });
  const criticalFailures=checks.filter(x=>x.critical&&!x.ok);
  const optionalFailures=checks.filter(x=>!x.critical&&!x.ok);
  const referenceChecks=checks.filter(x=>x.ok&&(x.detail?.fallback||x.detail?.reference));
  return {ok:criticalFailures.length===0,status:criticalFailures.length?'DEGRADED':optionalFailures.length||referenceChecks.length?'PARTIAL':'OK',...releaseInfo(context),checkedAt:new Date().toISOString(),durationMs:Date.now()-started,criticalFailures:criticalFailures.length,optionalFailures:optionalFailures.length,referenceChecks:referenceChecks.length,checks};
}

async function handler(req,res,context={}){
  if(!['GET','POST','OPTIONS'].includes(req.method||''))return send(res,405,{error:'METHOD_NOT_ALLOWED'});
  if(req.method==='OPTIONS')return send(res,204,'',{'access-control-allow-origin':'*'});
  const url=new URL(req.url,'https://radar.local'),p=url.pathname;
  try{
    if(p==='/api/health'||p==='/health')return send(res,200,{ok:true,service:'radar-web-api',version:'v93',radarVersion:'v93',...releaseInfo(context),phase:'12A',time:new Date().toISOString()},{'cache-control':'no-store, max-age=0'});
    if(p==='/api/health/deep')return send(res,200,await deepHealth(context),{'cache-control':'no-store, max-age=0'});
    if(p==='/api/yahoo')return send(res,200,await yahoo(url));
    if(p==='/api/yahoo-batch')return send(res,200,await yahooBatch(url));
    if(p==='/api/binance'){
      const data=await cryptoKlinesDetailed(url,context?.runtime);
      return send(res,200,data.rows,{
        'x-radar-source':data.source,'x-radar-fallback':data.fallback?'1':'0',
        // Source and instrument are part of the data contract; do not turn fallback into a cached live quote.
        'x-radar-quote':data.fallback?'USD':(cryptoBaseAsset(url.searchParams.get('symbol')||'BTCUSDT') ? 'PAIR' : 'UNKNOWN'),
        ...(data.fallback?{'cache-control':'no-store, max-age=0'}:{})
      });
    }
    if(p==='/api/binance/universe')return send(res,200,await binanceUniverse(url,context?.runtime));
    if(p==='/api/byma/equities')return send(res,200,await bymaEquities(url));
    if(p==='/api/byma/cedears')return send(res,200,await bymaCedears(url));
    if(p==='/api/byma/cedears-analysis')return send(res,200,await bymaCedearsAnalysis(url),{'cache-control':'no-store, max-age=0'});
    if(p==='/api/byma/history'||p==='/api/byma/scan-history')return send(res,200,await bymaHistory(url));
    if(p==='/api/byma/quote')return send(res,200,await bymaQuote(url));
    if(p==='/api/byma/fixed-income')return send(res,200,await bymaFixedIncome(url));
    if(p==='/api/byma/bond-info'){
      const symbol=String(url.searchParams.get('symbol')||'').toUpperCase().replace('.BA','');const x=await postByma('bnown/fichatecnica/especies/general',{symbol});return send(res,200,x);
    }
    if(p==='/api/cedear/programs')return send(res,200,await cedearPrograms());
    if(p==='/api/dashboard/fx-current')return send(res,200,await fxCurrent());
    if(p==='/api/dashboard/dolarito'){const x=await fxCurrent();return send(res,200,{available:!!(x.fx?.ccl?.venta||x.fx?.mep?.venta),data:{...x.fx,fecha:new Date().toISOString()}})}
    if(p==='/api/dashboard/inflation-current')return send(res,200,await inflationNow());
    if(p==='/api/dashboard/risk')return send(res,200,await riskNow());
    if(p==='/api/dashboard/history'){const s=url.searchParams.get('series')||'risk';return send(res,200,{series:s,rows:await history(s,Math.max(2,Number(url.searchParams.get('limit'))||240)),source:'ArgentinaDatos'})}
    if(p==='/api/dashboard/core'){const [fx,inf]=await Promise.all([fxCurrent(),inflationNow()]);const rows=inf.rows||[],last=rows.at(-1),prev=rows.at(-2);return send(res,200,{updated:new Date().toISOString(),fx:fx.fx,inflation:{value:last?.valor??null,previous:prev?.valor??null,change:last&&prev?last.valor-prev.valor:null,period:last?.fecha||'',source:'ArgentinaDatos / BCRA'}})}
    if(p==='/api/treasury-series'){const series=String(url.searchParams.get('series')||'DGS10').toUpperCase(),range=url.searchParams.get('range')||'1y';return send(res,200,{source:'FRED',series,rows:await fred(series,range)})}
    if(p==='/api/treasury-official-series'){const field=String(url.searchParams.get('field')||'10Y').toUpperCase(),map={'1M':'DGS1MO','3M':'DGS3MO','6M':'DGS6MO','1Y':'DGS1','2Y':'DGS2','3Y':'DGS3','5Y':'DGS5','7Y':'DGS7','10Y':'DGS10','20Y':'DGS20','30Y':'DGS30'},series=map[field]||'DGS10';return send(res,200,{source:'FRED / Treasury',field,rows:await fred(series,url.searchParams.get('range')||'1y')})}
    if(p==='/api/treasury-curve')return send(res,200,await treasuryCurve());
    if(p==='/api/fixed-income/curve'){
      try{return send(res,200,await fixedIncomeCurve());}
      catch{return send(res,503,{available:false,source:sovereignSource,bonds:[],message:'Curva soberana USD sin datos verificables de CompararFondos ni BYMA/IAMC.'},{'cache-control':'no-store, max-age=0'});}
    }
    if(p==='/api/eco/bond')return send(res,200,await ecoBond(url));
    if(p==='/api/local-rates')return send(res,200,await localRates());
    if(p==='/api/fixed-income/analytics'){
      const [cr,rates,raw,fx] = await Promise.all([
        riskNow(),
        localRates().catch(()=>null),
        sovereignQuotes().catch(()=>null),
        fxCurrent().catch(()=>null)
      ]);
      const src=Array.isArray(raw?.bonds)?raw.bonds:arr(raw),bonds=[];
      for(const b of src){
        const ticker=String(b?.ticker||b?.simbolo||'').trim().toUpperCase();
        if(!ticker)continue;
        bonds.push({
          ...b,
          ticker,
          tir:num(b?.tir),
          paridad:num(b?.paridad),
          duration:num(b?.duration),
          precio:num(b?.precio??b?.price),
          vencimiento:b?.vencimiento??b?.maturityDate??null,
          tipo:b?.tipo??b?.type??'',
          moneda:b?.moneda??b?.currency??''
        });
      }
      return send(res,200,{source:[bonds.length?sovereignSource:null,rates?'BCRA/BYMA':null,fx?'DolarApi':null,'Radar Web'].filter(Boolean).join(' + '),bondMetrics:{available:bonds.length>0,source:sovereignSource},countryRisk:cr,localRates:rates,fx:fx?.fx||null,bonds,letters:[],coverage:bonds.length});
    }
    if(p==='/api/alphavantage/fundamentals')return send(res,200,{available:false,source:'Alpha Vantage',reason:'API key no configurada en Radar Web'});
    if(p==='/api/finviz')return send(res,200,{available:false,source:'Finviz',reason:'Scraping deshabilitado en runtime serverless'});
    if(p==='/api/yahoo/fundamentals')return send(res,200,{available:false,source:'Yahoo',reason:'Fundamentales avanzados no disponibles en este endpoint web'});
    if(p==='/api/byma/merval-usd')return send(res,200,await mervalUsd());
    if(p==='/api/g2/features')return send(res,200,{marketData:true,webRuntime:true,version:'5.3.0',phase:'12A',technical:false,fixedIncome:false,portfolio:false,risk:false,opportunity:false,advisor:false});
    return send(res,404,{error:'NOT_FOUND',path:p});
  }catch(e){
    return send(res,502,{error:'UPSTREAM_ERROR',path:p,message:String(e?.message||e)});
  }
}
export {request,compactYahooChart};
export default handler;
