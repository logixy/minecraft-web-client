"""Rebuild the original Logixy pixel alphabet (fonttools 4.61.1, brotli 1.2.0)."""
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

# Hex row masks, top down. The most significant occupied column is the left edge.
rows = {
    'А':'0e11111f111111','Б':'1f10101e11111e','В':'1e11111e11111e','Г':'1f101010101010',
    'Д':'0e0a0a0a0a123f21','Е':'1f10101e10101f','Ё':'0a001f10101e10101f',
    'Ж':'49492a1c2a4949','З':'1e01010e01011e','И':'11111315191111','Й':'0a0411111315191111',
    'К':'11121418141211','Л':'0f090909090911','М':'111b1515111111','Н':'1111111f111111',
    'О':'0e11111111110e','П':'1f111111111111','Р':'1e11111e101010','С':'0f10101010100f',
    'Т':'1f040404040404','У':'1111110f01010e','Ф':'041f15151f0404','Х':'11110a040a1111',
    'Ц':'2222222222223f01','Ч':'1111110f010101','Ш':'1515151515151f','Щ':'2a2a2a2a2a2a3f01',
    'Ъ':'3010101e11111e','Ы':'2121213d23233d','Ь':'1010101e11111e','Э':'1e01010f01011e',
    'Ю':'26292939292926','Я':'0f11110f050911',
    'а':'0e010f110f','б':'0718101e11110e','в':'1e111e111e','г':'1f10101010','д':'0e0a0a123f21',
    'е':'0e111f100f','ё':'0a000e111f100f','ж':'492a1c2a49','з':'1e010e011e','и':'1113151911',
    'й':'0a041113151911','к':'11121c1211','л':'0f09090911','м':'111b151111','н':'11111f1111',
    'о':'0e1111110e','п':'1f11111111','р':'1e1111111e10','с':'0f1010100f','т':'1f04040404',
    'у':'1111110f010e','ф':'041f1515151f04','х':'110a040a11','ц':'222222223f01','ч':'11110f0101',
    'ш':'151515151f','щ':'2a2a2a2a3f01','ъ':'30101e111e','ы':'21213d233d','ь':'10101e111e',
    'э':'1e010f011e','ю':'2629392926','я':'0f110f0911',
}
assert set(rows)==set('Ёё'+''.join(chr(i) for i in range(0x410,0x450)))
font=FontBuilder(1000,isTTF=True)
names={ord(c):f'uni{ord(c):04X}' for c in rows}
glyphs={'.notdef':TTGlyphPen(None).glyph()}
metrics={'.notdef':(600,0)}
for char,code in rows.items():
    bits=bytes.fromhex(code)
    width=max(bits).bit_length()
    pen=TTGlyphPen(None)
    bottom=-1 if char in 'ДЦЩдцщруф' else 0
    for y,row in enumerate(reversed(bits),bottom):
        x=0
        pattern=f'{row:0{width}b}'
        while x<width:
            if pattern[x]=='0':
                x+=1
                continue
            start=x
            while x<width and pattern[x]=='1':
                x+=1
            left,right=50+100*start,50+100*x
            pen.moveTo((left,y*100))
            pen.lineTo((left,y*100+100))
            pen.lineTo((right,y*100+100))
            pen.lineTo((right,y*100))
            pen.closePath()
    name=names[ord(char)]
    glyphs[name]=pen.glyph()
    metrics[name]=((width+1)*100,50)
font.setupGlyphOrder(list(glyphs))
font.setupCharacterMap(names)
font.setupGlyf(glyphs)
font.setupHorizontalMetrics(metrics)
font.setupHorizontalHeader(ascent=900,descent=-200,lineGap=27)
font.setupNameTable({'familyName':'Logixy Pixel RU','styleName':'Regular'})
font.setupOS2(sTypoAscender=900,sTypoDescender=-200,usWinAscent=900,usWinDescent=200)
font.setupPost()
font.font.recalcTimestamp=False
font.font['head'].created=font.font['head'].modified=3860000000
font.font.flavor='woff2'
font.save(Path(__file__).with_name('logixy-ru.woff2'))
