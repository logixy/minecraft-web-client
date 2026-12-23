"""Check ammunition before sending use_item and starting the local bow draw."""
from hashlib import sha256

GUARD = '''if(m.name==="bow"&&this.bot.version==="26.1"&&this.bot.game.gameMode!=="creative"){
    // Player inventory, hotbar and offhand only. Infinity still needs an arrow.
    const slots=this.bot.inventory.slots;
    let hasArrow=false;
    for(let i=9;i<=45;i++){
        const stack=slots[i];
        if(stack?.count>0&&(stack.name==="arrow"||stack.name==="spectral_arrow"||stack.name==="tipped_arrow")){
            hasArrow=true;
            break;
        }
    }
    if(!hasArrow)return;
}'''

def generate(root, name):
    source = (root/name).read_text()
    hook = 'let C=x?45:this.bot.quickBarSlot;this.bot.activateItem(x),this.itemBeingUsed='
    if source.count(hook) != 1:
        raise ValueError('Unexpected bow use hook')
    data = source.replace(hook, GUARD + hook).encode()
    path = './static/js/918.logixy-ammo-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
