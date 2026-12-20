import {open} from 'node:fs/promises';
import {StringDecoder} from 'node:string_decoder';
import {profileFromGameLog} from './profile-mods.mjs';

const mapStarted=/^\d{2,}:\d\d:\d\d\.\d+ : Map '\/map\/([^'\r\n]+)\.mbd' loading started(?: \.+)?\s*$/i;
const mapLoaded=/^\d{2,}:\d\d:\d\d\.\d+ : Map loaded\s*$/;
const chunkSize=128*1024;

export function watchMapSession({log,token,expected,profile,onState,interval=350}) {
 if(!/^[a-f0-9]{32}$/.test(token))throw Error('Session de carte ETS2 invalide.');
 const mountMarker=new RegExp(String.raw`^\d{2,}:\d\d:\d\d\.\d+ : \[HeavyMP content\] Direct content ready; personal mods and Workshop disabled\. Revision [a-f0-9]{64}\. Session ${token}\.\s*$`);
 let fileId=null,offset=0,tail='',mounted=false,loading=null,loaded=null,activeProfile=null,timer,stopped=false,previous='';
 let decoder=new StringDecoder('utf8');
 const reset=()=>{offset=0;tail='';mounted=false;loading=null;loaded=null;activeProfile=null;decoder=new StringDecoder('utf8');};
 function consume(line){
  if(profile)activeProfile=profileFromGameLog(line)??activeProfile;
  if(!mounted){mounted=mountMarker.test(line);return;}
  const start=mapStarted.exec(line);
  if(start){const module=start[1].toLowerCase();loading=/^[a-z0-9_][a-z0-9_-]{0,63}$/.test(module)?module:null;loaded=null;}
  else if(mapLoaded.test(line)&&loading){loaded=loading;loading=null;}
 }
 async function poll(){
  let caughtUp=false;
  try{
   const file=await open(log,'r');
   try{
    const info=await file.stat();
    const identity=[info.dev,info.ino,info.birthtimeMs].join(':');
    if(identity!==fileId||info.size<offset){fileId=identity;reset();}
    let budget=4*chunkSize;
    while(offset<info.size&&budget>0){
     const buffer=Buffer.allocUnsafe(Math.min(chunkSize,info.size-offset));
     const {bytesRead}=await file.read(buffer,0,buffer.length,offset);
     if(!bytesRead)break;
     offset+=bytesRead;budget-=bytesRead;
     const lines=(tail+decoder.write(buffer.subarray(0,bytesRead))).split('\n');
     tail=lines.pop();
     if(tail.length>4096)tail='';
     for(const line of lines)consume(line);
    }
    caughtUp=offset===info.size;
   }finally{await file.close();}
  }catch{fileId=null;reset();}
  if(stopped)return;
  const current=caughtUp?loaded:null;
  const profileReady=!profile||(caughtUp&&mounted&&activeProfile?.id===profile.id&&
   (activeProfile.area?activeProfile.area===profile.area:!profile.requireArea));
  const state={ready:caughtUp&&mounted&&(!expected||current===expected)&&profileReady,loaded:current,loading,profileReady};
  const fingerprint=JSON.stringify(state);
  if(fingerprint!==previous){previous=fingerprint;onState(state);}
  timer=setTimeout(poll,interval);
 }
 void poll();
 return {stop(){stopped=true;clearTimeout(timer);}};
}
