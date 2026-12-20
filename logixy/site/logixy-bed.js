// Render only server-confirmed sleep. A bed click may just set the spawn point.
(function (root) {
    'use strict';
    const sleepers = new WeakMap();
    function render(bot, viewer) {
        const state = sleepers.get(bot);
        if (!state || !viewer?.backend || !bot.entity?.position) return false;
        const {position, yaw} = bot.entity;
        const height = viewer.playerState?.reactive?.eyeHeight ?? 1.62;
        // The renderer adds standing eye height to its input. Target the pillow
        // (9/16 above the block base) plus the sleeping eye height instead.
        const anchor = state.bed || position;
        const camera = anchor.offset(state.bed ? .5 : 0, (state.bed ? .5625 : 0) + .2 - height,
            state.bed ? .5 : 0);
        viewer.backend.updateCamera(camera, state.yaw ?? yaw, 0, {instant:true});
        return true;
    }
    function attach(bot, viewer, show, hide) {
        let bed = null;
        function wake() {
            bed = null;
            if (!sleepers.delete(bot)) return;
            // A pose reset can arrive without the separate wake animation
            // used by the native bed plugin to clear this flag.
            bot.isSleeping = false;
            hide({reactType:'bed'});
            if (bot.entity?.position && viewer?.backend) {
                const e = bot.entity;
                viewer.backend.updateCamera(e.position, e.yaw, e.pitch, {instant:true});
            }
        }
        function metadata(packet) {
            if (packet.entityId !== bot.entity?.id) return;
            const pose = packet.metadata.find(m => m.key === 6 && m.type === 'pose');
            const pillow = packet.metadata.find(m => m.key === 14 && m.type === 'optional_block_pos');
            if (!pose && !pillow) return;
            if ((pose && pose.value !== 2) || (pillow && !pillow.value)) return wake();
            let yaw = sleepers.get(bot)?.yaw;
            if (pillow) {
                const {x,y,z} = pillow.value;
                bed = new bot.entity.position.constructor(x,y,z);
                const facing = bot.blockAt(bed, false)?.getProperties?.().facing;
                yaw = {north:Math.PI,south:0,east:Math.PI/2,west:-Math.PI/2}[facing];
            }
            if (!sleepers.has(bot)) show({reactType:'bed'});
            sleepers.set(bot, {bed,yaw});
            render(bot, viewer);
        }
        bot._client.on('entity_metadata',metadata);
        for (const event of ['wake','death','respawn']) bot.on(event,wake);
        bot.once('end', () => {
            bot._client.removeListener('entity_metadata',metadata);
            wake();
        });
    }
    const api = {attach, render, sleeping:bot => sleepers.has(bot)};
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.LogixyBed = api;
})(globalThis);
