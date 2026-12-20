// Rendering fixes for the pinned 26.1 web client. All entities remain server-authoritative.
(function (root, factory) {
    'use strict';
    var api=factory();
    if (typeof module==='object' && module.exports) module.exports=api;
    else { root.LogixyEntityFeatures=api; api.install(root); }
})(typeof window==='object'?window:globalThis,function () {
    'use strict';
    function simplify(value) {
        if (Array.isArray(value)) return value.map(simplify);
        if (!value || typeof value!=='object') return value;
        if (typeof value.type==='string' && Object.prototype.hasOwnProperty.call(value,'value')) return simplify(value.value);
        var result={};
        Object.keys(value).forEach(function (key) { result[key]=simplify(value[key]); });
        return result;
    }
    function resolvePainting(holder, registry, manifest) {
        // Vanilla initializes the holder from the first entry in the negotiated registry.
        // Non-default metadata can omit that field on spawn.
        if (holder==null) holder={variantId:0};
        var entry=typeof holder==='number'?registry[holder]:
            holder.variantData || registry[holder.variantId];
        if (!entry) return null;
        var data=simplify(entry.value || entry);
        var name=data.asset_id || data.assetId || entry.key;
        if (typeof name!=='string' || !/^minecraft:[a-z0-9_]+$/.test(name)) return null;
        name=name.slice(10);
        var asset=manifest[name];
        if (!asset) return null;
        var width=Number(data.width || asset.width), height=Number(data.height || asset.height);
        if (!(width>=1 && width<=16 && height>=1 && height<=16)) return null;
        return {name:name,width:width,height:height,texture:asset.texture};
    }
    function facingNormal(direction) {
        return [{x:0,y:-1,z:0},{x:0,y:1,z:0},{x:0,y:0,z:-1},
            {x:0,y:0,z:1},{x:-1,y:0,z:0},{x:1,y:0,z:0}][direction] || null;
    }
    function paintingDirection(metadata, spawn) {
        var value=metadata && metadata[8];
        if (value==null && spawn) value=spawn.data!=null?spawn.data:spawn.objectData;
        return value==null?3:value; // HangingEntity.DEFAULT_DIRECTION is SOUTH.
    }
    function paintingCenter(anchor, info, direction) {
        var normal=facingNormal(direction);
        if (!normal) return null;
        var across=info.width%2===0?0.5:0, up=info.height%2===0?0.5:0;
        return {
            x:anchor.x+0.5-normal.x*0.46875+(normal.y?across:normal.z*across),
            y:anchor.y+0.5-normal.y*0.46875+(normal.y?0:up),
            z:anchor.z+0.5-normal.z*0.46875+(normal.y?up:-normal.x*across)
        };
    }
    const paintingTargets=new WeakMap();
    function paintingTarget(entity) { return paintingTargets.get(entity); }
    function ownerId(entity, packet) {
        var value=entity && entity.ownerId;
        if (!Number.isInteger(value) && entity && entity.owner) value=entity.owner.id;
        if (!Number.isInteger(value) && packet) value=packet.data!=null?packet.data:packet.objectData;
        return Number.isInteger(value) && value>0?value:null;
    }
    function isBobber(entity) {
        return entity && (entity.name==='fishing_bobber' || entity.name==='fishing_hook');
    }
    function rodTip(T,world) {
        if (world.playerStateReactive?.perspective!=='first_person' || !world.camera) return null;
        var hand=[world.holdingBlock,world.holdingBlockLeft].find(function (h) {
            var item=h?.lastHeldItem;
            return h?.armTransformGroup && h.camera && h.holdingBlock && !h.disposed &&
                (item?.name==='fishing_rod' || item?.name==='minecraft:fishing_rod' || item?.fullItem?.name==='fishing_rod');
        });
        var mesh=hand?.holdingBlock.children[0],geometry=mesh?.geometry;
        if (!geometry || !mesh.matrixWorld) return null;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        // Center of the last opaque pixel of the extruded 16x16 cast rod.
        // Use the rendered matrix (includes left-hand mirroring and swing).
        var max=geometry.boundingBox.max;
        var tip=new T.Vector3(max.x-1/32,max.y-1/32,0).applyMatrix4(mesh.matrixWorld)
            .applyMatrix4(hand.camera.matrixWorldInverse);
        if (tip.z>=-hand.camera.near) return null;
        var depth=-tip.z;
        tip.applyMatrix4(hand.camera.projectionMatrix);
        // Portrait hands occupy a square viewport anchored at the bottom.
        var camera=world.camera;
        if (camera.aspect<1) tip.y=(tip.y+1)*camera.aspect-1;
        camera.updateWorldMatrix(true,false);
        tip.z=0;
        tip.applyMatrix4(camera.projectionMatrixInverse);
        tip.multiplyScalar(-depth/tip.z).applyMatrix4(camera.matrixWorld);
        // Scene positions are rebased; the line path uses Minecraft coordinates.
        tip.add(world.sceneOrigin);
        return [tip.x,tip.y,tip.z].every(Number.isFinite)?tip:null;
    }
    function linePoints(bobber, owner, local,tip) {
        var yaw=owner.yaw || 0, eye=owner.eyeHeight || owner.height || 1.62;
        var end=tip || {
            x:owner.position.x+Math.cos(yaw)*0.25-Math.sin(yaw)*0.45,
            y:owner.position.y+eye-(local?0.25:0.45),
            z:owner.position.z-Math.sin(yaw)*0.25-Math.cos(yaw)*0.45
        };
        var points=[];
        for (var i=0;i<=24;i++) {
            var t=i/24;
            points.push({x:(end.x-bobber.position.x)*t,
                y:(bobber.tieHeight ?? .08)+(end.y-bobber.position.y-(bobber.tieHeight ?? .08))*(t*t+t)/2,
                z:(end.z-bobber.position.z)*t});
        }
        return points;
    }
    function rodProperties(item, properties, registry, cast) {
        var name=item && item.name;
        var id=item && (item.itemId!=null?item.itemId:item.type);
        if (!name && registry && registry.items && registry.items[id]) name=registry.items[id].name;
        if (name!=='fishing_rod' || properties && properties['minecraft:display_context']!=='firstperson') return properties;
        return Object.assign({},properties,{'minecraft:fishing_rod/cast':!!cast,'fishing_rod/cast':!!cast});
    }
    function paintingMesh(T, info, material) {
        var geometry=new T.BoxGeometry(info.width,info.height,1/16);
        var mesh=new T.Mesh(geometry,material);
        mesh.name='logixy_painting';
        return mesh;
    }
    function waterSurface(bot, position) {
        if (!bot.blockAt || !position.floored) return null;
        var base=position.floored();
        for (var i=-1;i<=12;i++) {
            var block=bot.blockAt(base.offset(0,i,0),false);
            if (!block) return null;
            if (!['water','bubble_column','kelp','kelp_plant','seagrass','tall_seagrass'].includes(block.name)) {
                if (i>0) return null;
                continue;
            }
            var above=bot.blockAt(base.offset(0,i+1,0),false);
            if (!above) return null;
            if (!['air','cave_air','lily_pad','void_air'].includes(above.name)) continue;
            var level=Number(block.getProperties?.().level || 0);
            var surface=base.y+i+(8-(level<8?level:0))/9;
            return position.y<=surface+.14?surface:null;
        }
        return null;
    }
    function sampleFloat(bot,visual,p,now,hooked) {
        if (hooked) {
            visual.water=null;visual.surface=null;visual.nextSample=0;
            return;
        }
        if (now<visual.nextSample) return;
        visual.nextSample=now+50;
        var last=visual.water;
        var nearby=last && Math.hypot(last.x-p.x,last.z-p.z)<.8 && p.y<last.y+.45;
        // Check the known water column first: projectile prediction may carry
        // the entity far below the surface between network corrections.
        var level=nearby?waterSurface(bot,p.offset(0,last.y-p.y,0)):null;
        if (level===null) level=waterSurface(bot,p);
        if (level!==null) {
            visual.water={x:p.x,z:p.z,y:level,time:now};
        } else if (!nearby || now-last.time>1200) {
            visual.water=null;
        }
        visual.surface=visual.water?.y ?? null;
    }
    function bobberY(y,surface,biting,now) {
        if (surface===null) return y;
        // The entity dips below the surface; the sprite is anchored separately.
        return surface+(biting?-.05+.014*Math.sin(now*.03):.09+.025*Math.sin(now*.006));
    }
    // Server particle coordinates trace the fish's approach. Batch ripples
    // and the bite splash into one bounded line buffer per active float.
    function ripple(visual,x,z,now,bite) {
        if (!visual.ripples) visual.ripples=[];
        if (visual.ripples.length===24) visual.ripples.shift();
        visual.ripples.push({x:x,z:z,start:now,bite:bite});
    }
    function drawRipples(T,visual,now) {
        var list=visual.ripples;
        if (!list) return;
        while (list.length && now-list[0].start>650) list.shift();
        if (!list.length || visual.surface===null) {
            if (visual.wake) visual.wake.visible=false;
            return;
        }
        if (!visual.wake) {
            var geometry=new T.BufferGeometry();
            geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(24*24*6),3));
            visual.wake=new T.LineSegments(geometry,new T.LineBasicMaterial({color:0xc1f5ff,toneMapped:false}));
            visual.wake.frustumCulled=false;
            visual.root.add(visual.wake);
        }
        var wake=visual.wake,attr=wake.geometry.getAttribute('position'),count=0;
        var center=visual.position,y=visual.surface-center.y+.075;
        list.forEach(function (r) {
            var t=(now-r.start)/(r.bite?650:410);
            if (t>=1) return;
            var x=r.x-center.x,z=r.z-center.z,radius=r.bite ? .14+.77*t : .045+.18*t;
            for (var i=0;i<12;i++) {
                var a=i*Math.PI/6,b=a+.46*(1-t),dx=Math.cos(a),dz=Math.sin(a);
                attr.setXYZ(count++,x+radius*dx,y,z+radius*dz);
                attr.setXYZ(count++,x+radius*Math.cos(b),y,z+radius*Math.sin(b));
                if (r.bite && t<.78) {
                    var h=t*(.78-t)*(i%2?3.5:2);
                    attr.setXYZ(count++,x+radius*dx,y+h,z+radius*dz);
                    attr.setXYZ(count++,x+radius*dx,y+h+.09,z+radius*dz);
                }
            }
        });
        attr.needsUpdate=true;wake.geometry.setDrawRange(0,count);wake.visible=count>0;
    }
    function fishingGroup(T, fallback, spriteTexture) {
        var group=new T.Group();
        var geometry=new T.BufferGeometry();
        geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(25*3),3));
        var line=new T.Line(geometry,new T.LineBasicMaterial({color:0x151b18}));
        line.name='logixy_fishing_line';line.frustumCulled=false;group.add(line);
        if (spriteTexture) {
            var sprite=new T.Sprite(new T.SpriteMaterial({map:spriteTexture,transparent:false,
                alphaTest:0.1,toneMapped:false,depthWrite:true}));
            sprite.name='logixy_fishing_bobber';sprite.scale.set(0.5,0.5,0.5);
            // The red pixel row in the 8x8 hook texture is centered at (4.5,2.5).
            // Anchor the line there, including when looking straight down.
            sprite.center.set(4.5/8,1-2.5/8);
            sprite.position.y=.08;group.add(sprite);
        } else if (fallback) {
            var bobber=new T.Mesh(new T.BoxGeometry(0.13,0.13,0.13),
                [0xffffff,0xffffff,0xd54737,0xffffff,0xffffff,0xffffff].map(function (color) {
                    return new T.MeshBasicMaterial({color:color});
                }));
            bobber.position.y=0.07;group.add(bobber);
        }
        return group;
    }
    function showFloat(visual,y,surface) {
        var sprite=visual.root.children[1];
        // Keep the same depth-tested billboard in flight and on water.
        // At a bite, leave the center just above even a full-height water mesh.
        visual.tieHeight=surface===null ? .08 : Math.max(.08,surface+1/9+.004-y);
        sprite.position.y=visual.tieHeight;
    }
    // Entities.render() recomputes root.visible for occlusion AFTER beforeRenderFrame.
    // Hide only the model child, otherwise its pink "unknown entity" mesh reappears.
    function releaseNative(visual) {
        if (visual.nativeMesh) visual.nativeMesh.visible=visual.nativeVisibility;
        visual.nativeMesh=null;
    }
    function replaceNative(visual, native) {
        var mesh=native && native.children && native.children.find(function (child) { return child.name==='mesh'; });
        if (visual.nativeMesh!==mesh) {
            releaseNative(visual);
            if (mesh) { visual.nativeMesh=mesh;visual.nativeVisibility=mesh.visible; }
        }
        if (mesh) mesh.visible=false;
    }
    function install(win) {
        var manifest={}, active=null, states=new WeakMap(), materials=new Map(), frameList=null, bobberTexture=null;
        var base='/webplay/client/features/';
        win.fetch(base+'paintings.json').then(function (response) {
            if (!response.ok) throw new Error('Painting manifest HTTP '+response.status);
            return response.json();
        }).then(function (value) { manifest=value; }).catch(function (error) {
            if (win.logixyReportClientIssue) win.logixyReportClientIssue('feature-error',error.message);
        });
        function report(message) {
            if (win.logixyReportClientIssue) win.logixyReportClientIssue('feature-observation',message);
        }
        function renderer() {
            var manager=win.world && win.world.entities;
            return manager && manager.worldRenderer;
        }
        function disposeVisual(state, id) {
            var visual=state.visuals.get(id);
            if (!visual) return;
            visual.origin.removeAndUntrack(visual.root);
            visual.root.traverse(function (object) {
                if (object.geometry && !object.isSprite) object.geometry.dispose();
                if (visual.kind==='bobber' && object.material) {
                    (Array.isArray(object.material)?object.material:[object.material]).forEach(function (material) { material.dispose(); });
                }
            });
            state.visuals.delete(id);
            releaseNative(visual);
        }
        function stop(state) {
            state.closed=true;
            state.cast=false;
            Array.from(state.visuals.keys()).forEach(function (id) { disposeVisual(state,id); });
            state.entities.clear();
        }
        function attach(bot) {
            if (!bot || !bot._client || bot.version!=='26.1' || states.has(bot)) return;
            if (active && !active.closed) stop(active);
            var state={bot:bot,registry:[],entities:new Map(),metadata:new Map(),spawnData:new Map(),
                visuals:new Map(),closed:false,cast:false,observations:0};
            states.set(bot,state);active=state;
            function observe(entity) {
                if (entity && (entity.name==='painting' || isBobber(entity)) && state.entities.size<256) {
                    state.entities.set(entity.id,entity);
                    if (entity.name==='painting' && !state.paintingObserved) {
                        state.paintingObserved=true;
                        setTimeout(function () {
                            if (!state.closed) report('Painting entity received; variant registry entries: '+state.registry.length+
                                '; visual created: '+state.visuals.has(entity.id));
                        },2000);
                    }
                    if (isBobber(entity) && ownerId(entity,state.spawnData.get(entity.id))===bot.entity?.id && state.observations++<4) {
                        report('Server fishing bobber received for this player');
                    }
                }
            }
            Object.values(bot.entities || {}).forEach(observe);
            bot.on('entitySpawn',observe);
            bot.on('entityGone',function (entity) {
                paintingTargets.delete(entity);
                state.entities.delete(entity.id);state.metadata.delete(entity.id);state.spawnData.delete(entity.id);
                disposeVisual(state,entity.id);
            });
            bot.on('end',function () { stop(state); });
            bot.on('respawn',function () {
                Array.from(state.visuals.keys()).forEach(function (id) { disposeVisual(state,id); });
                state.entities.clear();state.metadata.clear();state.spawnData.clear();state.cast=false;
            });
            bot._client.on('registry_data',function (packet) {
                if (packet.id==='minecraft:painting_variant') state.registry=packet.entries;
            });
            bot._client.on('spawn_entity',function (packet) { state.spawnData.set(packet.entityId,packet); });
            bot._client.on('world_particles',function (packet) {
                var type=packet.particle?.type;
                if (state.closed || (type!=='fishing' && type!=='bubble' && type!=='splash')) return;
                state.visuals.forEach(function (visual) {
                    if (visual.kind!=='bobber' || !Number.isFinite(visual.surface)) return;
                    var p=visual.position;
                    if (Math.abs(packet.y-visual.surface)>1 || Math.hypot(packet.x-p.x,packet.z-p.z)>6) return;
                    if (type!=='fishing' && !visual.followUntil) return;
                    var now=performance.now();
                    if (type==='fishing') visual.followUntil=now+450;
                    if (now<=visual.followUntil) ripple(visual,packet.x,packet.z,now,false);
                });
            });
            bot._client.on('entity_metadata',function (packet) {
                if (!state.entities.has(packet.entityId)) return;
                var previous=state.metadata.get(packet.entityId) || {};
                (packet.metadata || []).forEach(function (entry) { previous[entry.key]=entry.value; });
                state.metadata.set(packet.entityId,previous);
            });
            var write=bot._client.write;
            bot._client.write=function (name, packet) {
                var result=write.apply(this,arguments);
                if (name==='use_item' && !state.closed && state.observations<4) {
                    var item=(packet.hand===1 || packet.hand==='off_hand')?bot.inventory?.slots[45]:bot.heldItem;
                    if (item && item.name==='fishing_rod') {
                        state.observations++;
                        setTimeout(function () {
                            if (!state.closed) report('Fishing use sent; own server bobber present: '+Array.from(state.entities.values()).some(function (entity) {
                                return isBobber(entity) && ownerId(entity,state.spawnData.get(entity.id))===bot.entity?.id;
                            }));
                        },1500);
                    }
                }
                return result; // No injected use/retract packets or client-side invented catches.
            };
        }
        function texture(T, name) {
            var value=new T.TextureLoader().load(base+'paintings/'+name+'.png');
            value.magFilter=T.NearestFilter;value.minFilter=T.NearestFilter;
            value.generateMipmaps=false;
            if (T.SRGBColorSpace) value.colorSpace=T.SRGBColorSpace;
            return value;
        }
        function material(T, info) {
            if (materials.has(info.texture)) return materials.get(info.texture);
            var back=new T.MeshBasicMaterial({map:texture(T,'back'),toneMapped:false});
            var front=new T.MeshBasicMaterial({map:texture(T,info.texture),toneMapped:false});
            var result=[back,back,back,back,front,back];
            materials.set(info.texture,result);
            return result;
        }
        function frame() {
            var state=active, T=win.THREE, world=renderer();
            if (!state || state.closed || !T || !world || !world.sceneOrigin) return;
            var origin=world.sceneOrigin, bot=state.bot, manager=win.world.entities;
            state.cast=false;
            state.entities.forEach(function (entity,id) {
                if (isBobber(entity) && ownerId(entity,state.spawnData.get(id))===bot.entity?.id) state.cast=true;
            });
            if (!world.__logixyRodProperties && typeof world.getItemRenderData==='function') {
                var get=world.getItemRenderData;
                world.getItemRenderData=function (item, props) {
                    var current=active;
                    return get.call(this,item,rodProperties(item,props,current?.bot.registry,current?.cast));
                };
                world.__logixyRodProperties=true;
            }
            state.entities.forEach(function (entity,id) {
                if (!entity.position) return;
                var visual=state.visuals.get(id), native=manager.entities[id];
                if (entity.name==='painting') {
                    var values=state.metadata.get(id) || entity.metadata || {};
                    var info=resolvePainting(values[9],state.registry,manifest);
                    var direction=paintingDirection(values,state.spawnData.get(id));
                    var normal=facingNormal(direction);
                    if (!info || !normal) return;
                    var key=info.name+':'+info.width+':'+info.height;
                    if (visual && visual.key!==key) { disposeVisual(state,id);visual=null; }
                    if (!visual) {
                        var group=new T.Group();group.add(paintingMesh(T,info,material(T,info)));
                        origin.addAndTrack(group);
                        visual={kind:'painting',root:group,origin:origin,key:key};
                        state.visuals.set(id,visual);
                    }
                    replaceNative(visual,native);
                    // Spawn coordinates are the attachment block, not the painting's visual center.
                    // Prediction applies gravity to the generic entity. Use the
                    // immutable hanging block from spawn for both sight and hits.
                    var spawn=state.spawnData.get(id);
                    if (!visual.anchor) visual.anchor={x:entity.position.x,y:entity.position.y,z:entity.position.z};
                    var anchor=Number.isFinite(spawn?.x)?spawn:visual.anchor;
                    var center=paintingCenter(anchor,info,direction);
                    if (visual.direction!==direction || visual.anchorUsed!==anchor) {
                        var halfX=normal.x?1/32:info.width/2,halfZ=normal.z?1/32:info.width/2;
                        paintingTargets.set(entity,{center:center,boxes:[[-halfX,-info.height/2,-halfZ,halfX,info.height/2,halfZ]]});
                        visual.anchorUsed=anchor;
                    }
                    visual.root.position.set(center.x+normal.x*0.001,center.y+normal.y*0.001,center.z+normal.z*0.001);
                    if (visual.direction!==direction) {
                        visual.root.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),new T.Vector3(normal.x,normal.y,normal.z));
                        visual.direction=direction;
                    }
                } else {
                    var ownerKey=ownerId(entity,state.spawnData.get(id));
                    var owner=bot.entities[ownerKey] || (ownerKey===bot.entity?.id?bot.entity:null);
                    if (!owner || !owner.position) return;
                    if (!visual) {
                        // A native root can be the generic pink unknown-entity cube,
                        // not a functional bobber model. Always provide our own model.
                        if (!bobberTexture) {
                            bobberTexture=new T.TextureLoader().load(base+'fishing_hook.png');
                            bobberTexture.magFilter=T.NearestFilter;bobberTexture.minFilter=T.NearestFilter;
                            bobberTexture.generateMipmaps=false;
                            if (T.SRGBColorSpace) bobberTexture.colorSpace=T.SRGBColorSpace;
                        }
                        var fishing=fishingGroup(T,true,bobberTexture);origin.addAndTrack(fishing);
                        visual={kind:'bobber',root:fishing,origin:origin};state.visuals.set(id,visual);
                    }
                    replaceNative(visual,native);
                    var now=performance.now(),p=entity.position;
                    var meta=state.metadata.get(id) || entity.metadata || {};
                    sampleFloat(bot,visual,p,now,meta[8]>0);
                    var biting=!!meta[9],surface=visual.surface;
                    if (biting && !visual.biting) ripple(visual,p.x,p.z,now,true);
                    visual.biting=biting;
                    var y=bobberY(p.y,surface,biting,now);
                    showFloat(visual,y,surface);
                    // addAndTrack stores absolute writes but returns scene-relative
                    // coordinates on reads. Keep both ends in the same world frame.
                    visual.position={x:p.x,y:y,z:p.z};
                    visual.root.position.set(p.x,y,p.z);
                    drawRipples(T,visual,now);
                    var local=owner.id===bot.entity?.id;
                    var points=linePoints(visual,owner,local,local?rodTip(T,world):null);
                    var attribute=visual.root.children[0].geometry.getAttribute('position');
                    points.forEach(function (point,index) { attribute.setXYZ(index,point.x,point.y,point.z); });
                    attribute.needsUpdate=true;
                }
            });
        }
        function safeFrame() {
            try { frame(); }
            catch (error) {
                if (active && !active.closed) {
                    if (win.logixyReportClientIssue) win.logixyReportClientIssue('feature-error','Entity renderer: '+error.message);
                    try { stop(active); } catch (_) { active.closed=true; }
                }
            }
        }
        // Capture registry packets immediately, before the fast login/configuration exchange.
        var descriptor=Object.getOwnPropertyDescriptor(win,'bot'), value=win.bot;
        if (!descriptor || descriptor.configurable) {
            Object.defineProperty(win,'bot',{configurable:true,enumerable:true,
                get:function () { return descriptor?.get?descriptor.get.call(win):value; },
                set:function (bot) { value=bot;if (descriptor?.set) descriptor.set.call(win,bot);attach(bot); }});
        }
        attach(value);
        var interval=setInterval(function () {
            attach(win.bot);
            if (Array.isArray(win.beforeRenderFrame) && frameList!==win.beforeRenderFrame) {
                frameList=win.beforeRenderFrame;frameList.push(safeFrame);
            }
            if (!frameList) safeFrame();
        },250);
        return {dispose:function () {
            clearInterval(interval);
            if (active && !active.closed) stop(active);
            if (frameList) {
                var index=frameList.indexOf(safeFrame);
                if (index>=0) frameList.splice(index,1);
            }
        }};
    }
    return {rodTip:rodTip,waterSurface:waterSurface,bobberY:bobberY,sampleFloat:sampleFloat,showFloat:showFloat,
        ripple:ripple,drawRipples:drawRipples,
        simplify:simplify,resolvePainting:resolvePainting,facingNormal:facingNormal,
        paintingDirection:paintingDirection,paintingCenter:paintingCenter,paintingTarget:paintingTarget,
        ownerId:ownerId,linePoints:linePoints,rodProperties:rodProperties,
        paintingMesh:paintingMesh,fishingGroup:fishingGroup,replaceNative:replaceNative,releaseNative:releaseNative,install:install};
});
