"""Horse menus for protocol 775, using the existing inventory connector and slots."""
from hashlib import sha256


OPEN = '''m._client.on("open_horse_window",x=>{
    // Modern nbSlots is the storage width, not the player inventory offset.
    const columns=x.nbSlots;
    if(!Number.isInteger(columns)||columns<0||columns>5){
        m._client.write("close_window",{windowId:x.windowId});
        return;
    }
    const kind=m.entities[x.entityId]?.name;
    const title=({horse:"Лошадь",donkey:"Осёл",mule:"Мул",llama:"Лама",
        trader_llama:"Лама торговца",camel:"Верблюд",skeleton_horse:"Лошадь-скелет",
        zombie_horse:"Лошадь-зомби"})[kind]||"Инвентарь";
    m.currentWindow=es.createWindow(x.windowId,"HorseWindow",title,2+3*columns);
    const llama=kind==="llama"||kind==="trader_llama";
    m.currentWindow.logixyEquipment=[llama?null:"Седло",
        llama?"Ковёр":["donkey","mule","camel"].includes(kind)?null:"Броня"];
    prepareWindow(m.currentWindow)
})'''

REGISTRY = '''...Object.fromEntries(Array.from({length:6},(_,columns)=>{
    const name="horse_"+columns;
    return [name,{name,title:"Лошадь",backgroundTexture:"1.21.11/textures/gui/container/horse.png",
        backgroundWidth:176,backgroundHeight:166,playerInventoryOffset:{x:8,y:84},
        slots:[{x:8,y:23,group:"container"},{x:8,y:46,group:"container"},
            ...gridSlots(columns,3,80,18,"container"),...playerInv(84)]}];
})),'''

# The bundled GUI sheet provides the frame and player inventory. Draw the
# equipment wells and the variable-width cargo grid beneath native slot nodes.
BACKGROUND = '''function logixyMountPanel(def){
    const labels=globalThis.bot?.currentWindow?.logixyEquipment??[];
    const children=def.slots.filter(s=>s.group==="container"&&labels[s.index]!==null).map(s=>
        O.jsx("div",{style:{position:"absolute",left:s.x-1,top:s.y-17,width:16,height:16,
            boxSizing:"content-box",background:"#8b8b8b",border:"1px solid",
            borderColor:"#373737 #fff #fff #373737"}},s.index));
    labels.forEach((text,i)=>text&&children.push(O.jsx("div",{style:{position:"absolute",left:29,
        top:10+i*23,font:"10px mojangles,minecraft,monospace",color:"#404040"},children:text},"label"+i)));
    if(def.slots.length===38)children.push(O.jsx("svg",{viewBox:"0 0 32 24",style:{
        position:"absolute",left:96,top:4,width:64,height:48,shapeRendering:"crispEdges"},
        children:O.jsx("path",{fill:"#858585",d:"M4 1h2v3h3V1h2v3h2v3h2v3h12v1h3v7h-2v-5h-1v10h-3v-6h-2v6h-2v-6h-6v6h-3v-6H9v6H6V10H1V7h2V5h1zM6 5v2h2V5z",fillRule:"evenodd"})},"mount"));
    return O.jsx("div",{style:{position:"absolute",left:4,top:16,width:168,height:56,
        background:"#c6c6c6",pointerEvents:"none"},children:O.jsx("div",{
        style:{position:"relative",left:-4},children})});
}'''

MOUNT = '''openPlayerInventory=function(){
    if(/^(horse|donkey|mule|llama|trader_llama|camel|skeleton_horse|zombie_horse)$/.test(bot.vehicle?.name)){
        bot._client.write("entity_action",{entityId:bot.entity.id,actionId:5,jumpBoost:0});
        return;
    }
    (0,g.K4)({reactType:"player_win:player"})}'''


def generate(root, main, shared):
    def patch(name, prefix, changes):
        data = (root/name).read_bytes()
        if sha256(data).hexdigest()[:12] != name[-15:-3]:
            raise ValueError('Unexpected inventory checksum: '+name)
        source = data.decode()
        for old, new in changes:
            if source.count(old) != 1:
                raise ValueError('Unexpected horse menu anchor: '+old)
            source = source.replace(old, new)
        data = source.encode()
        path = './static/js/'+prefix+'.logixy-horse-'+sha256(data).hexdigest()[:12]+'.js'
        (root/path).write_bytes(data)
        return path

    entry = patch(main, 'index', [
        ('var mapWindowType=function(e,t){',
         'var mapWindowType=function(e,t){if(e==="HorseWindow")return "horse_"+((t-2)/3);'),
        ('openPlayerInventory=function(){(0,g.K4)({reactType:"player_win:player"})}', MOUNT),
    ])
    anchor = 'var $=Object.fromEntries(Object.entries({player:{name:"player",aliases:["inventory"]'
    image = 'children:(0,O.jsx)("img",{className:"mc-inv-background-image",src:ec,alt:"","aria-hidden":!0,draggable:!1,style:(0,B._)((0,S._)({},ep),{objectPosition:"0 0"})})'
    chunk = patch(shared, '918', [
        ('m._client.on("open_horse_window",x=>{m.currentWindow=es.createWindow(x.windowId,"HorseWindow","Horse",x.nbSlots),prepareWindow(m.currentWindow)})', OPEN),
        (anchor, anchor.replace('{player:', '{'+REGISTRY+'player:')),
        ('ex.slots.map(function(m){return(0,B.jsx)("div",{className:"mc-inv-slot-wrapper"',
         'ex.slots.map(function(m){if(m.index<2&&ex.name.startsWith("horse_")&&'
         'globalThis.bot?.currentWindow?.logixyEquipment?.[m.index]===null)return null;'
         'return(0,B.jsx)("div",{className:"mc-inv-slot-wrapper"'),
        (image+'}),void 0!==ea', 'children:['+image[len('children:'):]+',ei.name.startsWith("horse_")&&logixyMountPanel(ei)]}),void 0!==ea'),
        ('return(0,O.jsxs)("div",{className:"mc-inv-background",',
         BACKGROUND+'return(0,O.jsxs)("div",{className:"mc-inv-background",'),
    ])
    return entry, chunk
