import {randomUUID} from 'node:crypto';
export function createDispatchTransport({send,isConnected,notify=()=>{}}){
 let supported=false;const pending=new Map();
 return {available:()=>supported&&isConnected(),capabilities:c=>supported=c?.missions===1,
  receive(m){if(m.type==='dispatch_event'){if(supported&&m.event?.app==='missions')notify(m.event);return true;}if(m.type!=='dispatch_reply')return false;const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.ok?p.resolve(m.result):p.reject(Object.assign(Error(m.error??'Service de missions indisponible.'),{code:m.code,retryable:m.retryable===true,retryAfterMs:m.retryAfterMs??0}));}return true;},
  request(action,data={}){if(!supported||!isConnected())return Promise.reject(Object.assign(Error('Connecte-toi à un serveur à jour pour utiliser les missions.'),{retryable:true}));if(pending.size>=8)return Promise.reject(Object.assign(Error('Service de missions occupé.'),{retryable:true}));return new Promise((resolve,reject)=>{const id=randomUUID(),timer=setTimeout(()=>{pending.delete(id);reject(Object.assign(Error('Le serveur de missions ne répond pas.'),{retryable:true}));},20000);pending.set(id,{resolve,reject,timer});if(!send({type:'dispatch_request',id,action,data})){clearTimeout(timer);pending.delete(id);reject(Object.assign(Error('Connexion aux missions indisponible.'),{retryable:true}));}});},
  disconnect(){supported=false;for(const p of pending.values()){clearTimeout(p.timer);p.reject(Object.assign(Error('Serveur de missions déconnecté.'),{retryable:true}));}pending.clear();}};
}
