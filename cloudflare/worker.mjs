// Fetch-native adapter for the existing request router. No provider work runs on asset requests.
import radar, {useIsolatedUpstreamRequests} from '../api/[...path].js';

useIsolatedUpstreamRequests();

export async function radarFetch(request, env) {
 const url=new URL(request.url);
 if(url.pathname!=='/health'&&!url.pathname.startsWith('/api/')){
  if(!env?.ASSETS) return new Response('Static assets unavailable',{status:503});
  return env.ASSETS.fetch(request);
 }
 let body=null, ended=false, status=200;
 const headers=new Headers();
 const res={
  get statusCode(){return status;},
  set statusCode(value){status=value;},
  setHeader(name,value){headers.set(name,String(value));},
  end(value){if(!ended){body=value??null;ended=true;}}
 };
 await radar({method:request.method,url:url.pathname+url.search},res,{
  runtime:'cloudflare-workers',gitSha:typeof env?.RADAR_GIT_SHA==='string'?env.RADAR_GIT_SHA:null,
 });
 if(!ended) return new Response('Upstream unavailable',{status:502});
 return new Response([204,205,304].includes(status)?null:body,{status,headers});
}
export default {fetch:radarFetch};
