package net.logixy.webplay;

import java.lang.classfile.*;
import java.lang.constant.MethodTypeDesc;
import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.security.MessageDigest;
import java.security.ProtectionDomain;
import java.util.HexFormat;
import static java.lang.constant.ConstantDescs.*;

/** Extend the profile character check, not the login or whitelist decision. */
public final class ProfileNames implements ClassFileTransformer {
    private static final String HASH = "26bfb158b24d681fe07ce55c18e131e4398e32d05303a6e955a89abcd8ba0e31";

    public static void premain(String args, Instrumentation instrumentation) {
        instrumentation.addTransformer(new ProfileNames());
    }

    @Override public byte[] transform(ClassLoader loader, String name, Class<?> type,
                                      ProtectionDomain domain, byte[] bytes) {
        if (!"net/minecraft/util/StringUtil".equals(name)) return null;
        try {
            String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
            if (!HASH.equals(hash)) throw new IllegalStateException("Unsupported StringUtil " + hash);
            ClassFile cf = ClassFile.of();
            int[] changes = {0};
            byte[] updated = cf.transformClass(cf.parse(bytes), ClassTransform.transformingMethodBodies(
                    m -> m.methodName().equalsString("isValidPlayerName")
                            && m.methodType().equalsString("(Ljava/lang/String;)Z"),
                    (code, element) -> {
                        if (element instanceof Instruction i && i.opcode() == Opcode.IRETURN) {
                            // Keep successful vanilla checks. Only retry failures with our allowlist.
                            Label done = code.newLabel();
                            code.dup().ifne(done).pop().aload(0).ldc("[A-Za-z0-9_А-Яа-яЁё]{1,16}")
                                    .invokevirtual(CD_String, "matches", MethodTypeDesc.of(CD_boolean, CD_String))
                                    .labelBinding(done);
                            changes[0]++;
                        }
                        code.with(element);
                    }));
            if (changes[0] != 1) throw new IllegalStateException("Unexpected profile check");
            System.out.println("[LogixyProfiles] Paper 26.3 profile names enabled");
            return updated;
        } catch (Exception error) {
            System.err.println("[LogixyProfiles] Keeping vanilla validation: " + error);
            return null;
        }
    }
}
