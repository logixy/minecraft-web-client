// Observe the game stream, not gateway keepalives. Never replay player actions.
(function (root) {
    'use strict';
    function monitor(client, now, notify, report, bot) {
        let received=now(), sent=received, stalled='', since=0, offered=false;
        let lastError=-Infinity, lastReport=-Infinity, ended=false;
        let nextProbe=received+3000, probe=null, serial=0, dig=null, drop=null, lastBytes=0;
        const canProbe=client.version==='26.1' && typeof client.write==='function';
        function packet(data,meta) {
            received=now();
            if (meta?.name==='ping_response' && probe &&
                (String(data.id)===String(probe.id) || String(data.id)===String(probe.previous))) probe=null;
            if (meta?.name==='acknowledge_player_digging' && dig && data.sequenceId>=dig.sequence) dig=null;
            if (drop && ((meta?.name==='spawn_entity' && data.type===bot?.registry?.entitiesByName?.item?.id) ||
                (meta?.name==='set_slot' && data.slot===drop.slot) || meta?.name==='window_items')) drop=null;
        }
        function write(name,data) {
            if (name==='tick_end') sent=now();
            if (name!=='block_dig' || !data) return;
            if ((data.status===0 || data.status===2) && data.sequence>0 && !dig)
                dig={time:now(),sequence:data.sequence};
            if ((data.status===3 || data.status===4) && bot?.heldItem && bot.game?.gameMode==='survival') {
                if (!drop || (drop.count===1 && now()-drop.time>10000))
                    drop={time:now(),count:0,slot:36+bot.quickBarSlot};
                drop.count++;
            }
        }
        function probeServer(t) {
            if (!canProbe || t<nextProbe || client.ended || client.state!=='play') return;
            nextProbe=t+5000;
            // A ping traverses the actual Minecraft connection in both directions.
            // Keep the first unanswered timestamp even when sending another probe.
            probe={id:BigInt(++serial),previous:probe?.id,time:probe?.time ?? t};
            try { client.write('ping_request',{id:probe.id}); }
            catch (_) { error('ping_write'); }
        }
        function error(name) {
            if (ended || now()-lastError<15000) return;
            lastError=now();
            report('Game event skipped: '+name);
            if (!stalled) notify('Ошибка игрового события. Игра продолжается.');
        }
        function warning() { error('protocol_warning'); }
        function stop() {
            ended=true;
            client.removeListener('packet',packet);
            client.removeListener('writePacket',write);
            client.removeListener('warning',warning);
            client.removeListener('end',stop);
            notify('');
        }
        client.on('packet',packet);
        client.on('writePacket',write);
        client.on('warning',warning);
        client.on('end',stop);
        function check(active) {
            if (ended) return;
            const t=now();
            if (!active) {
                sent=received=t;
                probe=dig=drop=null;
                nextProbe=t+3000;
                if (stalled) notify('');
                stalled='';
                return;
            }
            probeServer(t);
            const reason=t-received>=8000?'incoming':t-sent>=8000?'ticks':
                probe && t-probe.time>=8000?'roundtrip':
                dig && t-dig.time>=6000?'dig_ack':
                drop && drop.count>=2 && t-drop.time>=6000?'drop_unseen':'';
            if (!reason) {
                if (stalled) notify('Обмен с сервером восстановлен.');
                stalled='';
            } else if (!stalled) {
                stalled=reason;since=t;offered=false;
                notify(reason==='incoming'||reason==='roundtrip'?'Нет ответа от сервера. Ждём…':
                    reason==='ticks'?'Игра задерживает отправку действий…':
                    reason==='dig_ack'?'Сервер не подтвердил ломание блока.':'Выброшенные предметы не появились.');
                if (t-lastReport>=30000) {
                    lastReport=t;
                    const socket=client.socket;
                    report('Play stream stalled: '+reason+'; digPending='+!!dig+'; dropPending='+!!drop+
                        '; pingPending='+!!probe+'; encoderPipes='+client.serializer?._readableState?.pipesCount+
                        '; socketProgress='+(socket?.bytesWritten>lastBytes)+'; queued='+socket?.writableLength+
                        '; wsPending='+socket?._ws?.bufferedAmount+'; wsState='+socket?._ws?.readyState);
                }
            } else if (!offered && t-since>=5000) {
                offered=true;
                notify('Игра не синхронизируется с сервером.',true);
            }
            lastBytes=client.socket?.bytesWritten || 0;
        }
        return {check,error,stop,get ended(){return ended;}};
    }
    if (typeof module==='object' && module.exports) { module.exports=monitor;return; }
    let node,timer,current,watch;
    function notify(text,retry) {
        clearTimeout(timer);
        node?.remove();
        if (!text || document.hidden || !document.body) return;
        node=document.createElement('div');
        node.setAttribute('role','status');
        node.style.cssText='position:fixed;right:max(12px,env(safe-area-inset-right));top:20%;max-width:min(270px,72vw);padding:9px 12px;border-radius:5px;background:#111d;color:white;font:14px/1.4 system-ui;pointer-events:none;z-index:2147483646';
        node.textContent=text;
        if (retry) {
            const link=document.createElement('a');
            link.href='/webplay/';
            link.textContent='Перезайти'+(document.pointerLockElement?' (сначала Esc)':'');
            link.style.cssText='display:block;color:#a6e9ff;pointer-events:auto;padding:5px 0';
            link.onclick=event=>{
                if (watch?.ended || current!==root.bot?._client || document.pointerLockElement ||
                    new URL(location.href).searchParams.get('logixy')==='taken-over') event.preventDefault();
            };
            node.append(link);
        }
        document.body.append(node);
        timer=setTimeout(()=>node?.remove(),retry?12000:4500);
    }
    root.logixyGameEventError=(client,name)=>{
        if (client===current) watch?.error(name);
    };
    function check() {
        const bot=root.bot, client=bot?._client;
        if (client!==current) {
            watch?.stop();
            current=client;
            watch=client?.on ? monitor(client,()=>performance.now(),notify,
                message=>root.logixyReportClientIssue?.('feature-observation',message),bot) : null;
        }
        watch?.check(!document.hidden && client.state==='play' && !bot.inConfigurationPhase &&
            bot.physicsEnabled!==false && bot.isAlive!==false && !!bot.entity && !!root.miscUiState?.gameLoaded);
    }
    setInterval(check,1000);
    document.addEventListener('visibilitychange',check);
})(globalThis);
