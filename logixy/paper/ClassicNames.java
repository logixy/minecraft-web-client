package net.logixy.webplay;

import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.ChannelInboundHandlerAdapter;
import io.papermc.paper.network.ChannelInitializeListenerHolder;
import java.net.InetSocketAddress;
import java.util.regex.Pattern;
import net.kyori.adventure.key.Key;
import net.minecraft.network.Connection;
import net.minecraft.network.protocol.login.ServerboundHelloPacket;
import net.minecraft.server.network.ServerLoginPacketListenerImpl;
import org.bukkit.plugin.java.JavaPlugin;

/** Paper 26.3 build 277. Only the local, authenticated web gateway needs this exception. */
public final class ClassicNames extends JavaPlugin {
    private static final Key KEY = Key.key("logixy", "classic_names");
    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9_А-Яа-яЁё]{1,16}");

    @Override public void onEnable() {
        if (!getServer().getOnlineMode()) throw new IllegalStateException("Requires online-mode");
        ChannelInitializeListenerHolder.addListener(KEY, channel -> {
            if (!(channel.remoteAddress() instanceof InetSocketAddress peer)
                    || !peer.getAddress().isLoopbackAddress()) return;
            Connection connection = channel.pipeline().get(Connection.class);
            if (connection == null) return;
            channel.pipeline().addBefore(channel.pipeline().context(connection).name(),
                    "logixy_classic_names", new ChannelInboundHandlerAdapter() {
                @Override public void channelRead(ChannelHandlerContext ctx, Object packet) throws Exception {
                    if (packet instanceof ServerboundHelloPacket hello) {
                        ctx.pipeline().remove(this);
                        String name = hello.name();
                        // Keep the normal Paper check on every other login. Gravit still
                        // checks the exact name and UUID during the encrypted handshake.
                        if (NAME.matcher(name).matches() && name.chars().anyMatch(c -> c > 127)
                                && connection.getPacketListener() instanceof ServerLoginPacketListenerImpl login) {
                            login.iKnowThisMayNotBeTheBestIdeaButPleaseDisableUsernameValidation = true;
                        }
                    }
                    ctx.fireChannelRead(packet);
                }
            });
        });
    }

    @Override public void onDisable() {
        ChannelInitializeListenerHolder.removeListener(KEY);
    }
}
