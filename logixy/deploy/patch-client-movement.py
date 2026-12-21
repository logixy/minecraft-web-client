"""Pinned 26.1: validate motion before serialization and decode enchantments for mining."""
from hashlib import sha256

WRITE = '''write(m,x){
    if(!this.isServer && (m==="position" || m==="position_look" || m==="look")){
        const badPosition=m!=="look" && !(Number.isFinite(x?.x) && Number.isFinite(x?.y) && Number.isFinite(x?.z));
        const badLook=m!=="position" && !(Number.isFinite(Math.fround(x?.yaw)) && Number.isFinite(Math.fround(x?.pitch)));
        if(badPosition || badLook){
            if(!this.logixyInvalidMove){
                this.logixyInvalidMove=true;
                globalThis.logixyReportClientIssue?.("feature-observation","Ignored invalid "+m+" "+(badPosition?"coordinates":"rotation"));
            }
            return;
        }
    }
    this.serializer.writable'''

# The physics plugin keeps both smoothed radians and the previous JavaFloat
# degrees. Reset both together if an invalid input has contaminated a tick.
RECOVER = '''let logixyLastLook;
function recoverLook(){
    const entity=m.entity;
    if(!entity)return;
    if(Number.isFinite(entity.yaw) && Number.isFinite(entity.pitch)){
        logixyLastLook=[entity.yaw,entity.pitch];
    }else if(logixyLastLook){
        setAngleDegrees(m,O.toNotchianYaw(logixyLastLook[0]),O.toNotchianPitch(logixyLastLook[1]),false);
    }
    if(!Number.isFinite(eF))eF=entity.yaw;
    if(!Number.isFinite(eN))eN=entity.pitch;
}
function tickPhysics(x){if("play"!==m._client.state)return;flushReplies();recoverLook();'''

ENCHANTS = '''if(this.componentMap?.has("enchantments")){
    const data=this.componentMap.get("enchantments").data;
    if(Array.isArray(data))return data;
    return (data?.enchantments??[]).map(entry=>({name:x.enchantments[entry.id]?.name??null,lvl:entry.level}));
}'''

# In the pinned 26.1 registry this restriction tag masks mineable/pickaxe.
# Use the speed table even for low tiers; canHarvest still controls drops
# and the 30 vs 100 divisor. Crafter has no harvestTools in this dataset.
MINING_TABLE = ('let $=m.materials[this.material],ee=x&&$&&$[x]',
                'let $=m.materials[this.material==="incorrect_for_wooden_tool"&&this.harvestTools?'
                '"mineable/pickaxe":this.material],ee=x&&$&&$[x]')

def generate(root, shared):
    source = (root / shared).read_text()
    for old,new in [
        MINING_TABLE,
        # 26.1 entity_velocity uses lpVec3, already in blocks/tick. Only
        # legacy velocityX/Y/Z shorts need Mineflayer's 1/8000 scaling.
        ('updateEntityVelocity(S,O.fromNotchVelocity(C)),isControlledHorse(S)',
         'updateEntityVelocity(S,null!=x.velocity?C:O.fromNotchVelocity(C)),isControlledHorse(S)'),
        ('write(m,x){this.serializer.writable', WRITE),
        ('function tickPhysics(x){if("play"!==m._client.state)return;flushReplies();', RECOVER),
        ('m.look=async(x,C,S)=>{tv.done', 'm.look=async(x,C,S)=>{if(!Number.isFinite(x)||!Number.isFinite(C))return;tv.done'),
        ('if(this.componentMap?.has("enchantments"))return this.componentMap.get("enchantments").data;', ENCHANTS),
    ]:
        if source.count(old)!=1:
            raise ValueError('Unexpected movement or mining hook: '+old)
        source=source.replace(old,new)
    data=source.encode()
    name='./static/js/918.logixy-motion-'+sha256(data).hexdigest()[:12]+'.js'
    (root/name).write_bytes(data)
    return name
