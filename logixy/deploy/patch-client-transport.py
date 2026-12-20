"""Pinned 26.1 socket: preserve outgoing pipes during decoder recovery."""
from hashlib import sha256

def generate(root, shared):
    source = (root/shared).read_text()
    # PLAY error recovery reconnects only the decoder. Keep the existing
    # encoder, its error listener, pending writes and compression pipe.
    for old, new in [
        ('setSerializer(m){this.serializer=en({isServer:this.isServer',
         'setSerializer(m,receiveOnly=false){receiveOnly||(this.serializer=en({isServer:this.isServer'),
        ('customPackets:this.customPackets}),this.deserializer=ei({isServer:this.isServer',
         'customPackets:this.customPackets})),this.deserializer=ei({isServer:this.isServer'),
        ('this.splitter.recognizeLegacyPing=m===$.HANDSHAKING,this.serializer.on("error",m=>',
         'this.splitter.recognizeLegacyPing=m===$.HANDSHAKING,receiveOnly||this.serializer.on("error",m=>'),
        ('this.setSerializer($.PLAY),this.compressor?', 'this.setSerializer($.PLAY,true),this.compressor?'),
        # Consume binary messages in order instead of racing FileReaders.
        ('this._handleWebsocket(),x&&this.on("connect",x)',
         'this._ws.binaryType="arraybuffer",this._handleWebsocket(),x&&this.on("connect",x)'),
        ('else if(window.Blob&&C instanceof Blob){let m;var O=new FileReader',
         'else if(C instanceof ArrayBuffer)processBuffer(S.from(C));'
         'else if(window.Blob&&C instanceof Blob){let m;var O=new FileReader'),
        # LiveKit advertises its built-in TLS relay on 443 even when listening
        # elsewhere. The existing HTTPS service owns 443 on this host.
        ('m.iceServers.forEach(m=>{let C={urls:m.urls};',
         '''m.iceServers.forEach(m=>{let C={urls:m.urls.map(url=>url.replace(
             "turns:s3.logixy.net:443?","turns:s3.logixy.net:5349?"))};'''),
        ('B.nextTick(function(){O.bytesWritten+=m.length,C()})',
         'queueMicrotask(function(){O.bytesWritten+=m.length,C()})'),
    ]:
        if source.count(old)!=1:
            raise ValueError('Unexpected transport hook: '+old)
        source=source.replace(old,new)
    data=source.encode()
    name='./static/js/918.logixy-transport-'+sha256(data).hexdigest()[:12]+'.js'
    (root/name).write_bytes(data)
    return name
