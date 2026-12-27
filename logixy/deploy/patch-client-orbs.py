"""Use protocol 775 XP, Enderman pose and armor state in the pinned client."""
from hashlib import sha256
import re


RENDER = '''
function logixyOrb(root,mesh,e,load){
    if(!mesh)return;
    const plane=mesh.getObjectByName("geometry_default");
    if(plane)plane.visible=false;
    let sprite=root.userData.logixyOrb;
    if(!sprite){
        const map=new FX.CanvasTexture();
        map.flipY=false;map.magFilter=map.minFilter=1003;map.generateMipmaps=false;
        map.repeat.set(.25,.25);
        sprite=new FX.Sprite(new FX.SpriteMaterial({map,alphaTest:.5,toneMapped:false}));
        sprite.name="logixy_xp";sprite.position.y=.25;sprite.scale.setScalar(.5);
        root.userData.logixyOrb=sprite;
        root.add(sprite);
        logixyLayer("experience_orb",load).then(image=>{
            map.image=image;map.needsUpdate=true;
        }).catch(()=>{sprite.visible=false});
    }
    sprite.visible=!(e.metadata?.[0]&32);
    const value=e.metadata?.[8]??e.count??1;
    let tile=0;
    for(const threshold of [3,7,17,37,73,149,307,617,1237,2477]){
        if(value<threshold)break;
        tile++;
    }
    sprite.material.map.offset.set((tile%4)/4,Math.floor(tile/4)/4);
}
function logixyOrbFrame(root,sprite){
    const phase=performance.now()/200+root.originalEntity.id;
    sprite.material.color.setRGB(.5+.5*Math.sin(phase),1,.13+.12*Math.cos(phase));
}
function logixyEnderman(mesh,e,load){
    const head=mesh?.getObjectByName("Head");
    if(!head)return;
    // The exported upper head is raised two model pixels above the jaw.
    head.position.y=e.metadata?.[17]?0:-.125;
    const mat=head.material;
    if(mat.userData.logixyEyes)return;
    mat.userData.logixyEyes=true;
    Promise.all(["enderman","enderman_eyes"].map(n=>logixyLayer("enderman/"+n,load))).then(([skin,eyes])=>{
        const canvas=typeof OffscreenCanvas!=="undefined"?new OffscreenCanvas(64,32):document.createElement("canvas");
        canvas.width=64;canvas.height=32;
        const ctx=canvas.getContext("2d");
        ctx.drawImage(skin,0,0);ctx.drawImage(eyes,0,0);
        const map=new FX.CanvasTexture(canvas);
        map.magFilter=map.minFilter=1003;map.generateMipmaps=false;
        mat.map=map;
    }).catch(()=>{delete mat.userData.logixyEyes});
}
'''

ARMOR = '''function logixyArmor(entity){
    if(entity!==bot.entity)return;
    const attrs=entity?.attributes,armor=attrs?.["generic.armor"]??attrs?.["minecraft:armor"]??attrs?.armor;
    if(!Number.isFinite(armor?.value))return;
    let base=armor.value,add=0,scale=1;
    for(const mod of armor.modifiers??[]){
        if(mod.operation===0)base+=mod.amount;
        else if(mod.operation===1)add+=mod.amount;
        else if(mod.operation===2)scale*=1+mod.amount;
    }
    j(Math.max(0,Math.min(20,Math.floor(base*(1+add)*scale))));
}
bot.on("entityAttributes",logixyArmor);
bot.inventory.on("updateSlot",slot=>{if(slot>=5&&slot<=8)upArmour()}),upArmour(),logixyArmor(bot.entity)'''


def once(text, anchor, replacement):
    if text.count(anchor) != 1:
        raise ValueError('Unexpected orb patch anchor: '+anchor)
    return text.replace(anchor, replacement)


def render(text, worker):
    args = 'i,o,e,Md' if worker else 'O,ec,m,e2.qb'
    root, mesh, entity, load = args.split(',')
    marker = 'function logixyEffects(root,world){'
    code = RENDER.replace('FX.', 'logixyFX.') if worker else RENDER
    text = once(text, marker, code+marker+
                'if(root.userData.logixyOrb)logixyOrbFrame(root,root.userData.logixyOrb);')
    anchor = 'logixyTack('+args+');'
    return once(text, anchor, anchor+f'if({entity}.name==="experience_orb")logixyOrb({args});'
                f'else if({entity}.name==="enderman")logixyEnderman({mesh},{entity},{load});')


def generate(root, main, shared):
    def read(path):
        data = (root/path).read_bytes()
        if sha256(data).hexdigest()[:12] != path[-15:-3]:
            raise ValueError('Unexpected input checksum: '+path)
        return data.decode()

    def write(prefix, text):
        data = text.encode()
        path = prefix+'.logixy-orbs-'+sha256(data).hexdigest()[:12]+'.js'
        (root/path).write_bytes(data)
        return path

    ui = once(read(main), 'turtle:{helmet:2,chestplate:null,',
              'copper:{helmet:2,chestplate:4,leggings:3,boots:1},turtle:{helmet:2,chestplate:null,')
    ui = once(ui, 'bot.inventory.on("updateSlot",upArmour),upArmour()', ARMOR)
    ui = once(ui, 'var r,a=null!=(r=v[e])?r:e,o="block.".concat(a,".").concat(t);',
              '''var r,a=null!=(r=v[e])?r:e;
              if(e==="azalea_leaves"||e==="flowering_azalea_leaves")a="azalea_leaves";
              else if(typeof e==="string"&&e.endsWith("_leaves")&&e!=="cherry_leaves"||
                  ["short_grass","short_dry_grass","tall_dry_grass","bush","grass"].includes(e))a="grass";
              var o="block.".concat(a,".").concat(t);''')
    source = render(read(shared), False)
    worker, = re.findall(r'new Worker\("(threeWorker\.logixy-leads-[a-f0-9]+\.js)"\)', source)
    target = write('threeWorker', render(read(worker), True))
    return write('./static/js/index', ui), write('./static/js/918', once(source, worker, target))
