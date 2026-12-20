import {open} from 'node:fs/promises';
import {inflateRawSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const MAX_ENTRY=8*1024*1024,MAX_DIRECTORY=4*1024*1024;
async function exact(file,at,size){const b=Buffer.alloc(size);const {bytesRead}=await file.read(b,0,size,at);if(bytesRead!==size)throw Error('Archive de contenu incomplète.');return b;}
// Read bounded map-sector samples from a verified ZIP without extracting files.
export async function mapProbesFromZip(path,{allowOpaque=false,module='europe'}={}){
 const file=await open(path,'r'),sectorPrefix='map/'+module+'/';
 try{
  const {size}=await file.stat(),tailSize=Math.min(size,65557),tail=await exact(file,size-tailSize,tailSize);let end=-1;
  for(let i=tail.length-22;i>=0;i--)if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){end=i;break;}
  if(end<0)throw Error('Archive SCS ZIP invalide ou incomplète.');
  const count=tail.readUInt16LE(end+10),length=tail.readUInt32LE(end+12),offset=tail.readUInt32LE(end+16);
  if(tail.readUInt32LE(end+4)!==0)throw Error('Archive ZIP multi-volume incompatible.');
  if(count===65535||length===0xffffffff||offset===0xffffffff||length>MAX_DIRECTORY){if(allowOpaque)return null;throw Error('Index ZIP trop volumineux pour les sondes de lecture.');}
  if(offset+length>size-tailSize+end)throw Error('Index ZIP de carte incompatible.');
  const directory=await exact(file,offset,length),entries=[];let p=0;
  for(let i=0;i<count;i++){
   if(p+46>directory.length||directory.readUInt32LE(p)!==0x02014b50)throw Error('Index ZIP de carte invalide.');
   const nameLength=directory.readUInt16LE(p+28),next=p+46+nameLength+directory.readUInt16LE(p+30)+directory.readUInt16LE(p+32);
   if(next>directory.length)throw Error('Index ZIP de carte incomplet.');
   const name=directory.toString('utf8',p+46,p+46+nameLength);
   if(name.includes('\0')||name.startsWith('/')||name.includes('\\')||name.split('/').includes('..')||/^[A-Za-z]:/.test(name))throw Error('Chemin interne invalide.');
   if(name==='map/'+module+'.mbd'||name.startsWith(sectorPrefix)&&/^sec[+-]\d{4}[+-]\d{4}\.(?:base|data)$/.test(name.slice(sectorPrefix.length))){
    const flags=directory.readUInt16LE(p+8),method=directory.readUInt16LE(p+10),compressed=directory.readUInt32LE(p+20),uncompressed=directory.readUInt32LE(p+24),local=directory.readUInt32LE(p+42);
    if(local+30>offset)throw Error('Position de secteur invalide.');
    if(flags&1||![0,8].includes(method)||uncompressed>MAX_ENTRY||compressed>MAX_ENTRY){if(allowOpaque)return null;throw Error('Le fichier de carte n’a pas pu être vérifié.');}
    entries.push({name,method,compressed,uncompressed,local});
   }
   p=next;
  }
  if(p!==directory.length)throw Error('Index ZIP de carte ambigu.');
  entries.sort((a,b)=>Number(!a.name.endsWith('.mbd'))-Number(!b.name.endsWith('.mbd'))||a.name.localeCompare(b.name));
  const probes=[],seen=new Set();
  for(const entry of entries.slice(0,8)){
   if(seen.has(entry.name))throw Error('Secteur de carte en double.');seen.add(entry.name);
   const header=await exact(file,entry.local,30);
   if(header.readUInt32LE(0)!==0x04034b50||header.readUInt16LE(8)!==entry.method)throw Error('En-tête de secteur invalide.');
   const n=header.readUInt16LE(26),extra=header.readUInt16LE(28),start=entry.local+30+n+extra;
   if((await exact(file,entry.local+30,n)).toString('utf8')!==entry.name||start+entry.compressed>offset)throw Error('Position de secteur invalide.');
   const bytes=await exact(file,start,entry.compressed),data=entry.method===8?inflateRawSync(bytes,{maxOutputLength:MAX_ENTRY}):bytes;
   if(data.length!==entry.uncompressed)throw Error('Taille du secteur incorrecte.');
   probes.push({path:'/'+entry.name,size:data.length,sha256:createHash('sha256').update(data).digest('hex')});
  }
  return probes;
 }finally{await file.close();}
}
export async function contentReadProbes(files,module='europe'){
 const effective=new Map();
 for(const file of files){
  const archive=await open(file.path,'r');let native=false;
  try{native=(await exact(archive,0,4)).toString('ascii')==='SCS#';}finally{await archive.close();}
  // HashFS packages are handled by ETS2's native archive loader. Their contents
  // may override any earlier ZIP path: do not validate an obsolete map sample.
  if(native){effective.clear();continue;}
  const probes=await mapProbesFromZip(file.path,{allowOpaque:true,module});
  if(probes===null){effective.clear();continue;}
  for(const probe of probes)effective.set(probe.path,probe);
 }
 // Map samples are supplementary. Skins, trucks, cars and native SCS maps still
 // require the native, process-bound hash/open/mount receipt for every package.
 return [...effective.values()].slice(0,32);
}
