package net.logixy.webplay;

import java.security.SecureRandom;
import java.time.Clock;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;

/** Separate, ephemeral website grants. Never changes launcher access tokens or SQL server IDs. */
public final class GrantStore {
    // Gravit's signed checkServer token uses the profile UUID, not ServerWrapper's display name.
    public static final String CLASSIC_PROFILE_ID = "f6ce8843-a2ae-4b31-b3fe-25a58d2f365d";
    public record Identity(UUID uuid, String name) {}
    private record Grant(Identity identity, long expires) {}
    private final Map<String, Grant> grants = new HashMap<>();
    private final Map<String, Grant> joins = new HashMap<>();
    private final SecureRandom random = new SecureRandom();
    private final Clock clock;

    public GrantStore() { this(Clock.systemUTC()); }
    public GrantStore(Clock clock) { this.clock = clock; }

    private void prune() {
        long now = clock.millis();
        grants.values().removeIf(g -> g.expires <= now);
        joins.values().removeIf(g -> g.expires <= now);
    }

    public synchronized String issue(Identity identity) {
        prune();
        if (grants.size() >= 500 || joins.size() >= 500) throw new IllegalStateException("Capacity");
        long count = grants.values().stream().filter(g -> g.identity.uuid.equals(identity.uuid)).count();
        if (count >= 6) throw new IllegalStateException("Too many pending grants");
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = HexFormat.of().formatHex(bytes);
        grants.put(token, new Grant(identity, clock.millis() + 30_000));
        return token;
    }

    public synchronized boolean join(String token, UUID uuid, String serverId) {
        prune();
        if (token == null || !token.matches("[0-9a-f]{64}") || serverId == null
                || !serverId.matches("-?[0-9a-f]{1,40}")) return false;
        Grant grant = grants.remove(token);
        if (grant == null || !grant.identity.uuid.equals(uuid) || joins.size() >= 500) return false;
        joins.put(grant.identity.name + ":" + serverId, new Grant(grant.identity, clock.millis() + 15_000));
        return true;
    }

    public synchronized Identity consume(String name, String serverId, String serverName) {
        prune();
        if (!CLASSIC_PROFILE_ID.equals(serverName)) return null;
        Grant grant = joins.remove(name + ":" + serverId);
        return grant == null ? null : grant.identity;
    }
}
