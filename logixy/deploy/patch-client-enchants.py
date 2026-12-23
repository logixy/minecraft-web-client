"""Carry 26.1 enchantment components into the inventory and item renderer."""
from hashlib import sha256

HELPERS = r'''
function logixyShine(item){
    const components=item?.components;
    if(!components?.length)return false;
    const override=components.find(c=>c.type==="enchantment_glint_override");
    if(override)return override.data===true;
    return components.some(c=>(c.type==="enchantments"||c.type==="stored_enchantments")&&
        (c.data?.enchantments??c.data)?.length>0);
}
function logixySlot(raw,slot){
    if(!slot||!raw.components?.length)return slot;
    const ench=raw.components.find(c=>c.type==="enchantments"||c.type==="stored_enchantments");
    const data=ench?.data?.enchantments??ench?.data;
    if(Array.isArray(data)&&data.length){
        const registry=globalThis.bot?.registry??globalThis.loadedData;
        slot.enchantments=data.map(e=>{
            const name=e.name??registry?.enchantments?.[e.id]?.name??`#${e.id}`;
            return {name,level:e.level??e.lvl};
        });
    }
    slot.logixyShine=logixyShine(raw);
    return slot;
}
function logixyIcon(src){
    if(!document.getElementById("logixy-glint")){
        const style=document.createElement("style");
        style.id="logixy-glint";
        style.textContent=`@keyframes logixySheen{to{background-position:200% 0,0 200%}}
        .logixy-sheen{position:absolute;inset:0;pointer-events:none;image-rendering:pixelated;
          mask-size:100% 100%;mask-repeat:no-repeat;mix-blend-mode:screen;
          background-image:linear-gradient(115deg,#6931da70 20%,#c18affcc 28%,#7421d94f 38%,#6931da70 70%),
          linear-gradient(30deg,transparent 30%,#7942ee99 42%,transparent 55%);
          background-size:200% 100%,100% 200%;animation:logixySheen 3.6s linear infinite}
        @media(prefers-reduced-motion:reduce){.logixy-sheen{animation:none}}`;
        document.head.append(style);
    }
    return {maskImage:`url(${JSON.stringify(src)})`};
}
function logixyMeshGlint(mesh){
    // The item material is private, but the atlas and geometry are shared.
    const mat=mesh.material;
    if(!mat?.map||!mesh.isMesh)return;
    const clock={value:0},before=mesh.onBeforeRender;
    mesh.onBeforeRender=function(...args){
        clock.value=(performance.now()%3600)/3600;
        before.apply(this,args);
    };
    mat.customProgramCacheKey=()=>"logixy-glint-1";
    mat.onBeforeCompile=shader=>{
        shader.uniforms.logixyTime=clock;
        shader.fragmentShader="uniform float logixyTime;\n"+shader.fragmentShader.replace(
            "#include <opaque_fragment>",`
            float sheen=sin(6.2831853*(dot(vMapUv,vec2(1.7,0.65))-logixyTime));
            float crossSheen=sin(6.2831853*(dot(vMapUv,vec2(-0.9,1.3))-2.0*logixyTime));
            outgoingLight+=vec3(0.18,0.055,0.43)*(0.26+0.65*pow(max(sheen,0.0),4.0)+0.4*pow(max(crossSheen,0.0),4.0));
            #include <opaque_fragment>`);
    };
}
'''

def generate(root, name):
    source = (root/name).read_text()
    for old,new in [
        ('return m?m(x,C):C}', 'return logixySlot(x,m?m(x,C):C)}'),
        ('function formatEnchantment(m){', '''function formatEnchantment(m){
            const key=m.name?.replace(/^minecraft:/,"");
            const name=globalThis.loadedData?.language?.["enchantment.minecraft."+key]??key?.replace(/_/g," ");
            if(m.level===1&&globalThis.bot?.registry?.enchantmentsByName?.[key]?.maxLevel===1)return name;
            m={...m,name};'''),
        ('):null,ep&&(C=2*(x=Math.max', '''):null,
            ef&&en.logixyShine&&(0,O.jsx)("span",{className:"logixy-sheen","aria-hidden":true,style:logixyIcon(ef)}),
            ep&&(C=2*(x=Math.max'''),
        ('eo.mesh.scale.set(es,es,es),{mesh:eo.mesh,',
         'eo.mesh.scale.set(es,es,es),logixyShine(m)&&logixyMeshGlint(eo.mesh),{mesh:eo.mesh,'),
        (').concat(Q.modelName)}', ').concat(Q.modelName,logixyShine(x.fullItem)?":enchanted":"")}'),
    ]:
        if source.count(old)!=1:
            raise ValueError('Unexpected enchantment hook: '+old)
        source=source.replace(old,new)
    data=('(()=>{\n'+HELPERS+source+'\n})();\n').encode()
    path='./static/js/918.logixy-enchants-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
