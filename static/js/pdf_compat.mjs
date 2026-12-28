// PDF.js 5.6 uses the 2026 Map upsert API. Load in both window and worker.
// Keep native implementations when present; cover older supported Chromium builds.
export function installPdfMapCompatibility(){
 for(const Type of [Map,WeakMap]){
  if(typeof Type.prototype.getOrInsertComputed==='function')continue;
  const {has,get,set}=Type.prototype;
  Object.defineProperty(Type.prototype,'getOrInsertComputed',{
   configurable:true,writable:true,
   value:function(key,callback){
    const exists=has.call(this,key); // Also validates the receiver's internal brand.
    if(typeof callback!=='function')throw new TypeError('callback must be a function');
    if(Type===WeakMap){const probe=new WeakMap();probe.set(key,null);}
    if(exists)return get.call(this,key);
    const value=callback(key);set.call(this,key,value);return value;
   }
  });
 }
}
installPdfMapCompatibility();
