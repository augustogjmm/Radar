import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
const source=await fs.readFile(new URL('../runtime/01-market-data.js',import.meta.url),'utf8');
function environment(fetcher, storage=new Map()) {
 let now=Date.now();
 class Clock extends Date {static now(){return now;}}
 const window={fetch:fetcher,dispatchEvent(){}};
 const context={window,location:{origin:'https://radar.test'},localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},URL,URLSearchParams,Response,AbortController,DOMException,CustomEvent:class{},Date:Clock,setTimeout,clearTimeout};
 vm.runInNewContext(source,context);
 return {window,advance:ms=>now+=ms,storage};
}
const fixture=()=>new Response(JSON.stringify({items:[{symbol:'SPY',ok:true,last:123,bars:[]}]}));
test('coalesces cache-busting requests and keeps the original observation time',async()=>{
 let calls=0;
 const e=environment(async()=>{calls++;await new Promise(r=>setTimeout(r,10));return fixture();});
 const [a,b]=await Promise.all([e.window.fetch('/api/yahoo-batch?symbols=SPY&_=1'),e.window.fetch('/api/yahoo-batch?_=2&symbols=SPY')]);
 assert.equal(calls,1);assert.deepEqual(await a.json(),await b.json());
 const time=e.window.RadarMarketData.quality(a).observedAt;
 e.advance(1000);
 const cached=await e.window.fetch('/api/yahoo-batch?symbols=SPY&_=3');
 assert.equal(calls,1);assert.equal(e.window.RadarMarketData.quality(cached).observedAt,time);
});
test('outages return a marked reference, suspend signals and do not refresh its timestamp',async()=>{
 let failed=false;
 const e=environment(async()=>failed?new Response('denied',{status:403}):fixture());
 const first=await e.window.fetch('/api/yahoo-batch?symbols=SPY');const time=e.window.RadarMarketData.quality(first).observedAt;
 failed=true;e.advance(301000);
 const fallback=await e.window.fetch('/api/yahoo-batch?symbols=SPY');const q=e.window.RadarMarketData.quality(fallback);
 assert.equal(fallback.status,200);assert.equal(q.state,'stale');assert.equal(q.observedAt,time);
 const bars=Array.from({length:40},(_,i)=>({time:Date.now()/1000-i,close:123}));
 assert.equal(e.window.RadarMarketData.canSignal(bars,q),false);
 e.advance(86400000);
 assert.equal((await e.window.fetch('/api/yahoo-batch?symbols=SPY')).status,503);
});
test('failed, empty and malformed responses cannot replace a usable cache',async()=>{
 let payload=fixture();const e=environment(async()=>payload);
 await e.window.fetch('/api/yahoo-batch?symbols=SPY');
 for(const text of ['<html>Error</html>','{"items":[]}','{"items":[{"ok":false}]}','{"error":"FAIL"}']) {
  payload=new Response(text);
  const r=await e.window.fetch('/api/yahoo-batch?symbols=SPY&fresh=1');
  assert.equal(e.window.RadarMarketData.quality(r).state,'stale');
  assert.equal((await r.json()).items[0].last,123);
 }
});
test('cancellation rejects one caller without cancelling another or returning cached data',async()=>{
 let release;const e=environment(()=>new Promise(resolve=>release=resolve));
 const controller=new AbortController();
 const cancelled=e.window.fetch('/api/yahoo-batch?symbols=SPY',{signal:controller.signal});
 const other=e.window.fetch('/api/yahoo-batch?symbols=SPY');
 controller.abort();await assert.rejects(cancelled,{name:'AbortError'});
 release(fixture());assert.equal((await other).status,200);
 await assert.rejects(e.window.fetch('/api/yahoo-batch?symbols=SPY',{signal:controller.signal}),{name:'AbortError'});
});
test('cache survives reload but expires and per-item failures remain unverified',async()=>{
 const first=environment(async()=>fixture());await first.window.fetch('/api/yahoo-batch?symbols=SPY');
 const e=environment(async()=>{throw new Error('offline');},first.storage);
 const r=await e.window.fetch('/api/yahoo-batch?symbols=SPY');assert.equal(e.window.RadarMarketData.quality(r).state,'verified');
 const data=await r.json();e.advance(301000);assert.equal(e.window.RadarMarketData.quality(data.items[0]).state,'stale');
 const partial=environment(async()=>new Response(JSON.stringify({items:[{ok:true,last:123},{ok:false,error:'missing'}]})));
 const items=(await (await partial.window.fetch('/api/yahoo-batch?symbols=A,B')).json()).items;
 assert.equal(partial.window.RadarMarketData.quality(items[0]).state,'verified');
 assert.equal(partial.window.RadarMarketData.quality(items[1]).state,'unavailable');
});
test('does not cache private state, writes or external destinations',async()=>{
 let calls=0;const e=environment(async()=>{calls++;return fixture();});
 for(const input of ['/api/config','/api/health/deep','https://other.test/api/yahoo']) {
  await e.window.fetch(input);await e.window.fetch(input);
 }
 await e.window.fetch('/api/yahoo',{method:'POST'});await e.window.fetch('/api/yahoo',{method:'POST'});
 assert.equal(calls,8);assert.equal(e.storage.size,0);
});
test('historical candles, missing timestamps and null values do not enable signals',()=>{
 const e=environment(async()=>fixture()),q={state:'verified',observedAt:Date.now(),ttl:300000,interval:'1h',crypto:true};
 const bars=Array.from({length:40},()=>({time:Date.now()/1000-18000,open:122,high:124,low:121,close:123}));
 assert.equal(e.window.RadarMarketData.canSignal(bars,q),false);
 bars.at(-1).time=Date.now()/1000-3600;assert.equal(e.window.RadarMarketData.canSignal(bars,q),true);
 bars.at(-1).time=null;assert.equal(e.window.RadarMarketData.canSignal(bars,q),false);
 assert.equal(e.window.RadarMarketData.usable({value:null}),false);
 assert.equal(e.window.RadarMarketData.usable({value:''}),false);
});


test('a forced failure invalidates cached provenance until the source succeeds again',async()=>{
 let failed=false;const e=environment(async()=>failed?new Response('offline',{status:503}):fixture());
 const first=await e.window.fetch('/api/yahoo-batch?symbols=SPY');const original=await first.json();
 failed=true;await e.window.fetch('/api/yahoo-batch?symbols=SPY&fresh=1');
 assert.equal(e.window.RadarMarketData.quality(original.items[0]).state,'stale');
 const repeated=await e.window.fetch('/api/yahoo-batch?symbols=SPY');assert.equal(e.window.RadarMarketData.quality(repeated).state,'stale');
 failed=false;const recovered=await e.window.fetch('/api/yahoo-batch?symbols=SPY');assert.equal(e.window.RadarMarketData.quality(recovered).state,'verified');
});

test('an alternative transport cannot be mislabeled or enable a signal, including after reload',async()=>{
 const payload=()=>new Response(JSON.stringify([[1,'100','102','99','101','500']]),{headers:{'x-radar-source':'Yahoo Finance Crypto','x-radar-fallback':'1','x-radar-quote':'USD'}});
 const e=environment(async()=>payload());
 const rate=await e.window.fetch('/api/binance?symbol=BTCUSDT&interval=1h');
 const provenance=e.window.RadarMarketData.quality(rate);
 assert.equal(provenance.source,'Yahoo Finance Crypto');
 assert.equal(provenance.state,'reference');
 assert.equal(provenance.quote,'USD');
 const bars=Array.from({length:35},(_,i)=>({time:Math.floor(Date.now()/1000)-3600*(35-i),open:100,high:102,low:99,close:101}));
 assert.equal(e.window.RadarMarketData.canSignal(bars,{...provenance,interval:'1h',crypto:true}),false);
 const again=environment(async()=>{throw new Error('not expected');},e.storage);
 const cached=await again.window.fetch('/api/binance?symbol=BTCUSDT&interval=1h');
 assert.equal(again.window.RadarMarketData.quality(cached).state,'reference');
 assert.equal(again.window.RadarMarketData.quality(cached).observedAt,provenance.observedAt);
});
test('crypto data without transport provenance never unlocks a trade plan',async()=>{
 const payload=JSON.stringify([[Date.now(),'100','102','99','101','500']]);
 const e=environment(async()=>new Response(payload));
 const r=await e.window.fetch('/api/binance?symbol=BTCUSDT&interval=1h');
 assert.equal(e.window.RadarMarketData.quality(r).state,'reference');
 const verified=environment(async()=>new Response(payload,{headers:{'x-radar-source':'Kraken Spot','x-radar-quote':'PAIR','x-radar-fallback':'0'}}));
 const live=await verified.window.fetch('/api/binance?symbol=BTCUSDT&interval=1h');
 assert.equal(verified.window.RadarMarketData.quality(live).state,'verified');
 assert.equal(verified.window.RadarMarketData.quality(live).source,'Kraken Spot');
});
