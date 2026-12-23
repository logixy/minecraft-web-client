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

TARGET = '''bowAtEntity(entity){
    const bot=this.bot;
    if(bot.version!=="26.1")return false;
    const main=bot.heldItem,offhand=main?.name!=="bow";
    if(offhand&&bot.inventory.slots[45]?.name!=="bow")return false;
    if(offhand&&main&&!["arrow","spectral_arrow","tipped_arrow"].includes(main.name)&&
       (0,et.isItemActivatable)(bot.version,main))return false;
    // Keep trade, mounting, equipment and pet interactions on their normal path.
    const name=entity.name;
    if(!name||/^(villager|wandering_trader|armor_stand|allay|wolf|cat|parrot|horse|skeleton_horse|zombie_horse|donkey|mule|llama|trader_llama|camel|camel_husk|happy_ghast|nautilus|zombie_nautilus)$/.test(name))return false;
    if((name==="pig"||name==="strider")&&entity.equipment?.[7]?.name==="saddle")return false;
    const type=bot.registry.entitiesByName[name]?.type??entity.type;
    if(!["hostile","mob","animal","ambient","water_creature","passive","player"].includes(type))return false;
    this.startUsingItem(offhand?bot.inventory.slots[45]:main,offhand);
    return true;
}'''

def patch_target(source):
    marker = 'activateEntity(m){this.bot.emit("botArmSwingStart"'
    click = '&&(isVillagerForTrade(B)&&'
    if source.count(marker) != 1 or source.count(click) != 1:
        raise ValueError('Unexpected entity click handler')
    source = source.replace(marker, TARGET + marker)
    # Treat a close target like aiming into air, never click the block behind it.
    return source.replace(click, '&&!this.bowAtEntity(B)&&(isVillagerForTrade(B)&&')

def generate(root, name):
    source = (root/name).read_text()
    hook = 'let C=x?45:this.bot.quickBarSlot;this.bot.activateItem(x),this.itemBeingUsed='
    if source.count(hook) != 1:
        raise ValueError('Unexpected bow use hook')
    data = patch_target(source.replace(hook, GUARD + hook)).encode()
    path = './static/js/918.logixy-ammo-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
