package com.rmmod;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ValueCallback;
import android.webkit.WebView;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * Injects the shared MOD core (rmmod.js) into the game WebView at runtime and drives the
 * native floating ball. The WebView in 5.6.2 is created by the shell after our code runs and
 * its page is loaded before we can touch it, so addJavascriptInterface is unreliable for the
 * current page: instead the core gets a tiny JS shim for window.MOD and commands/ball state
 * are exchanged through evaluateJavascript polling.
 */
public final class RmMod {
    private static final String TAG = "RMMOD";
    private static final String PROBE_JS =
            "(function(){try{"
                    + "if(document.readyState!=='complete'||!window.Game_Battler||!window.Game_Party||!window.Game_Actor||!window.Game_Enemy)return 'w';"
                    + "if(!window.__RMMOD_LOADED)return 'i';"
                    + "return (window.__rmBallVisible===false)?'h':'s';"
                    + "}catch(e){return 'e'}})()";
    private static final String SHIM_JS =
            "(function(){try{if(!window.MOD){var q=[];"
                    + "window.__rmPushCmd=function(c){if(c)q.push(String(c));};"
                    + "window.MOD={takeCommand:function(){return q.length?q.shift():null;},"
                    + "log:function(m){try{console.log('[RMMOD] '+m);}catch(e){}},"
                    + "setBallVisible:function(v){window.__rmBallVisible=!!v;}};}"
                    + "}catch(e){}})();";

    private static final ModBridge BRIDGE = new ModBridge();
    private static String sCoreJs;
    private static Activity sActivity;
    private static WebView sWebView;
    private static boolean sBallShown;
    private static Boolean sBallVisible;
    private static boolean sPolling;

    private static final Handler HANDLER = new Handler(Looper.getMainLooper());
    private static final Runnable POLL = new Runnable() {
        @Override
        public void run() {
            try {
                tick();
            } catch (Throwable t) {
                Log.w(TAG, "tick: " + t);
            }
            if (sActivity != null) {
                HANDLER.postDelayed(this, 250);
            } else {
                sPolling = false;
            }
        }
    };

    private RmMod() {
    }

    public static void onMainActivity(Activity act) {
        if (act == null) return;
        if (debugCdp(act)) {
            try { WebView.setWebContentsDebuggingEnabled(true); } catch (Throwable ignore) {}
        }
        if (sActivity != act) {
            sActivity = act;
            sWebView = null;
            sBallShown = false;
            sBallVisible = null;
        }
        if (!sPolling) {
            sPolling = true;
            Log.i(TAG, "RmMod: polling started");
            HANDLER.postDelayed(POLL, 150);
        }
    }

    private static void tick() {
        Activity act = sActivity;
        if (act == null) return;
        if (act.isFinishing() || isDestroyed(act)) {
            sActivity = null;
            sWebView = null;
            return;
        }
        if (!sBallShown) {
            View content = act.findViewById(android.R.id.content);
            if (content instanceof ViewGroup && ((ViewGroup) content).getChildCount() > 0) {
                sBallShown = true;
                ModFloatingWindow.show(act);
                Log.i(TAG, "RmMod: ball shown");
            }
        }
        WebView wv = sWebView;
        if (wv == null) {
            View root = act.getWindow().getDecorView();
            wv = findWebView(root);
            if (wv != null) {
                sWebView = wv;
                if (debugCdp(act)) {
                    try { WebView.setWebContentsDebuggingEnabled(true); } catch (Throwable ignore) {}
                }
                Log.i(TAG, "RmMod: webview " + wv.getClass().getName());
            }
        }
        if (wv == null) return;
        // Push queued native commands (floating ball click -> "menu") into the page.
        try {
            final String cmd = BRIDGE.takeCommand();
            if (cmd != null) {
                wv.evaluateJavascript("window.__rmPushCmd&&window.__rmPushCmd(" + jsStr(cmd) + ")", null);
            }
        } catch (Throwable t) {
            Log.w(TAG, "push cmd: " + t);
        }
        try {
            wv.evaluateJavascript(PROBE_JS, new ValueCallback<String>() {
                @Override
                public void onReceiveValue(String value) {
                    handleProbe(value);
                }
            });
        } catch (Throwable t) {
            Log.w(TAG, "evaluate probe: " + t);
        }
    }

    private static void handleProbe(String raw) {
        if (raw == null) return;
        String v = raw;
        if (v.length() >= 2 && v.startsWith("\"") && v.endsWith("\"")) {
            v = v.substring(1, v.length() - 1);
        }
        if ("i".equals(v)) {
            injectCore();
        } else if ("h".equals(v)) {
            if (!Boolean.FALSE.equals(sBallVisible)) {
                sBallVisible = Boolean.FALSE;
                ModFloatingWindow.setBallVisible(false);
            }
        } else if ("s".equals(v)) {
            if (!Boolean.TRUE.equals(sBallVisible)) {
                sBallVisible = Boolean.TRUE;
                ModFloatingWindow.setBallVisible(true);
            }
        }
    }

    private static void injectCore() {
        try {
            final Activity act = sActivity;
            final WebView wv = sWebView;
            if (act == null || wv == null) return;
            if (sCoreJs == null) {
                InputStream in = act.getAssets().open("mod/rmmod.js");
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                in.close();
                sCoreJs = out.toString("UTF-8");
            }
            Log.i(TAG, "RmMod: injecting core (" + sCoreJs.length() + " chars)");
            String js = SHIM_JS + "\n" + "(function(){try{\n" + sCoreJs
                    + "\n}catch(e){try{console.log('[RMMOD] CORE_ERR '+(e&&e.stack||e));}catch(_){}}})();";
            wv.evaluateJavascript(js, null);
        } catch (Throwable t) {
            Log.w(TAG, "injectCore: " + t);
        }
    }

    private static String jsStr(String s) {
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') sb.append('\\').append(c);
            else if (c == '\n') sb.append("\\n");
            else if (c < 32 || c > 126) sb.append(String.format("\\u%04x", (int) c));
            else sb.append(c);
        }
        return sb.append('"').toString();
    }

    /** WebView CDP debugging stays off unless the marker file exists (files/rm_debug_cdp). */
    private static boolean debugCdp(Activity act) {
        try {
            return new java.io.File(act.getFilesDir(), "rm_debug_cdp").exists();
        } catch (Throwable t) {
            return false;
        }
    }

    private static boolean isDestroyed(Activity act) {
        try {
            return act.isDestroyed();
        } catch (Throwable t) {
            return false;
        }
    }

    private static WebView findWebView(View v) {
        if (v == null) return null;
        if (v instanceof WebView) return (WebView) v;
        if (v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            for (int i = g.getChildCount() - 1; i >= 0; i--) {
                WebView w = findWebView(g.getChildAt(i));
                if (w != null) return w;
            }
        }
        return null;
    }
}
