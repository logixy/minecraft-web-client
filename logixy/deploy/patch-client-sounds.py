"""Cache short effects and smooth fishing and splash recordings in both renderers."""
from hashlib import sha256
import re

LOADER = r'''function logixyEffect(owner,loader,url){
    const base="https://raw.githubusercontent.com/dimaka-love/temp-mc-sounds/sounds/sounds/minecraft/sounds/";
    if(typeof url!=="string"||!url.startsWith(base))return loader.loadAsync(url);
    const file=url.slice(base.length);
    if(!/^(?:entity\/bobber\/castfast|(?:liquid|random)\/splash2?|mob\/chicken\/step[12])\.mp3$/.test(file))
        return loader.loadAsync(url);
    // At most seven fixed files per renderer. Reuse decoded PCM, never a
    // playing source: overlapping events keep their own rate and position.
    const cache=owner.logixyEffects??=new Map();
    if(cache.has(file))return cache.get(file);
    const pending=loader.loadAsync(url).then(buffer=>{
        if(file.startsWith("mob/chicken/"))return buffer;
        const level=file==="random/splash.mp3" ? .72 : file==="entity/bobber/castfast.mp3" ? .75 : 1;
        const attack=Math.round(buffer.sampleRate*.008);
        const release=Math.round(buffer.sampleRate*.004);
        for(let channel=0;channel<buffer.numberOfChannels;channel++){
            const samples=buffer.getChannelData(channel);
            // Some variants have leading MP3 silence before a hard onset.
            const first=samples.findIndex(value=>Math.abs(value)>.002);
            if(first<0)continue;
            samples.fill(0,0,first);
            for(let i=first;i<samples.length;i++){
                const t=Math.min(1,(i-first)/attack,(samples.length-1-i)/release);
                samples[i]*=level*t*t*(3-2*t);
            }
        }
        return buffer;
    }).catch(error=>{cache.delete(file);throw error});
    cache.set(file,pending);
    return pending;
}'''

def patch(source, worker):
    # Three.setVolume ramps from the GainNode default (1) with a 10 ms
    # time constant. Set the initial gain before play; keep later slider
    # changes smoothed. Otherwise even a 0.001 splash starts at full volume.
    initial, immediate = (
        ('a.setVolume(l*this.baseVolume),a.setPlaybackRate(i)',
         'a.gain.gain.value=l*this.baseVolume,a.setPlaybackRate(i)')
        if worker else
        ('$.setVolume(es*C.baseVolume),$.setPlaybackRate(B)',
         '$.gain.gain.value=es*C.baseVolume,$.setPlaybackRate(B)'))
    if source.count(initial)!=1:
        raise ValueError('Unexpected positional sound gain hook')
    source=source.replace(initial,immediate)
    load, call, end, fail = (
        ('u.loadAsync(t).then(g=>{if(Date.now()-m>s)',
         'logixyEffect(this,u,t).then(g=>{if(!this.activeSounds.has(a))return;if(Date.now()-m>s)',
         ',u.manager.itemEnd(t)},a.play()})',
         '},a.play()},()=>{this.activeSounds.delete(a);this.soundVolumes.delete(a)})')
        if worker else
        ('ec.loadAsync(x).then(function(S){if(Date.now()-eu>O)',
         'logixyEffect(this,ec,x).then(function(S){if(!C.activeSounds.has($))return;if(Date.now()-eu>O)',
         ',ec.manager.itemEnd(x)},$.play()})',
         '},$.play()},()=>{C.activeSounds.delete($);C.soundVolumes.delete($)})'))
    # Three's FileLoader and AudioLoader already end the fetch and decode.
    # Playback completion isn't another loader event, especially on cache hits.
    if source.count(load)!=1 or source.count(end)!=1:
        raise ValueError('Unexpected Three sound lifecycle')
    return source.replace(load, LOADER+call).replace(end,fail)

def generate(root, name):
    source=patch((root/name).read_text(),False)
    worker,=re.findall(r'new Worker\("(threeWorker\.logixy-mounts-[a-f0-9]+\.js)"\)',source)
    data=patch((root/worker).read_text(),True).encode()
    target='threeWorker.logixy-sounds-'+sha256(data).hexdigest()[:12]+'.js'
    (root/target).write_bytes(data)
    data=source.replace(worker,target).encode()
    path='./static/js/918.logixy-sounds-'+sha256(data).hexdigest()[:12]+'.js'
    (root/path).write_bytes(data)
    return path
