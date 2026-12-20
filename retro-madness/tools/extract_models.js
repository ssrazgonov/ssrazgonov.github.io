const fs=require('fs'), path=require('path'), vm=require('vm');
const root=process.cwd(); const ref=path.join(root,'_ref_site'); const project=path.join(root,'retro-madness');
const sandbox={}; vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ref,'assets.js'),'utf8').replace(/^const assets=/,'globalThis.assets='),sandbox);
vm.runInContext(fs.readFileSync(path.join(ref,'track.js'),'utf8').replace(/^const circuit=/,'globalThis.circuit='),sandbox);
const {assets,circuit}=sandbox;
const texManifest=JSON.parse(fs.readFileSync(path.join(project,'assets/textures/manifest.json'),'utf8'));
const modelDir=path.join(project,'assets/models');
function writeModel(id, model, groupsMap){
  const [bounds, groups]=model;
  const chunks=[]; let offset=0; const outGroups=[];
  const keys=Object.keys(groups).map(Number).sort((a,b)=>a-b);
  for(const k of keys){
    const arr=groups[k];
    // convert from [x,y,z,u,v,light,nx,ny,nz] to [x,y,z,nx,ny,nz,u,v,light]
    const out=new Float32Array(arr.length);
    for(let i=0;i<arr.length;i+=9){
      out[i]=arr[i]; out[i+1]=arr[i+1]; out[i+2]=arr[i+2];
      out[i+3]=arr[i+6]; out[i+4]=arr[i+7]; out[i+5]=arr[i+8];
      out[i+6]=arr[i+3]; out[i+7]=arr[i+4]; out[i+8]=arr[i+5];
    }
    const buf=Buffer.from(out.buffer);
    chunks.push(buf);
    outGroups.push({texture: groupsMap[k], offset, count: arr.length/9});
    offset += arr.length/9;
  }
  fs.writeFileSync(path.join(modelDir,id+'.bin'), Buffer.concat(chunks));
  const meta={id, bounds, groups: outGroups};
  fs.writeFileSync(path.join(modelDir,id+'.json'), JSON.stringify(meta,null,2));
  return {id, tris: offset/3, bytes: Buffer.concat(chunks).length, groups: outGroups.length};
}
const results=[];
results.push(writeModel('garage', assets[0].Garage, Object.fromEntries(texManifest.garage.map((t,i)=>[i,t]))));
const carMap={raider:'Raider',wolf:'Wolf',ranger:'Ranger',ember:'Ember',titan:'Titan',havoc:'Havoc',riff:'Riff'};
for(const [key,modelName] of Object.entries(carMap)){
  results.push(writeModel(key, assets[0][modelName], {[28+Object.keys(carMap).indexOf(key)]: texManifest.cars[key]}));
}
console.log(results);
// Raw track for Blender
const [route,groups,urls]=circuit;
const triple=[]; let minx=1e9,maxx=-1e9,miny=1e9,maxy=-1e9,minz=1e9,maxz=-1e9;
const materials=[];
for(const k of Object.keys(groups).map(Number).sort((a,b)=>a-b)){
  const arr=groups[k];
  const tris=new Array(arr.length);
  for(let i=0;i<arr.length;i+=9){
    // pos, normal, uv, light
    tris[i]=arr[i]; tris[i+1]=arr[i+1]; tris[i+2]=arr[i+2];
    tris[i+3]=arr[i+6]; tris[i+4]=arr[i+7]; tris[i+5]=arr[i+8];
    tris[i+6]=arr[i+3]; tris[i+7]=arr[i+4]; tris[i+8]=arr[i+5];
    minx=Math.min(minx,arr[i]); maxx=Math.max(maxx,arr[i]); miny=Math.min(miny,arr[i+1]); maxy=Math.max(maxy,arr[i+1]); minz=Math.min(minz,arr[i+2]); maxz=Math.max(maxz,arr[i+2]);
  }
  materials.push({id:k, material:texManifest.track[k].replace(/\.jpg$/,''), texture:texManifest.track[k], triangles:tris});
}
const raw={name:'ПРОМЗОНА', note:'User-provided Retro Madness track concept mesh. Stride per vertex: px,py,pz,nx,ny,nz,u,v,light.', stride:['px','py','pz','nx','ny','nz','u','v','light'], route, bounds:[[minx,miny,minz],[maxx,maxy,maxz]], materials};
fs.mkdirSync(path.join(project,'source/blender'),{recursive:true});
fs.writeFileSync(path.join(project,'source/blender/track_raw.json'), JSON.stringify(raw));
console.log('track materials', materials.length, 'tris', materials.reduce((s,m)=>s+m.triangles.length/27,0), 'raw bytes', JSON.stringify(raw).length);
// source route data for reference
fs.writeFileSync(path.join(project,'source/blender/track_route.json'), JSON.stringify(route,null,2));
