"""Decode modern 4-bit light sections in linear YZX order."""
from hashlib import sha256

FAST = """
function logixyLight(out,column,y){
    if(!column.skyLightSections||!column.blockLightSections||
       !Number.isInteger(column.minY)||y<column.minY||(y-column.minY)%16)return false;
    const index=(y-column.minY)/16+1;
    const sky=column.skyLightSections[index],block=column.blockLightSections[index];
    for(const a of [sky,block]){
        if(a!=null&&(a.bitsPerValue!==4||a.valuesPerLong!==16||
           a.valueMask!==15||a.capacity!==4096||a.data?.length!==512))return false;
    }
    if(!sky&&!block)return true;
    for(let i=0;i<512;i++){
        let s=sky?sky.data[i]:0,b=block?block.data[i]:0;
        for(let j=0;j<8;j++,s>>>=4,b>>>=4)out[8*i+j]=(b&15)<<4|(s&15);
    }
    return true;
}
"""

def generate(root, name):
    source = (root/name).read_text()
    if sha256(source.encode()).hexdigest()[:12] != name[-15:-3]:
        raise ValueError('Unexpected input bundle checksum')
    for old,new in [
        ('m.ingestColumn=function(m,x,C){var S=alignSection(m)',
         'm.ingestColumn=function(m,x,C){'+FAST+'var S=alignSection(m)'),
        ('for(var ea=new Uint8Array(4096),eo=0;eo<16;eo++){en.y=er+eo;',
         'var ea=new Uint8Array(4096);if(!logixyLight(ea,eb,er))for(var eo=0;eo<16;eo++){en.y=er+eo;'),
        ('B.length>0&&performance.now()-m>=6)return x=setTimeout(addPendingColumns,0)',
         'B.length>0&&performance.now()-m>=3)return x=setTimeout(addPendingColumns,0)'),
    ]:
        if source.count(old)!=1:
            raise ValueError('Unexpected light cache or column queue: '+old)
        source=source.replace(old,new)
    data=source.encode()
    path='./static/js/918.logixy-stream-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
