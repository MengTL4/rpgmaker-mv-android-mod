package com.rmmod;

import android.webkit.JavascriptInterface;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * 原生悬浮球 <-> 游戏页面(rmmod.js) 的桥，注册成 window.MOD
 * （smali 补丁里 addJavascriptInterface，gen1 在 createWebsite、gen2 在 ad()）。
 * 实际协议只有三条：
 * - takeCommand()：球被点击时 Java 侧 ModBridge.queue("menu") 入队；rmmod.js 每 150ms
 *   拉取一次（面板打开或页面不可见时降到 600ms），拿到后执行。用拉取而非 Java 主动推送，
 *   是为了 rmmod.js 尚未加载时的点击也不会丢。
 * - setBallVisible(bool)：面板开关时隐藏/显示原生球，避免球压在面板上。
 * - log(msg)：写 logcat（tag RMMOD），gen2 的 hook.js 也用它。
 *
 * 只暴露上述接口：gen2 在 X5 内核缺失时会让同一个 WebView 加载明文 http 远程页，
 * 那个页面同样能拿到 window.MOD，所以不留写文件之类的调试接口。
 */
public class ModBridge {
    private static final Queue<String> commands = new ConcurrentLinkedQueue<>();

    /** Java 侧入队一条命令（线程安全，悬浮球点击时调用） */
    public static void queue(String cmd) {
        if (cmd != null) commands.add(cmd);
    }

    // ---- 以下为 @JavascriptInterface，在 WebView 的 JS 桥线程上调用 ----

    @JavascriptInterface
    public String takeCommand() {
        return commands.poll();
    }

    @JavascriptInterface
    public void log(String msg) {
        if (msg != null) android.util.Log.i("RMMOD", msg);
    }

    /** 游戏页面板开关时隐藏/显示原生悬浮球（避免球压在面板上） */
    @JavascriptInterface
    public void setBallVisible(boolean v) {
        try {
            ModFloatingWindow.setBallVisible(v);
        } catch (Throwable ignored) {}
    }
}
