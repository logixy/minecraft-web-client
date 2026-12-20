import net.logixy.webplay.GrantStore;
import java.time.*;
import java.util.UUID;

public class GrantStoreTest {
    static class TestClock extends Clock {
        long now;
        public ZoneId getZone() { return ZoneOffset.UTC; }
        public Clock withZone(ZoneId zone) { return this; }
        public Instant instant() { return Instant.ofEpochMilli(now); }
    }
    static void check(boolean value) { if (!value) throw new AssertionError(); }
    public static void main(String[] args) {
        TestClock clock = new TestClock();
        GrantStore store = new GrantStore(clock);
        UUID uuid = UUID.randomUUID();
        var identity = new GrantStore.Identity(uuid, "WebPlayTest");
        String grant = store.issue(identity);
        check(grant.length() == 64);
        check(!store.join(grant, UUID.randomUUID(), "1234"));
        check(!store.join(grant, uuid, "1234")); // bad redemption also burns the grant
        grant = store.issue(identity);
        check(store.join(grant, uuid, "-1234"));
        check(!store.join(grant, uuid, "-1234"));
        check(store.consume("WebPlayTest", "-1234", "OtherServer") == null);
        check(store.consume("WebPlayTest", "-1234", "Classic") == null);
        check(store.consume("WebPlayTest", "-1234", null) == null);
        check(store.consume("OtherName", "-1234", GrantStore.CLASSIC_PROFILE_ID) == null);
        check(store.consume("WebPlayTest", "other-hash", GrantStore.CLASSIC_PROFILE_ID) == null);
        check(store.consume("WebPlayTest", "-1234", GrantStore.CLASSIC_PROFILE_ID).uuid().equals(uuid));
        check(store.consume("WebPlayTest", "-1234", GrantStore.CLASSIC_PROFILE_ID) == null);
        grant = store.issue(identity);
        clock.now += 30_000;
        check(!store.join(grant, uuid, "abcd"));
        grant = store.issue(identity);
        check(store.join(grant, uuid, "abcd"));
        clock.now += 15_000;
        check(store.consume("WebPlayTest", "abcd", GrantStore.CLASSIC_PROFILE_ID) == null);
        check(!store.join("../../bad", uuid, "abcd"));
        System.out.println("GrantStore: identity, server scope, one-use and expiration checks passed");
    }
}
