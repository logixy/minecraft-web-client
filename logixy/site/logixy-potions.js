// 26.1 client: compose the liquid layer separately from the glass and cork.
(function (root) {
    'use strict';
    const bottles = new Map([['potion',[5,16]],['splash_potion',[5,30]],['lingering_potion',[3,19]]]);
    // Effect colors in registry order. Potion IDs 0..3 are the four bases.
    const colors = [
        3402751,9154528,14270531,4866583,16762624,16262179,11101546,16646020,5578058,13458603,
        9520880,16750848,10017472,16185078,2039587,12779366,5797459,4738376,8889187,7561558,
        16284963,2445989,16262179,9740385,13565951,5882118,12624973,15978425,1950417,8954814,
        745784,4521796,2696993,1484454,14565464,12438015,7891290,10092451,9214860,65518
    ];
    // [effect ID, amplifier + 1], including strong and turtle master variants.
    const bases = [
        [],[],[],[],[15],[15],[13],[13],[7],[7],[7,2],[11],[11],[0],[0],[0,2],
        [1],[1],[1,4],[1,4,10,3],[1,4,10,3],[1,6,10,4],[12],[12],
        [5],[5,2],[6],[6,2],[18],[18],[18,2],[9],[9],[9,2],[4],[4],[4,2],
        [17],[17],[25],[27],[27],[35],[36],[37],[38]
    ];
    const variants = ('water mundane thick awkward night_vision +night_vision invisibility +invisibility '+
        'leaping +leaping !leaping fire_resistance +fire_resistance swiftness +swiftness !swiftness '+
        'slowness +slowness !slowness turtle_master +turtle_master !turtle_master water_breathing +water_breathing '+
        'healing !healing harming !harming poison +poison !poison regeneration +regeneration !regeneration '+
        'strength +strength !strength weakness +weakness luck slow_falling +slow_falling wind_charged weaving oozing infested').split(' ');
    function contentsOf(item) {
        return item.components?.find?.(c=>c.type==='potion_contents' || c.type==='minecraft:potion_contents')?.data;
    }
    function label(item,language) {
        if (!bottles.has(item.name)) return;
        const contents=contentsOf(item),variant=variants[contents?.potionId];
        if (!variant || contents.customName) return;
        const key=variant.replace(/^[+!]/,'');
        const title=language?.['item.minecraft.'+item.name+'.effect.'+key];
        if (!title) return;
        if (variant.startsWith('+')) return title+' +';
        if (variant.startsWith('!')) return title+(key==='slowness'?' IV':key==='turtle_master'?' VI':' II');
        return title;
    }
    function color(item) {
        const contents = contentsOf(item);
        if (Number.isInteger(contents?.customColor)) return contents.customColor & 0xffffff;
        let r=0,g=0,b=0,total=0;
        function add(id,weight=1) {
            const rgb=colors[id];
            if (rgb===undefined || weight<=0) return;
            r+=(rgb>>16)*weight;g+=((rgb>>8)&255)*weight;b+=(rgb&255)*weight;
            total+=weight;
        }
        const effects=bases[contents?.potionId] || [];
        for (let i=0;i<effects.length;i+=2) add(effects[i],effects[i+1]);
        for (const effect of contents?.customEffects || []) {
            if (effect.details?.showParticles!==false) add(effect.id,(effect.details?.amplifier ?? 0)+1);
        }
        return total ? (r/total<<16)|(g/total<<8)|Math.floor(b/total) : 0x385dc6;
    }
    const atlases=new WeakMap();
    const leather=new Map([['leather_boots',18],['leather_chestplate',20],['leather_helmet',22],['leather_leggings',24]]);
    function sprite(name,item,atlas) {
        const lily=name==='lily_pad',x=leather.get(name);
        if (!(lily || x || bottles.has(name)) || !atlas?.width || !atlas.height) return null;
        if (item.components?.some?.(c=>c.type==='item_model' || c.type==='custom_model_data')) return null;
        const dye=x && item.components?.find?.(c=>c.type==='dyed_color'||c.type==='minecraft:dyed_color')?.data;
        const rgb=lily?0x71c35c:x?(dye?.rgb??dye??0xa06540)&0xffffff:color(item),key=name+':'+rgb;
        let cache=atlases.get(atlas);
        if (!cache) atlases.set(atlas,cache=new Map());
        if (cache.has(key)) return cache.get(key);
        const canvas=document.createElement('canvas');
        const w=canvas.width=atlas.width/64,h=canvas.height=atlas.height/64;
        const ctx=canvas.getContext('2d');
        function tile(x,y) { ctx.drawImage(atlas,x*w,y*h,w,h,0,0,w,h); }
        if (lily) tile(41,28);
        else if (x) tile(x,1);
        else tile(20,3);
        const layer=ctx.getImageData(0,0,w,h),pixels=layer.data;
        for (let i=0;i<pixels.length;i+=4) {
            pixels[i]*=(rgb>>16)/255;
            pixels[i+1]*=((rgb>>8)&255)/255;
            pixels[i+2]*=(rgb&255)/255;
        }
        ctx.putImageData(layer,0,0);
        if (x) tile(x+1,1);
        else if (!lily) tile(...bottles.get(name));
        const entry={key,canvas};
        if (cache.size>=128) cache.delete(cache.keys().next().value);
        cache.set(key,entry);
        return entry;
    }
    function icon(item,atlas) {
        const entry=sprite(item.name,item,atlas);
        if (entry) return entry.url ||= entry.canvas.toDataURL();
    }
    function model(name,item,atlas) {
        const entry=sprite(name,item,atlas);
        if (!entry || !root.THREE?.CanvasTexture) return null;
        entry.texture ||= new root.THREE.CanvasTexture(entry.canvas);
        return {u:0,v:0,su:1,sv:1,modelName:entry.key,potionTexture:entry.texture};
    }
    const api={color,icon,model,label};
    if (typeof module==='object' && module.exports) module.exports=api;
    else root.LogixyPotions=api;
})(globalThis);
