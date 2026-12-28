"""Apply only the GUI and world potion texture hooks to the two derived bundles."""
from hashlib import sha256

def generate(root, main, shared):
    def patch(path, prefix, replacements):
        source = (root / path).read_text()
        for old, new in replacements:
            if source.count(old) != 1:
                raise ValueError('Unexpected potion render hook: ' + old)
            source = source.replace(old, new)
        data = source.encode()
        file = './static/js/' + prefix + '.logixy-potions-' + sha256(data).hexdigest()[:12] + '.js'
        (root / file).write_bytes(data)
        return file
    gui = patch(main, 'index', [
        ('.join(""):p.displayName,y=e.components&&',
         '.join(""):(globalThis.LogixyPotions?.label(p,globalThis.loadedData?.language)||window.LogixyLang?.item(p)||p.displayName),y=e.components&&'),
        ('function resolveItemTextures(e){var t,n;',
         'function resolveItemTextures(e){var t,n;'
         'if(e.name==="potion"||e.name==="splash_potion"||e.name==="lingering_potion"){'
         'try{var icon=globalThis.LogixyPotions?.icon(e,getAtlas("items"));if(icon)return{texture:icon}}catch(_){}}'),
    ])
    world = patch(shared, '918', [
        ('var eu=(0,Q._o)((0,B._)((0,S._)({},m),{name:ec}),x,C,ee)',
         'if(ec==="potion"||ec==="splash_potion"||ec==="lingering_potion"){'
         'try{var potion=globalThis.LogixyPotions?.model(ec,m,en.itemsAtlasImage);if(potion)return potion}catch(_){}}'
         'var eu=(0,Q._o)((0,B._)((0,S._)({},m),{name:ec}),x,C,ee)'),
        ('et=(null==(ee=B.renderInfo)?void 0:ee.texture)==="blocks"?this.worldRenderer.material.map:this.worldRenderer.itemsTexture,',
         'et=B.potionTexture||((null==(ee=B.renderInfo)?void 0:ee.texture)==="blocks"?this.worldRenderer.material.map:this.worldRenderer.itemsTexture),'),
    ])
    return gui,world
