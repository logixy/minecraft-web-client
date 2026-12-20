package net.logixy.webplay;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import pro.gravit.launchserver.LaunchServer;
import pro.gravit.launchserver.auth.core.MySQLCoreProvider;
import pro.gravit.launchserver.auth.core.User;
import pro.gravit.launchserver.socket.Client;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** MySQL behaviour remains inherited for every existing launcher request. */
public class WebPlayMySQL extends MySQLCoreProvider {
    private transient GrantStore webGrants;
    private transient HttpServer http;
    private transient ThreadPoolExecutor executor;
    private transient String siteKey;
    private static final Gson JSON = new Gson();

    @Override public void init(LaunchServer server) {
        super.init(server);
        webGrants = new GrantStore();
        try {
            JsonObject config = JSON.fromJson(Files.readString(server.dir.resolve("config/LogixyWebPlay.json")), JsonObject.class);
            siteKey = config.get("siteKey").getAsString();
            if (!siteKey.matches("[0-9a-f]{64}")) throw new IOException("Invalid webplay key");
            http = HttpServer.create(new InetSocketAddress("127.0.0.1", config.get("port").getAsInt()), 16);
            executor = new ThreadPoolExecutor(2, 4, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(32),
                    runnable -> { Thread thread = new Thread(runnable, "logixy-webplay"); thread.setDaemon(true); return thread; });
            http.setExecutor(executor);
            http.createContext("/", this::handle);
            http.start();
            logger.info("LogixyWebPlay: loopback grant API active; existing launcher tokens unchanged");
        } catch (Exception error) {
            if (http != null) http.stop(0);
            if (executor != null) executor.shutdownNow();
            throw new IllegalStateException("Unable to start LogixyWebPlay grant API", error);
        }
    }

    @Override public User checkServer(Client client, String username, String serverID) throws IOException {
        if (client != null && client.permissions != null && client.permissions.hasPerm("launchserver.checkserver")) {
            String serverName = client.getProperty("launchserver.serverName");
            GrantStore.Identity identity = webGrants.consume(username, serverID, serverName);
            if (identity != null) {
                User user = getUserByUUID(identity.uuid());
                if (user != null && !user.isBanned() && user.getUsername().equals(identity.name())) return user;
                return null;
            }
        }
        return super.checkServer(client, username, serverID);
    }

    private void handle(HttpExchange exchange) throws IOException {
        try {
            String path = exchange.getRequestURI().getPath();
            if (path.equals("/health") && exchange.getRequestMethod().equals("GET")) {
                reply(exchange, 200, Map.of("service", "logixy-gravit-webplay", "version", 1));
                return;
            }
            if (!exchange.getRequestMethod().equals("POST")) { reply(exchange, 405, Map.of("error", "Method")); return; }
            if (!path.equals("/grant") && !path.equals("/session/minecraft/join")) {
                reply(exchange, 404, Map.of("error", "Not found")); return;
            }
            if (path.equals("/grant")) {
                String authorization = exchange.getRequestHeaders().getFirst("Authorization");
                byte[] actual = (authorization == null ? "" : authorization).getBytes(StandardCharsets.UTF_8);
                if (!MessageDigest.isEqual(actual, ("Bearer " + siteKey).getBytes(StandardCharsets.UTF_8))) {
                    reply(exchange, 403, Map.of("error", "Forbidden")); return;
                }
            }
            byte[] body = exchange.getRequestBody().readNBytes(4097);
            if (body.length > 4096) { reply(exchange, 413, Map.of("error", "Too large")); return; }
            JsonObject request = JSON.fromJson(new String(body, StandardCharsets.UTF_8), JsonObject.class);
            if (path.equals("/grant")) {
                UUID uuid = UUID.fromString(request.get("uuid").getAsString());
                User user = getUserByUUID(uuid);
                if (user == null || user.isBanned() || !user.getUsername().equals(request.get("name").getAsString())
                        || !user.getUsername().matches("[A-Za-z0-9_А-Яа-яЁё]{1,16}")) {
                    reply(exchange, 403, Map.of("error", "Profile mismatch")); return;
                }
                String token = webGrants.issue(new GrantStore.Identity(uuid, user.getUsername()));
                reply(exchange, 200, Map.of("accessToken", token, "uuid", uuid.toString(), "name", user.getUsername(), "expiresIn", 30));
            } else {
                String profile = request.get("selectedProfile").getAsString();
                if (profile.matches("[0-9a-fA-F]{32}"))
                    profile = profile.replaceFirst("(.{8})(.{4})(.{4})(.{4})(.{12})", "$1-$2-$3-$4-$5");
                if (!webGrants.join(request.get("accessToken").getAsString(), UUID.fromString(profile),
                        request.get("serverId").getAsString())) {
                    reply(exchange, 403, Map.of("error", "Invalid grant")); return;
                }
                exchange.sendResponseHeaders(204, -1);
            }
        } catch (IllegalStateException error) {
            // Capacity/format errors must not expose provider data, tokens, or request bodies.
            safeError(exchange, 429);
        } catch (Exception error) {
            safeError(exchange, 400);
        } finally {
            exchange.close();
        }
    }

    private static void safeError(HttpExchange exchange, int status) {
        try { reply(exchange, status, Map.of("error", "Request rejected")); } catch (Exception ignored) {}
    }

    private static void reply(HttpExchange exchange, int status, Object body) throws IOException {
        byte[] bytes = JSON.toJson(body).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
    }

    @Override public void close() {
        if (http != null) http.stop(0);
        if (executor != null) executor.shutdownNow();
        super.close();
    }
}
