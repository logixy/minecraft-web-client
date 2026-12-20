import net.logixy.webplay.GrantStore;
import net.logixy.webplay.WebPlayMySQL;
import pro.gravit.launchserver.auth.core.User;
import pro.gravit.launcher.ClientPermissions;
import pro.gravit.launchserver.socket.Client;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.*;
import java.net.http.*;
import java.util.UUID;

/** Isolated functional tests. No production database, accounts, or cryptographic credentials. */
public class WebPlayApiTest {
    static final UUID ID = UUID.fromString("11111111-2222-4333-8444-555555555555");
    static final String NAME = "WebPlayTest";
    static final String KEY = "a".repeat(64);
    static class TestProvider extends WebPlayMySQL {
        @Override public User getUserByUUID(UUID uuid) {
            if (!ID.equals(uuid)) return null;
            return new User() {
                public UUID getUUID() { return ID; }
                public String getUsername() { return NAME; }
                public ClientPermissions getPermissions() { return new ClientPermissions(); }
            };
        }
    }
    static void set(Object instance, String name, Object value) throws Exception {
        Field field = WebPlayMySQL.class.getDeclaredField(name);
        field.setAccessible(true);
        field.set(instance, value);
    }
    static void check(boolean value) { if (!value) throw new AssertionError(); }
    static HttpResponse<String> post(HttpClient client, String base, String path, String key, String body) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create(base + path)).header("Content-Type","application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (key != null) builder.header("Authorization","Bearer " + key);
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }
    public static void main(String[] args) throws Exception {
        new net.logixy.webplay.WebPlayModule().init(null);
        check(pro.gravit.launchserver.auth.core.AuthCoreProvider.providers.getClass("logixy-webplay-mysql")
                == WebPlayMySQL.class);
        // Override only user lookup. The real HTTP handler and real grant store are exercised.
        TestProvider provider = new TestProvider();
        GrantStore store = new GrantStore();
        set(provider, "siteKey", KEY);
        set(provider, "webGrants", store);
        Method handle = WebPlayMySQL.class.getDeclaredMethod("handle", com.sun.net.httpserver.HttpExchange.class);
        handle.setAccessible(true);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/", exchange -> {
            try { handle.invoke(provider,exchange); }
            catch (Exception error) { throw new RuntimeException(error); }
        });
        server.start();
        try {
            HttpClient client = HttpClient.newHttpClient();
            String base = "http://127.0.0.1:" + server.getAddress().getPort();
            String body = "{\"uuid\":\"" + ID + "\",\"name\":\"" + NAME + "\"}";
            check(post(client,base,"/grant",null,body).statusCode() == 403);
            check(post(client,base,"/grant",KEY,"{").statusCode() == 400);
            check(post(client,base,"/grant",KEY,body.replace(NAME,"AnotherPlayer")).statusCode() == 403);
            var response = post(client,base,"/grant",KEY,body);
            check(response.statusCode() == 200);
            JsonObject grant = JsonParser.parseString(response.body()).getAsJsonObject();
            String join = "{\"accessToken\":\"" + grant.get("accessToken").getAsString()
                    + "\",\"selectedProfile\":\"" + ID.toString().replace("-","") + "\",\"serverId\":\"abcd\"}";
            check(post(client,base,"/session/minecraft/join",null,join).statusCode() == 204);
            check(post(client,base,"/session/minecraft/join",null,join).statusCode() == 403);
            Client classic = new Client();
            classic.permissions = new ClientPermissions();
            classic.permissions.addPerm("launchserver.checkserver");
            classic.setProperty("launchserver.serverName",GrantStore.CLASSIC_PROFILE_ID);
            check(provider.checkServer(classic,NAME,"abcd").getUUID().equals(ID));
            check(store.consume(NAME,"abcd",GrantStore.CLASSIC_PROFILE_ID) == null);
            check(post(client,base,"/session/minecraft/join",null,"{}").statusCode() == 400);
            check(post(client,base,"/other",KEY,body).statusCode() == 404);
            System.out.println("WebPlay API: site authorization, profile mapping, join redemption and Classic verification passed");
        } finally { server.stop(0); }
    }
}
