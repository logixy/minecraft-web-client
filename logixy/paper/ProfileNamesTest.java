import net.minecraft.util.StringUtil;

/** Exercise the real Paper predicates in a fresh JVM with the agent installed. */
public class ProfileNamesTest {
    public static void main(String[] args) {
        for (String valid : new String[]{"Classic_123", "Ярик", "Ярик_Ёж", "я".repeat(16)}) {
            if (!StringUtil.isValidPlayerName(valid)) throw new AssertionError(valid);
        }
        for (String invalid : new String[]{"я".repeat(17), "Я рик", "Ярик\n", "Ярик\u200b", "§cЯрик", "Ярик/"}) {
            if (StringUtil.isValidPlayerName(invalid)) throw new AssertionError(invalid);
        }
        if (StringUtil.isReasonablePlayerName("Ярик")) {
            throw new AssertionError("The default network login predicate must stay unchanged");
        }
    }
}
