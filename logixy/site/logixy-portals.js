(function(root){
  'use strict';
  const css = `
  #lx-portal { position:fixed; inset:0; pointer-events:none; overflow:hidden; z-index:90;
    opacity:0; transition:opacity .42s ease-out; contain:strict; }
  #lx-portal[data-phase=enter]{opacity:.64;transition-duration:2.6s}
  #lx-portal.end[data-phase=enter]{opacity:.86;transition-duration:.32s}
  #lx-portal[data-phase=travel]{opacity:.96;transition-duration:.18s}
  #lx-portal.nether{background:radial-gradient(ellipse,#60119744,#8120baa8 52%,#360453)}
  #lx-portal::before,#lx-portal::after{content:"";position:absolute;inset:-12%}
  #lx-portal.nether::before,#lx-portal.nether::after{
    background:repeating-radial-gradient(ellipse at 32% 46%,transparent 0%,#d676ff55 5%,#8120d288 10%,transparent 17%),
    repeating-radial-gradient(ellipse at 74% 66%,#47108744,transparent 8%,#e08aff55 14%,transparent 21%);
    animation:lx-waves 4.5s ease-in-out infinite alternate}
  #lx-portal.nether::after{animation-duration:3.3s;animation-direction:alternate-reverse;opacity:.63}
  @keyframes lx-waves{from{transform:translate(-3%,2%) skewX(-5deg) scale(1.03,1.12)}
     to{transform:translate(4%,-3%) skewX(6deg) scale(1.22,1.04)}}
  #lx-portal.end{background:radial-gradient(ellipse,#103c46,#080c22 50%,#03010b)}
  #lx-portal.end::before,#lx-portal.end::after{
    background:radial-gradient(circle at 20% 30%,#9bfaff 1px,transparent 1.7px) 0 0/107px 131px,
      radial-gradient(circle at 77% 91%,#cbafff 1px,transparent 1.6px) 0 0/157px 93px,
      radial-gradient(circle at 42% 65%,#fff 0.6px,transparent 1px) 0 0/71px 83px;
    animation:lx-stars 3.2s ease-out infinite}
  #lx-portal.end::after{animation-delay:-1.6s;transform-origin:47% 54%}
  @keyframes lx-stars{0%{opacity:0;transform:scale(.92)}35%{opacity:1}100%{opacity:0;transform:scale(1.6)}}
  @media(prefers-reduced-motion:reduce){
    #lx-portal::before,#lx-portal::after{animation:none!important}
    #lx-portal[data-phase]{opacity:.38}}
  `;
  function overlay(doc){
    let el,remove;
    return function(kind,phase){
      clearTimeout(remove);
      if(!kind){
        if(el){el.dataset.phase='exit';remove=setTimeout(()=>{el.remove();el=null},480)}
        return;
      }
      if(!el){
        el=doc.createElement('div');el.id='lx-portal';el.setAttribute('aria-hidden','true');
        const style=doc.createElement('style');style.textContent=css;el.append(style);
        doc.body.append(el);
        void el.offsetWidth;
      }
      el.className=kind;el.dataset.phase=phase;
    }
  }
  function attach(bot,show){
    let dim=bot.game?.dimension,kind=null,travel=false,blocked=false,positioned=false;
    let timeout,until=0,last='',refresh=0;
    function contact(p){
      const ids=bot.registry?.blocksByName;
      if(!ids?.nether_portal||!bot.world?.getBlockType)return null;
      const x0=Math.floor(p.x-.299),x1=Math.floor(p.x+.299),
        z0=Math.floor(p.z-.299),z1=Math.floor(p.z+.299),
        y0=Math.floor(p.y+.001),y1=Math.floor(p.y+(bot.entity.height||1.8)-.001);
      const key=[x0,x1,y0,y1,z0,z1].join(',');
      if(key===last&&refresh-->0)return kind;
      last=key;refresh=4;
      for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++)for(let y=y0;y<=y1;y++){
        const id=bot.world.getBlockType(p.offset(x-p.x,y-p.y,z-p.z));
        if(id===ids.nether_portal.id)return 'nether';
        if(id===ids.end_portal?.id||id===ids.end_gateway?.id)return 'end';
      }
      return null;
    }
    function clear(){
      clearTimeout(timeout);
      if(kind)show(null);
      kind=null;last='';travel=false;positioned=false;
    }
    function finish(){
      clear();blocked=true;
    }
    function tick(){
      const p=bot.entity?.position;
      if(!p||!Number.isFinite(p.x+p.y+p.z)||bot.isAlive===false)return;
      if(travel){
        if(positioned&&Date.now()>=until&&bot.world?.getColumnAt(p))finish();
        return;
      }
      if(blocked){
        if(!bot.world?.getColumnAt(p))return;
        last='';
        if(!contact(p))blocked=false;
        last='';return;
      }
      const next=contact(p);
      if(next===kind)return;
      kind=next;show(kind,'enter');
    }
    function game(){
      const next=bot.game?.dimension,changed=dim!=null&&next!==dim;
      dim=next;
      if(changed&&!travel){
        if(!kind){blocked=true;last='';return}
        travel=true;positioned=false;until=Date.now()+420;
        show(kind,'travel');
        timeout=setTimeout(finish,5000);
      }
    }
    function move(){if(travel)positioned=true}
    function death(){clear();blocked=true}
    const listeners={physicsTick:tick,game,forcedMove:move,death};
    for(const [event,fn] of Object.entries(listeners))bot.on(event,fn);
    bot.once('end',()=>{
      clear();
      for(const [event,fn] of Object.entries(listeners))bot.removeListener(event,fn);
    });
  }
  if(typeof module==='object'&&module.exports){module.exports={attach,overlay};return}
  const api=root.LogixyWorldEvents;
  if(!api?.weather||!root.document)return;
  const weather=api.weather;
  api.weather=function(bot){weather(bot);attach(bot,overlay(root.document))};
})(globalThis);
