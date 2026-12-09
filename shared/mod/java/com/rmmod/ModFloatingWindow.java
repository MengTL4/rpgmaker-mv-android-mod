package com.rmmod;

import android.app.Activity;
import android.content.SharedPreferences;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.FrameLayout;
import android.widget.TextView;

/**
 * 悬浮球入口（原生 Java，混合方案）：拖动在原生层，跟手且不受游戏 WebView 卡顿影响。
 * 点击 -> ModBridge.queue("menu") -> 游戏页 rmmod.js 打开 Vue 面板。
 * 挂在 Activity 的 content 容器（android.R.id.content）上（不用 TYPE_APPLICATION_OVERLAY，
 * 免悬浮窗权限，装完即用）。不挂 DecorView：主题带 FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS，DecorView
 * 铺满整屏、含常驻的导航栏区域，按它的尺寸吸边会让球落到导航栏下面点不到；content 已被系统扣掉导航栏。
 * 面板打开时由 JS 调 ModBridge.setBallVisible(false) 隐藏球，避免压在面板上。
 *
 * 定位：LayoutParams 固定在左上角（无 margin），位置完全由 translationX/Y 表示（= 父容器内绝对坐标）。
 * 松手后吸附到最近的左/右边缘；持久化"贴哪一边 + 纵向坐标"，屏幕尺寸变化（旋转、分屏、
 * 换设备恢复数据）时按新尺寸重新摆放，保证球始终在屏幕内。
 */
public class ModFloatingWindow {
    private static final String PREFS = "rmmod_prefs";
    private static final int SIZE_DP = 46;
    private static final int EDGE_DP = 4;

    /** volatile：setBallVisible 在 JS 桥线程上读取 */
    private static volatile ModFloatingWindow instance;

    private final Activity activity;
    private View ball;
    /** 球实际挂上的父容器；尺寸边界与布局监听都以它为准，destroy 时也从它上面摘监听 */
    private FrameLayout host;
    private View.OnLayoutChangeListener hostListener;
    private float downRawX, downRawY, startTx, startTy;
    private boolean moved;
    /** 0 = 贴左, 1 = 贴右 */
    private int side;
    private int posY;

    private ModFloatingWindow(Activity act) {
        this.activity = act;
    }

    public static void show(Activity act) {
        if (act == null) return;
        // Activity 重建后旧实例持有已销毁的 Activity，球挂在旧窗口上看不见，需换新
        if (instance != null && instance.activity != act) instance.destroy();
        if (instance == null) instance = new ModFloatingWindow(act);
        instance.attach();
    }

    public static void hide() {
        if (instance == null) return;
        // 重建时新 Activity 可能先 show、旧 Activity 后 onDestroy -> hide；
        // 只在当前实例所属 Activity 确实在销毁时才拆球，避免把新球误删
        Activity a = instance.activity;
        boolean dying = a.isFinishing();
        try { dying = dying || a.isDestroyed(); } catch (Throwable ignored) {}
        if (dying) instance.destroy();
    }

    /** 游戏页面板开关时调用（JS 桥转发，非 UI 线程），面板打开时藏球 */
    public static void setBallVisible(final boolean v) {
        final ModFloatingWindow w = instance;
        if (w == null) return;
        w.activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (w != instance || w.ball == null) return;
                w.ball.setVisibility(v ? View.VISIBLE : View.GONE);
                if (v) w.place(false);
            }
        });
    }

    private View buildBall() {
        // 与面板同色系：石墨圆底 + 金色描边 + 金色 MOD 字样（静态，无动画）
        TextView ball = new TextView(activity);
        ball.setText("MOD");
        ball.setTextColor(0xFFFFD27A);
        ball.setTextSize(11);
        ball.setGravity(Gravity.CENTER);
        ball.setLetterSpacing(0.04f);
        GradientDrawable gd = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{0xF2232328, 0xF2131316});
        gd.setShape(GradientDrawable.OVAL);
        gd.setStroke(dp(2), 0xFFF2B33D);
        ball.setBackground(gd);
        ball.setElevation(dp(6)); // 圆形背景自带轮廓阴影
        ball.setTypeface(null, android.graphics.Typeface.BOLD);
        // 无障碍：读屏朗读为按钮，双击走 performClick -> OnClickListener 打开面板
        ball.setContentDescription("MOD 修改器菜单");
        ball.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override
            public void onInitializeAccessibilityNodeInfo(View v, AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(v, info);
                info.setClassName("android.widget.Button");
            }
        });
        ball.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                ModBridge.queue("menu");
            }
        });
        // setOnClickListener 会让球可点击，API 26+ 默认 focusable=auto 随之变成可获焦；
        // 键盘/手柄方向键可能把焦点从游戏 WebView 移到球上，游戏就收不到按键了，所以显式关掉。
        // 读屏的无障碍焦点与输入焦点无关，不受影响
        ball.setFocusable(false);
        updateGestureExclusion(ball);

        final int slop = ViewConfiguration.get(activity).getScaledTouchSlop();
        ball.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        v.animate().cancel();
                        downRawX = e.getRawX();
                        downRawY = e.getRawY();
                        startTx = v.getTranslationX();
                        startTy = v.getTranslationY();
                        moved = false;
                        v.setScaleX(0.9f);
                        v.setScaleY(0.9f);
                        return true;
                    case MotionEvent.ACTION_MOVE: {
                        float dx = e.getRawX() - downRawX, dy = e.getRawY() - downRawY;
                        if (!moved && (Math.abs(dx) > slop || Math.abs(dy) > slop)) moved = true;
                        if (moved) {
                            v.setTranslationX(clamp(startTx + dx, 0, maxX()));
                            v.setTranslationY(clamp(startTy + dy, 0, maxY()));
                        }
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                        v.setScaleX(1f);
                        v.setScaleY(1f);
                        if (moved) snapToEdge(v);
                        else v.performClick(); // 触摸已被本监听消费，onTouchEvent 不会再触发一次点击
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        // 系统取消（来电、手势被拦截等）不是点击，不能开面板
                        v.setScaleX(1f);
                        v.setScaleY(1f);
                        if (moved) snapToEdge(v);
                        return true;
                }
                return false;
            }
        });
        return ball;
    }

    private void attach() {
        if (ball != null && ball.getParent() != null) {
            ball.setVisibility(View.VISIBLE);
            place(false);
            return;
        }
        // 旧球已被移出视图树（如容器被替换）时重建；先摘掉挂在旧容器上的监听，免得重复回调
        if (host != null && hostListener != null) host.removeOnLayoutChangeListener(hostListener);
        hostListener = null;
        host = null;
        loadPos();
        ball = buildBall();
        // 用绝对的 LEFT 而非 START：应用声明了 supportsRtl，RTL 语言下 START 在右边，
        // 而 translationX 始终从左往右算，球会被推出屏幕
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(dp(SIZE_DP), dp(SIZE_DP), Gravity.TOP | Gravity.LEFT);
        final FrameLayout parent = findHost();
        try {
            parent.addView(ball, lp);
        } catch (Exception ignored) {
            ball = null;
            return;
        }
        host = parent;
        // 尺寸未知前先按保存值放（左侧/纵向），布局完成后按真实尺寸校正
        ball.setTranslationX(dp(EDGE_DP));
        ball.setTranslationY(posY);
        hostListener = new View.OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(View v, int l, int t, int r, int b, int ol, int ot, int or, int ob) {
                if ((r - l) != (or - ol) || (b - t) != (ob - ot)) place(false);
            }
        };
        parent.addOnLayoutChangeListener(hostListener);
        parent.post(new Runnable() {
            @Override
            public void run() { place(false); }
        });
    }

    /**
     * 球的父容器：content 区域在非 edge-to-edge 下已被 DecorView 用 margin 让开导航栏。
     * 必须在 setContentView 之后调用（两款游戏的 show 都在其后），否则 content 下的子 View
     * 会被 setContentView 的 removeAllViews 清掉。找不到时退回 DecorView，至少球还能显示
     */
    private FrameLayout findHost() {
        View c = activity.findViewById(android.R.id.content);
        if (c instanceof FrameLayout) return (FrameLayout) c;
        return (FrameLayout) activity.getWindow().getDecorView();
    }

    /** 按 side/posY 摆放到当前父容器尺寸内 */
    private void place(boolean animate) {
        if (ball == null || host == null) return;
        if (host.getWidth() <= 0 || host.getHeight() <= 0) return;
        float x = side == 1 ? maxX() - dp(EDGE_DP) : dp(EDGE_DP);
        float y = clamp(posY, 0, maxY());
        x = clamp(x, 0, maxX());
        if (animate) {
            final View b = ball;
            ball.animate().translationX(x).translationY(y).setDuration(180).withEndAction(new Runnable() {
                @Override
                public void run() { updateGestureExclusion(b); }
            }).start();
        } else {
            ball.animate().cancel();
            ball.setTranslationX(x);
            ball.setTranslationY(y);
            updateGestureExclusion(ball);
        }
    }

    /**
     * 球贴边时有一大半落在手势导航的左右返回区（约 24-32dp）里，从球上横向拖动会被系统判成
     * 返回手势：球收到 CANCEL，Activity 收到 BACK，两款游戏都会弹"确认退出"。把球自身区域
     * 排除出系统手势（46dp 在每边 200dp 的限额内）。
     * 矩形是 View 局部坐标；球只靠 translation 移动、不触发 layout，部分系统版本不会据此重算
     * 屏幕位置，所以每次摆放完都重设一次，让 ViewRootImpl 按当前 translation 重新映射。
     * 拖动过程中不用更新：系统只在按下那一刻判断是否落在排除区内
     */
    private void updateGestureExclusion(View b) {
        if (b == null || android.os.Build.VERSION.SDK_INT < 29) return;
        int w = b.getWidth() > 0 ? b.getWidth() : dp(SIZE_DP);
        int h = b.getHeight() > 0 ? b.getHeight() : dp(SIZE_DP);
        b.setSystemGestureExclusionRects(
                java.util.Collections.singletonList(new android.graphics.Rect(0, 0, w, h)));
    }

    private void snapToEdge(View v) {
        float centerX = v.getTranslationX() + dp(SIZE_DP) / 2f;
        side = centerX > (maxX() + dp(SIZE_DP)) / 2f ? 1 : 0;
        posY = Math.round(clamp(v.getTranslationY(), 0, maxY()));
        savePos();
        place(true);
    }

    private void destroy() {
        try {
            if (host != null && hostListener != null) host.removeOnLayoutChangeListener(hostListener);
        } catch (Exception ignored) {}
        hostListener = null;
        host = null;
        try {
            if (ball != null) ball.animate().cancel();
        } catch (Exception ignored) {}
        try {
            if (ball != null && ball.getParent() != null) {
                ((FrameLayout) ball.getParent()).removeView(ball);
            }
        } catch (Exception ignored) {}
        ball = null;
        if (instance == this) instance = null;
    }

    private void loadPos() {
        try {
            SharedPreferences sp = activity.getSharedPreferences(PREFS, 0);
            side = sp.getInt("ball_side", 0) == 1 ? 1 : 0;
            posY = Math.max(0, sp.getInt("ball_y", dp(200)));
        } catch (Exception e) {
            side = 0;
            posY = dp(200);
        }
    }

    private void savePos() {
        try {
            activity.getSharedPreferences(PREFS, 0).edit()
                    .putInt("ball_side", side).putInt("ball_y", posY).apply();
        } catch (Exception ignored) {}
    }

    /** translation 是相对父容器内边距起点的，可用宽高要扣掉 padding */
    private float maxX() {
        if (host == null) return 0;
        return Math.max(0, host.getWidth() - host.getPaddingLeft() - host.getPaddingRight() - dp(SIZE_DP));
    }

    private float maxY() {
        if (host == null) return 0;
        return Math.max(0, host.getHeight() - host.getPaddingTop() - host.getPaddingBottom() - dp(SIZE_DP));
    }

    private static float clamp(float v, float min, float max) {
        return v < min ? min : (v > max ? max : v);
    }

    private int dp(int v) {
        return Math.round(v * activity.getResources().getDisplayMetrics().density);
    }
}
