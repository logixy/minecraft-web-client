"""Predict manual door clicks on the pinned 26.1 client, not redstone updates."""
from hashlib import sha256

DOORS = '''logixyDoor(bot,block){
    if(bot.version!=="26.1"||!block.name.endsWith("_door")||block.name==="iron_door"||
       bot.game.gameMode==="spectator"||bot.getControlState("sneak")&&
       (bot.heldItem||bot.inventory.slots[45]))return;
    const world=bot.world,props=block.getProperties();
    const other=bot.blockAt(block.position.offset(0,props.half==="upper"?-1:1,0),false);
    if(other?.name!==block.name)return;
    const pair=other.getProperties();
    if(pair.half===props.half||pair.open!==props.open||pair.hinge!==props.hinge||
       pair.facing!==props.facing||typeof props.open!=="boolean")return;
    // The state palette is mixed-radix; only toggle "open", preserving
    // hinge, facing, upper/lower and power on both halves.
    const states=bot.registry.blocksByName[block.name]?.states;
    const index=states?.findIndex(s=>s.name==="open"&&s.type==="bool");
    if(!(index>=0))return;
    const stride=states.slice(index+1).reduce((n,s)=>n*s.num_values,1);
    const delta=props.open?stride:-stride;
    const pending=bot.logixyDoorPending??=new Map();
    const halves=[block,other].map(b=>({pos:b.position,key:b.position.toString(),
        before:b.stateId,after:b.stateId+delta}));
    if(halves.some(h=>pending.has(h.key)))return;
    const column=world.getColumnAt?.(block.position);
    if(!column)return;
    const job={halves};
    for(const h of halves){
        pending.set(h.key,job);
        world.setBlockStateId(h.pos,h.after);
    }
    // Some protection plugins silently consume the click. Never leave a
    // predicted passage behind or write back across a dimension/chunk change.
    job.rollback=()=>{
        clearTimeout(job.timer);
        for(const h of halves){
            if(pending.get(h.key)!==job)continue;
            pending.delete(h.key);
            if(bot.world===world&&world.getColumnAt(h.pos)===column&&
               bot.blockAt(h.pos,false)?.stateId===h.after)world.setBlockStateId(h.pos,h.before);
        }
    };
    job.timer=setTimeout(job.rollback,1800);
}'''

def patch(source):
    marker='usingContinuousItem(){const n=this.itemBeingUsed?.name;'
    click='this.placeBlock(m,B,x,!1,void 0,!C);'
    update='function updateBlockState(x,C){let S=blockAt(x);'
    for token in [marker,click,update]:
        if source.count(token)!=1:
            raise ValueError('Unexpected door hook: '+token)
    source=source.replace(marker,DOORS+marker)
    source=source.replace(click,click+'this.logixyDoor(this.bot,m);')
    return source.replace(update,update+'''
        const pending=m.logixyDoorPending;
        if(pending?.size){
            const key=x.toString(),job=pending.get(key);
            if(job){
                pending.delete(key);
                if(job.halves.find(h=>h.key===key).after!==C)job.rollback();
                else if(job.halves.every(h=>pending.get(h.key)!==job))clearTimeout(job.timer);
            }
        }''')

def generate(root,name):
    data=patch((root/name).read_text()).encode()
    path='./static/js/918.logixy-doors-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
