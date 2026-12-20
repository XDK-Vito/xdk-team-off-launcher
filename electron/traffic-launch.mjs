// Server capability, not a player preference, controls initialization of AI.
// The native authority lease still controls the actual population in driving.
export async function standaloneTrafficPolicy(origin,{fetch:fetcher=fetch}={}){
 const response=await fetcher(origin+'/health',{redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw Error('Impossible de lire le réglage du trafic du serveur.');
 const value=await response.json();
 const policy=confirmedTraffic(value?.traffic);
 if(!policy)throw Error('Le serveur n’a pas confirmé son réglage du trafic.');
 return policy;
}
function confirmedTraffic(traffic){
 if(traffic?.enabled===false)return {enabled:false,limit:0};
 const limit=traffic?.limit;
 if(traffic?.enabled===true&&Number.isInteger(limit)&&limit>=1&&limit<=0x3fffffff)return {enabled:true,limit};
 return null;
}
export async function serverTrafficPolicy(getStatus,{timeoutMs=5000,now=Date.now,delay=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const started=now();
 while(now()-started<timeoutMs){
  const status=getStatus();
  const policy=status?.connected&&confirmedTraffic(status.traffic);
  if(policy)return policy;
  await delay(50);
 }
 throw Error('Le serveur n’a pas confirmé son réglage du trafic. Reconnecte-toi.');
}
