"""Pace WorldView's distance evictions, not resets or world transfers."""
from hashlib import sha256

QUEUE = """
x.logixyCancelUnloads=function(){
    this.logixyUnloads?.clear();
    if(this.logixyFrame!=null)cancelAnimationFrame(this.logixyFrame);
    clearTimeout(this.logixyTimer);
    this.logixyFrame=this.logixyTimer=null;
},
x.logixyQueueUnload=function(pos){
    const key=pos.x+","+pos.z;
    (this.logixyUnloads??=new Map).set(key,pos);
    if(this.logixyTimer!=null)return;
    const drain=()=>{
        if(this.logixyFrame!=null)cancelAnimationFrame(this.logixyFrame);
        clearTimeout(this.logixyTimer);
        this.logixyFrame=this.logixyTimer=null;
        const queue=this.logixyUnloads;
        for(const [k,p] of queue){
            queue.delete(k);
            if(!this.loadedChunks[k])continue;
            const dist=this.chunkDistanceFromPlayer(p.x,p.z);
            const keep=this.serverUnloadedColumns.get(k)??(this.viewDistance+this.keepChunksDistance);
            if(dist<=keep)continue;
            this.unloadChunk(p);
            break;
        }
        if(queue.size&&this.logixyTimer==null)schedule();
    };
    const schedule=()=>{
        const hasFrames=typeof requestAnimationFrame==="function";
        if(hasFrames)this.logixyFrame=requestAnimationFrame(drain);
        this.logixyTimer=setTimeout(drain,hasFrames?150:16);
    };
    schedule();
},
"""

def generate(root, name):
    source = (root/name).read_text()
    if sha256(source.encode()).hexdigest()[:12] != name[-15:-3]:
        raise ValueError('Unexpected stream bundle checksum')
    for old,new in [
        ('C.on("end",function(){return C.cancelPendingLightRemesh()',
         'C.on("end",function(){C.logixyCancelUnloads();return C.cancelPendingLightRemesh()'),
        ('x.unloadAllChunks=function(){var m=',
         QUEUE+'x.unloadAllChunks=function(){this.logixyCancelUnloads();var m='),
        ('C.emit("chunkPosUpdate",{pos:m}),ea=[],eo=',
         'var paced=!x&&Math.abs(O-et)<=1&&Math.abs(Q-ei)<=1;'
         'if(!paced)C.logixyCancelUnloads();C.emit("chunkPosUpdate",{pos:m}),ea=[],eo='),
        ('eS=eC.value,C.unloadChunk(eS)',
         'eS=eC.value, paced?C.logixyQueueUnload(eS):C.unloadChunk(eS)'),
        ('C.dropServerUnloadedColumns(!x),C.recenter',
         'C.dropServerUnloadedColumns(!x,paced),C.recenter'),
        ('m&&this.chunkDistanceFromPlayer(er,ea)<=en||this.unloadChunk({x:er,z:ea})',
         'm&&this.chunkDistanceFromPlayer(er,ea)<=en||(arguments[1]?this.logixyQueueUnload({x:er,z:ea}):this.unloadChunk({x:er,z:ea}))'),
        ('this.unloadChunk(m)},x.chunkDistanceFromPlayer=',
         'if(this.loadedChunks[x]&&C>this.viewDistance+this.keepChunksDistance){'
         'this.serverUnloadedColumns.set(x,this.viewDistance+this.keepChunksDistance);'
         'this.pendingLightRemesh.delete(x);return this.logixyQueueUnload(m)}'
         'this.unloadChunk(m)},x.chunkDistanceFromPlayer='),
        ('this.pendingLightRemesh.delete(C),this.emit("unloadChunk",{x:m.x,z:m.z})',
         # Even an unrendered server column must invalidate in-flight reads.
         'this.pendingLightRemesh.delete(C),this.logixyUnloads?.delete(C),'
         'this.loadedChunks[C]&&this.emit("unloadChunk",{x:m.x,z:m.z})'),
    ]:
        if source.count(old)!=1:
            raise ValueError('Unexpected WorldView hook: '+old)
        source=source.replace(old,new)
    data=source.encode()
    path='./static/js/918.logixy-unload-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
