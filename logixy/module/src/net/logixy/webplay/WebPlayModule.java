package net.logixy.webplay;

import pro.gravit.launcher.modules.LauncherInitContext;
import pro.gravit.launcher.modules.LauncherModule;
import pro.gravit.launcher.modules.LauncherModuleInfo;
import pro.gravit.launchserver.auth.core.AuthCoreProvider;

public final class WebPlayModule extends LauncherModule {
    public WebPlayModule() { super(new LauncherModuleInfo("LogixyWebPlay")); }
    @Override public void init(LauncherInitContext context) {
        AuthCoreProvider.providers.register("logixy-webplay-mysql", WebPlayMySQL.class);
    }
}
