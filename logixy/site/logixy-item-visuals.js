// Visual-only fixes for the pinned v3.3.0 / 26.1 client. No synthetic entities or packets.
(function (root, factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else { root.LogixyItemVisuals=api; api.install(root); }
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    function vector(value) { return [value.x,value.y,value.z]; }
    function restoreVector(value, saved) { value.set(saved[0],saved[1],saved[2]); }
    function snapshot(mesh) {
        return {mesh:mesh,position:vector(mesh.position),rotation:vector(mesh.rotation),
            order:mesh.rotation.order,scale:vector(mesh.scale)};
    }
    function restore(saved) {
        var mesh=saved.mesh;
        restoreVector(mesh.position,saved.position);
        mesh.rotation.set(saved.rotation[0],saved.rotation[1],saved.rotation[2],saved.order);
        restoreVector(mesh.scale,saved.scale);
        if (mesh.updateMatrix) mesh.updateMatrix();
    }
    function isServerItem(root) {
        return root && root.realName==='item' && root.originalEntity &&
            root.originalEntity.name==='item' && Number.isInteger(root.originalEntity.id);
    }
    function itemMesh(root) {
        return root && root.children && root.children.find(function (child) { return child.name==='mesh'; });
    }
    function isRod(item) {
        return item && (item.name==='fishing_rod' || item.name==='minecraft:fishing_rod' ||
            item.fullItem && item.fullItem.name==='fishing_rod');
    }
    // minecraft.jar: fishing_rod -> handheld_rod -> handheld. Native modern renderer
    // uses handheld [0,-90,25], [1.13,3.2,1.13]/16 for EVERY sprite item.
    // Its offhand is mirrored by the camera group, so both hands use this right-hand pose.
    function applyRodDisplay(mesh) {
        mesh.position.set(0,1.6/16,0.8/16);
        mesh.rotation.set(0,Math.PI/2,25*Math.PI/180,'XYZ');
        mesh.scale.set(0.68,0.68,0.68);
        if (mesh.updateMatrix) mesh.updateMatrix();
    }
    // Follow rendered roots, not bot.entities or packet targets. The native root already
    // has a 120ms tween; this short (35ms) filter only damps residual corrections.
    // Hold the previous sample over elapsed time: a 20Hz step has the same response
    // at common sample boundaries, without extrapolating through collisions.
    function smoothDrop(saved, manager, now) {
        var root=saved.root, renderer=manager.worldRenderer, origin=renderer && renderer.sceneOrigin;
        var point=renderer && renderer.version==='26.1' && origin && origin.getWorldPosition(root);
        var valid=point && [point.x,point.y,point.z].every(Number.isFinite);
        var motion=saved.motion, dt=motion ? (now-motion.time)/1000 : 0;
        var target=valid ? vector(point) : null;
        var jump=motion && valid ? Math.hypot.apply(Math,target.map(function (v,i) {
            return v-motion.target[i];
        })) : 0;
        if (!valid) { saved.motion=null;return null; }
        if (!motion || motion.manager!==manager || motion.origin!==origin ||
            dt<0 || dt>0.25 || jump>3) {
            motion=saved.motion={manager:manager,origin:origin,time:now,target:target,visual:target.slice()};
            saved.lastHeight=target[1];dt=0;
        }
        var decay=Math.exp(-dt/0.035);
        motion.visual=motion.visual.map(function (v,i) {
            return motion.target[i]+(v-motion.target[i])*decay;
        });
        var offset=motion.visual.map(function (v,i) { return v-target[i]; });
        var distance=Math.hypot.apply(Math,offset);
        // Never trail by more than half a block, including during fast falls.
        if (distance>0.5) offset=offset.map(function (v) { return v*0.5/distance; });
        motion.visual=target.map(function (v,i) { return v+offset[i]; });
        motion.time=now;motion.target=target;
        // Do not turn gravity-driven motion into a floating idle bob.
        var falling=root.originalEntity.onGround===false ||
            Math.abs(offset[1])>0.005 || Math.abs(target[1]-saved.lastHeight)>0.001;
        saved.lastHeight=target[1];
        // Convert a world-space displacement, not a world-space position. This also
        // handles native parent rotation/scale and scene-origin rebases without drift.
        if (!root.getWorldPosition || !root.worldToLocal || !saved.mesh.position.clone) return null;
        var base=root.getWorldPosition(saved.mesh.position.clone());
        if (root.matrixWorld && root.matrixWorld.determinant()===0) return null;
        var shifted=base.clone();
        shifted.set(base.x+offset[0],base.y+offset[1],base.z+offset[2]);
        root.worldToLocal(base);root.worldToLocal(shifted);
        return {x:shifted.x-base.x,y:shifted.y-base.y,z:shifted.z-base.z,falling:falling};
    }
    // The pinned renderer maps both variants to an empty cart. Batch each
    // cargo model into one draw call, in the native cart's local coordinates.
    function cartCargo(T,kind) {
        var chest=kind==='chest_minecart',size=chest?64:1024;
        var texture=new T.TextureLoader().load(chest?'./textures/entity/chest/normal.png':
            './static/image/blocksAtlasLatest.1f73a474.png');
        texture.magFilter=texture.minFilter=T.NearestFilter;
        texture.generateMipmaps=false;
        texture.colorSpace=T.SRGBColorSpace;
        var positions=[],uvs=[],colors=[];
        function box(x,y,z,w,h,d,side,top) {
            var g=new T.BoxGeometry(w,h,d);
            g.translate(x,y+h/2,z);
            var p=g.attributes.position,uv=g.attributes.uv;
            for (var i=0;i<g.index.count;i++) {
                var index=g.index.getX(i),face=Math.floor(i/6);
                var rect=face===2 && top?top:side;
                var shade=[.78,.78,1,.52,.9,.9][face];
                positions.push(p.getX(index),p.getY(index),p.getZ(index));
                uvs.push((rect[0]+.01+uv.getX(index)*(rect[2]-.02))/size,
                    1-(rect[1]+.01+(1-uv.getY(index))*(rect[3]-.02))/size);
                colors.push(shade,shade,shade);
            }
            g.dispose();
        }
        if (chest) {
            box(0,0,0,14,9,14,[14,33,14,10]);
            box(0,9,0,14,5,14,[14,14,14,5],[28,0,14,14]);
            box(0,7,7.5,2,4,1,[1,1,2,4]);
        } else {
            // 16px hopper_inside, hopper_outside and hopper_top atlas tiles.
            var wall=[688,192,16,6];
            box(0,0,0,4,4,4,[694,204,4,4]);
            box(0,4,0,8,6,8,[692,198,8,6]);
            box(0,10,0,16,1,16,[688,197,16,1],[672,192,16,16]);
            for (var sign of [-1,1]) {
                box(0,11,sign*6.5,16,5,3,wall,[704,sign<0?192:205,16,3]);
                box(sign*6.5,11,0,3,5,10,wall,[sign<0?704:717,195,3,10]);
            }
        }
        var geometry=new T.BufferGeometry();
        geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
        geometry.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
        geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
        var model=new T.Mesh(geometry,new T.MeshBasicMaterial({map:texture,vertexColors:true,toneMapped:false}));
        model.name='logixy_'+kind;
        // The native cart's front is local +X; the latch was on its +Z side.
        if (chest) model.rotation.y=Math.PI/2;
        model.scale.setScalar((chest ? .8 : .74)/16);
        model.position.y=chest ? .265 : .14;
        return model;
    }
    // The server can retain a stale yaw at rest. The model's long axis is +X.
    // Keep the nearest of the two equivalent headings so cargo never flips.
    function railPose(shape,x,z,previous) {
        var yaw,tilt=0;
        switch (shape) {
            case 'east_west': yaw=0;break;
            case 'north_south': yaw=Math.PI/2;break;
            case 'ascending_east': case 'ascending_west':
                yaw=0;tilt=shape==='ascending_east'?Math.PI/4:-Math.PI/4;break;
            case 'ascending_north': case 'ascending_south':
                yaw=Math.PI/2;tilt=shape==='ascending_north'?Math.PI/4:-Math.PI/4;break;
            case 'south_east': case 'south_west': case 'north_east': case 'north_west':
                // Interpolate the tangent from one edge of the bend to the other.
                var east=shape.endsWith('east'),south=shape.startsWith('south');
                var t=Math.max(0,Math.min(1,.5+(east?x:1-x)-(south?z:1-z)));
                yaw=(east===south?1:-1)*(1-t)*Math.PI/2;break;
            default: return null;
        }
        var turns=Math.round((previous-yaw)/Math.PI);
        return {yaw:yaw+turns*Math.PI,tilt:turns%2?-tilt:tilt};
    }
    function alignCart(bot,manager,root,mesh,saved,now) {
        var entity=bot?.entities?.[root.originalEntity?.id];
        if (!entity?.position || !mesh?.rotation || !root.rotation) return;
        var pos=manager.worldRenderer?.sceneOrigin?.getWorldPosition(root) || entity.position;
        var x=Math.floor(pos.x),y=Math.floor(pos.y),z=Math.floor(pos.z);
        if (saved.x!==x || saved.z!==z || saved.y!==y || now>=saved.next) {
            var at=entity.position.clone().set(x,y,z);
            var block=bot.blockAt(at,false);
            if (!block?.name?.endsWith('rail')) block=bot.blockAt(at.offset(0,-1,0),false);
            saved.shape=block?.name?.endsWith('rail')?block.getProperties().shape:null;
            saved.x=x;saved.y=y;saved.z=z;saved.next=now+250;
        }
        var pose=railPose(saved.shape,pos.x-x,pos.z-z,saved.yaw??root.rotation.y);
        if (!pose && saved.yaw==null) return;
        saved.yaw=pose?.yaw;
        var yaw=pose?pose.yaw-root.rotation.y:0,tilt=pose?pose.tilt:0;
        if (mesh.rotation.y!==yaw || mesh.rotation.z!==tilt) {
            mesh.rotation.y=yaw;mesh.rotation.z=tilt;
            mesh.updateMatrix?.();
        }
    }
    function createController(win) {
        var tracks=new WeakMap();
        var drops=new Map(), hands=new Map(), carts=new Map(), cargo=new Map();
        function releaseDrop(id, saved) {
            restore(saved);
            if (saved.mesh.onBeforeRender===saved.callback) saved.mesh.onBeforeRender=saved.nativeCallback;
            drops.delete(id);
        }
        function releaseHand(hand, saved) { restore(saved);hands.delete(hand); }
        function update(manager, now) {
            var entities=manager && manager.entities || {};
            carts.forEach(function (saved,id) {
                var root=entities[id];
                if (root?.realName!==saved.kind || itemMesh(root)!==saved.parent) {
                    saved.model.removeFromParent();
                    carts.delete(id);
                }
            });
            drops.forEach(function (saved,id) {
                var root=entities[id];
                if (!isServerItem(root) || root!==saved.root || root.originalEntity.id!==saved.entityId ||
                    itemMesh(root)!==saved.mesh || saved.manager!==manager ||
                    saved.origin!==(manager.worldRenderer && manager.worldRenderer.sceneOrigin)) releaseDrop(id,saved);
            });
            Object.keys(entities).forEach(function (id) {
                var root=entities[id];
                var kind=root?.realName;
                if (kind?.endsWith('minecart')) {
                    var track=tracks.get(root);
                    if (!track) { track={};tracks.set(root,track); }
                    alignCart(win?.bot,manager,root,itemMesh(root),track,now);
                }
                if (win?.THREE && (kind==='chest_minecart' || kind==='hopper_minecart')) {
                    var parent=itemMesh(root);
                    if (!parent || carts.has(id)) return;
                    if (!cargo.has(kind)) cargo.set(kind,cartCargo(win.THREE,kind));
                    var model=cargo.get(kind).clone();
                    parent.add(model);
                    carts.set(id,{parent:parent,model:model,kind:kind});
                    return;
                }
                if (!isServerItem(root)) return;
                var mesh=itemMesh(root);
                if (!mesh || !mesh.position || !mesh.rotation) return;
                var saved=drops.get(id);
                if (!saved) {
                    saved=snapshot(mesh);saved.root=root;saved.started=now;
                    saved.entityId=root.originalEntity.id;saved.manager=manager;
                    saved.origin=manager.worldRenderer && manager.worldRenderer.sceneOrigin;
                    saved.nativeCallback=mesh.onBeforeRender;
                    // Groups never invoke this callback; renderable meshes otherwise double-spin.
                    saved.callback=function () {};
                    mesh.onBeforeRender=saved.callback;
                    drops.set(id,saved);
                }
                var seconds=Math.max(0,now-saved.started)/1000;
                var offset=smoothDrop(saved,manager,now);
                mesh.position.set(saved.position[0]+(offset ? offset.x : 0),
                    saved.position[1]+(offset ? offset.y : 0)+
                        (offset && offset.falling ? 0 : Math.sin(seconds*2)*0.1),
                    saved.position[2]+(offset ? offset.z : 0));
                mesh.rotation.y=saved.rotation[1]+seconds;
                if (mesh.updateMatrix) mesh.updateMatrix();
            });
            var renderer=manager && manager.worldRenderer;
            hands.forEach(function (saved,hand) {
                if (!renderer || (hand!==renderer.holdingBlock && hand!==renderer.holdingBlockLeft) ||
                    hand.disposed || hand.holdingBlock!==saved.mesh || !isRod(hand.lastHeldItem)) releaseHand(hand,saved);
            });
            if (!renderer) return;
            [renderer.holdingBlock,renderer.holdingBlockLeft].forEach(function (hand) {
                // Legacy hands have no armTransformGroup and use a different animation coordinate
                // system. Do not apply a guessed modern pose to that renderer.
                if (!hand || hand.disposed || !hand.armTransformGroup || hand.currentDisplayType!=='item' ||
                    !isRod(hand.lastHeldItem) || !hand.holdingBlock) return;
                var saved=hands.get(hand);
                if (!saved) {
                    saved=snapshot(hand.holdingBlock);
                    hands.set(hand,saved);
                    applyRodDisplay(saved.mesh);
                }
                // Portrait uses a square viewport. Keep the tip inside it,
                // including when the device rotates while the line is cast.
                var aspect=Math.max(1,renderer.camera?.aspect || 1.5);
                var x=Math.min(0,(aspect-1.34)*.42);
                if (saved.mesh.position.x!==x) {
                    saved.mesh.position.x=x;
                    saved.mesh.updateMatrix?.();
                }
            });
        }
        function dispose() {
            drops.forEach(function (saved,id) { releaseDrop(id,saved); });
            hands.forEach(function (saved,hand) { releaseHand(hand,saved); });
            carts.forEach(function (saved) { saved.model.removeFromParent(); });
            carts.clear();
            cargo.forEach(function (model) {
                model.geometry.dispose();model.material.map.dispose();model.material.dispose();
            });
            cargo.clear();
        }
        return {update:update,dispose:dispose};
    }
    function install(win) {
        var controller=createController(win), list=null, stopped=false, failed=false;
        function report(error) {
            if (win.logixyReportClientIssue) {
                try { win.logixyReportClientIssue('feature-error','Item visuals: '+error.message); } catch (_) {}
            }
        }
        function frame() {
            if (stopped || failed) return;
            try {
                var manager=win.world && win.world.entities;
                if (manager && manager.worldRenderer && manager.worldRenderer.version!=='26.1') manager=null;
                controller.update(manager,win.performance.now());
            } catch (error) {
                failed=true;
                try { controller.dispose(); } catch (_) {}
                report(error);
            }
        }
        function detach() {
            if (!list) return;
            var index=list.indexOf(frame);
            if (index>=0) list.splice(index,1);
            list=null;
        }
        function connect() {
            if (list!==win.beforeRenderFrame) {
                detach();
                if (Array.isArray(win.beforeRenderFrame)) {
                    list=win.beforeRenderFrame;list.push(frame);
                }
            }
        }
        connect();
        var timer=win.setInterval(connect,250);
        return {dispose:function () {
            stopped=true;win.clearInterval(timer);detach();controller.dispose();
        }};
    }
    return {isServerItem:isServerItem,isRod:isRod,applyRodDisplay:applyRodDisplay,railPose:railPose,
        createController:createController,install:install};
});
