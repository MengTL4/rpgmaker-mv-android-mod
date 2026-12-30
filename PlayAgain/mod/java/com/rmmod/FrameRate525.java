package com.rmmod;

import android.app.Activity;
import android.os.Build;
import android.util.Log;
import android.view.Display;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.lang.ref.WeakReference;

/** Game window only. Do not change the tablet's global refresh or power preferences. */
public final class FrameRate525 {
    private static final String TAG = "FrameRate525";
    private final WeakReference<Activity> host;
    private final int originalMode;
    private final float originalRate;
    private volatile int requested;

    private FrameRate525(Activity activity) {
        host = new WeakReference<>(activity);
        WindowManager.LayoutParams attrs = activity.getWindow().getAttributes();
        originalMode = attrs.preferredDisplayModeId;
        originalRate = attrs.preferredRefreshRate;
    }

    private static WebView findWebView(View view) {
        if (view instanceof WebView) return (WebView) view;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                WebView w = findWebView(group.getChildAt(i));
                if (w != null) return w;
            }
        }
        return null;
    }

    public static void attach(Activity activity) {
        if (Build.VERSION.SDK_INT < 23 || activity == null) return;
        try {
            FrameRate525 control = new FrameRate525(activity);
            WebView web = findWebView(activity.getWindow().getDecorView());
            if (web != null) web.addJavascriptInterface(control, "PA525Display");
            control.apply(activity, 120);
        } catch (RuntimeException e) {
            Log.w(TAG, "Window preference unavailable", e);
        }
    }

    @JavascriptInterface public int requestedHz() { return requested; }

    // Report real scene transitions to Android's game service. The app does
    // not need permission to modify any global or per-user system setting.
    @JavascriptInterface public void playing(boolean active) {
        Activity activity = host.get();
        if (activity == null || Build.VERSION.SDK_INT < 33) return;
        try {
            Class<?> manager = Class.forName("android.app.GameManager");
            Class<?> state = Class.forName("android.app.GameState");
            Object service = activity.getSystemService(manager);
            if (service == null) return;
            int mode = state.getField(active ? "MODE_GAMEPLAY_INTERRUPTIBLE" : "MODE_CONTENT").getInt(null);
            Object value = state.getConstructor(boolean.class, int.class).newInstance(false, mode);
            manager.getMethod("setGameState", state).invoke(service, value);
            Log.i(TAG, "gameplay=" + active);
        } catch (ReflectiveOperationException | RuntimeException e) {
            Log.w(TAG, "Game state hint unavailable", e);
        }
    }

    @JavascriptInterface public void requestHz(final int hz) {
        if (hz != 0 && hz != 60 && hz != 120) return;
        final Activity activity = host.get();
        if (activity == null) return;
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                try {
                    apply(activity, hz);
                } catch (RuntimeException e) {
                    Log.w(TAG, "Cannot apply request", e);
                }
            }
        });
    }

    private void apply(Activity activity, int hz) {
        Window window = activity.getWindow();
        View root = window.getDecorView();
        Display display = activity.getWindowManager().getDefaultDisplay();
        Display.Mode current = display.getMode();
        int modeId = originalMode;
        float rate = originalRate;
        for (Display.Mode mode : display.getSupportedModes()) {
            if (mode.getPhysicalWidth() != current.getPhysicalWidth() ||
                mode.getPhysicalHeight() != current.getPhysicalHeight()) continue;
            if (hz == 120 && Math.abs(mode.getRefreshRate() - 60) < 0.5f) {
                modeId = mode.getModeId();
                rate = mode.getRefreshRate();
            }
            if (Math.abs(mode.getRefreshRate() - hz) < 0.5f) {
                modeId = mode.getModeId();
                rate = mode.getRefreshRate();
                break;
            }
        }
        requested = hz == 0 ? 0 : Math.round(rate);
        WindowManager.LayoutParams attrs = window.getAttributes();
        attrs.preferredDisplayModeId = modeId;
        attrs.preferredRefreshRate = rate;
        if (Build.VERSION.SDK_INT >= 35) {
            try {
                WindowManager.LayoutParams.class.getMethod("setFrameRatePowerSavingsBalanced", boolean.class)
                    .invoke(attrs, requested <= 60);
                Log.i(TAG, "window power balance=" + WindowManager.LayoutParams.class
                    .getMethod("isFrameRatePowerSavingsBalanced").invoke(attrs));
            } catch (ReflectiveOperationException ignored) {}
        }
        window.setAttributes(attrs);
        WebView web = findWebView(root);
        // Public View API on recent Android. The project also builds with the API 31 SDK.
        if (Build.VERSION.SDK_INT >= 35) {
            try {
                java.lang.reflect.Method setRate = View.class.getMethod("setRequestedFrameRate", float.class);
                View currentView = web != null ? web : root;
                while (currentView != null) {
                    setRate.invoke(currentView, (float) requested);
                    if (currentView == root) break;
                    currentView = currentView.getParent() instanceof View ? (View) currentView.getParent() : null;
                }
                if (currentView != root) setRate.invoke(root, (float) requested);
            } catch (ReflectiveOperationException ignored) {}
        }
        Log.i(TAG, "request=" + requested + " mode=" + modeId + " web=" + (web != null));
    }
}
