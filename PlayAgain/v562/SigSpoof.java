package com.rmmod;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.Signature;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;

/**
 * Java-level signature spoof: wraps ActivityThread.sPackageManager (IPackageManager) with a dynamic
 * proxy so PackageManager reports the ORIGINAL game certificate for our own package.
 * Must be installed at the very start of Application.attachBaseContext (before the packer runs).
 */
public final class SigSpoof {
    private static final String TAG = "RMSPOOF";
    private static final String CERT_HEX = "30820306308201ee020101300d06092a864886f70d01010b05003048310a300806035504030c0161310a3008060355040b0c0161310a3008060355040a0c0161310a300806035504070c0161310a300806035504080c0161310a300806035504061301613020170d3236313030373038353231305a180f32303636303932373038353231305a3048310a300806035504030c0161310a3008060355040b0c0161310a3008060355040a0c0161310a300806035504070c0161310a300806035504080c0161310a3008060355040613016130820122300d06092a864886f70d01010105000382010f003082010a0282010100de19d48794dd5cc887722959fbd43ee4cde29fb016d45e5363a00848c5d281205b92526cf12fa7ab80ddd046b43cd2d7a35b4ac1945f6aab9dc477f70d1ce2b32a51d0f15687692f11ccfa97d3e06aa44706f3b13912b606661a316a123c2f51f337e90bf5708ee622176f017e7816224585d22177a171a7a0d5b60f40a2600b22e5e7e5bab6e98850068dc98a54773dc0618f7f6a58c322912bde4eef6d5bc18ac7dac23a0f8e223e23c235e5519b0e3259b0e15a06d3be10549be063590f29fbd3cbd03d10aef95b0481eef8fe3aa70cea7114ba1296f3a64475335aa25e4a7172cdfa455a8bde076cdcdb6d7e8f912bcde0e6e88db5aaf6c29fe7b5a5d4fd0203010001300d06092a864886f70d01010b05000382010100a0a35b909395dfe85ddbd954e33134d65dbcf00253d22bd41f36ed4d4e7a782be6a2de0de81fc258da0e38cd13f83cef94acb6b24ac8836012f95236bcd127864ecebb15650a8421ab114969ed707a958ad11c06259664d69c8c52c0d2c1317b1aa92cee27ed004e24eb48ba6d4104e25a54c3c2cc12d6fafd725e788680238b50a9ee2f8dfce85f9e4b21d139e5d624a3183cba8e2aa7cc59c651fcce288b475e0547e5a5d9b43f8e9ee93684acd0073ccb5032afbc9f0933bdf23bd014a59d2893730a651895a43c67540253b02915d19e0ddcc10a59d162eb08a646ba2b4a4375e23e80a53dacdb9327c6f41b3148b707f9567fdfe9966a34979cd61bd607";
    private static volatile Signature sOrig;
    private static volatile boolean sInstalled;
    private static volatile String sFake;

    public static void install(Context context) {
        if (sInstalled) return;
        String fake = null;
        try {
            File f = new File(context.getFilesDir(), "orig.apk");
            if (f.exists() && f.length() > 1000) fake = f.getAbsolutePath();
        } catch (Throwable ignore) {
        }
        if (fake == null) {
            try { installFakeApk(context); fake = sFake; } catch (Throwable ignore) {}
        }
        install(context.getPackageName(), fake);
    }

    public static void install(String own, String fakePath) {
        if (sInstalled) return;
        try {
            sFake = fakePath;
            sOrig = new Signature(hex(CERT_HEX));
            Class<?> at = Class.forName("android.app.ActivityThread");
            Object thread = null;
            try {
                Method cur = at.getDeclaredMethod("currentActivityThread");
                cur.setAccessible(true);
                thread = cur.invoke(null);
            } catch (Throwable t) {
                Log.w(TAG, "currentActivityThread: " + t);
            }
            if (thread == null) {
                try {
                    Field f = at.getDeclaredField("sCurrentActivityThread");
                    f.setAccessible(true);
                    thread = f.get(null);
                } catch (Throwable t) {
                    Log.w(TAG, "sCurrentActivityThread: " + t);
                }
            }
            if (thread == null) {
                Log.e(TAG, "no ActivityThread instance");
                return;
            }
            Class<?> ipmCls = Class.forName("android.content.pm.IPackageManager");
            Field target = null;
            for (Field f : at.getDeclaredFields()) {
                if (Modifier.isStatic(f.getModifiers()) && f.getType() == ipmCls) {
                    target = f;
                    break;
                }
            }
            if (target == null) {
                Log.e(TAG, "no static IPackageManager field");
                return;
            }
            target.setAccessible(true);
            Object real = target.get(null);
            if (real == null) {
                Log.e(TAG, "sPackageManager is null");
                return;
            }
            if (Proxy.isProxyClass(real.getClass())) {
                sInstalled = true;
                Log.i(TAG, "already proxied");
                return;
            }
            Object proxy = Proxy.newProxyInstance(ipmCls.getClassLoader(), new Class<?>[]{ipmCls},
                    new Handler(real, own));
            target.set(null, proxy);
            sInstalled = true;
            Log.i(TAG, "installed over " + real.getClass().getName() + " pkg=" + own + " fake=" + sFake);
        } catch (Throwable t) {
            Log.e(TAG, "install failed", t);
        }
    }

    private static final class Handler implements InvocationHandler {
        private final Object real;
        private final String own;

        Handler(Object real, String own) {
            this.real = real;
            this.own = own;
        }

        private int calls;

        private static String argStr(Object[] args) {
            if (args == null) return "()";
            StringBuilder sb = new StringBuilder("(");
            for (int i = 0; i < args.length; i++) {
                if (i > 0) sb.append(", ");
                Object a = args[i];
                if (a == null) sb.append("null");
                else if (a instanceof String) sb.append('"').append(a).append('"');
                else sb.append(a.getClass().getSimpleName()).append(':').append(a);
            }
            return sb.append(')').toString();
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            Object r;
            try {
                r = method.invoke(real, args);
            } catch (InvocationTargetException e) {
                throw e.getCause();
            }
            if (calls < 150) {
                calls++;
                Log.i(TAG, "call " + method.getName() + argStr(args) + " -> " + (r == null ? "null" : r.getClass().getSimpleName()));
            }
            if (r instanceof PackageInfo) {
                patch((PackageInfo) r, own);
            } else if (r instanceof PackageInfo[]) {
                for (PackageInfo p : (PackageInfo[]) r) patch(p, own);
            } else if (r instanceof ApplicationInfo) {
                patchAi((ApplicationInfo) r, own);
            } else if (r instanceof ApplicationInfo[]) {
                for (ApplicationInfo a : (ApplicationInfo[]) r) patchAi(a, own);
            }
            return r;
        }
    }

    private static void installFakeApk(Context ctx) {
        try {
            File f = new File(ctx.getFilesDir(), "orig.apk");
            if (!f.exists() || f.length() < 100) {
                f = new File(ctx.getFilesDir(), "rm_orig.apk");
            }
            if (!f.exists() || f.length() < 100) {
                InputStream in = ctx.getAssets().open("rm_orig.apk");
                FileOutputStream out = new FileOutputStream(f);
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                in.close();
                out.close();
            }
            sFake = f.getAbsolutePath();
            ApplicationInfo ai = ctx.getApplicationInfo();
            ai.sourceDir = sFake;
            ai.publicSourceDir = sFake;
            try {
                Context impl = ctx;
                for (int i = 0; i < 6 && impl instanceof ContextWrapper; i++) {
                    Context b = ((ContextWrapper) impl).getBaseContext();
                    if (b == null) break;
                    impl = b;
                }
                Field pmf = impl.getClass().getDeclaredField("mPackageInfo");
                pmf.setAccessible(true);
                Object lp = pmf.get(impl);
                if (lp != null) {
                    Field ad = lp.getClass().getDeclaredField("mAppDir");
                    ad.setAccessible(true);
                    ad.set(lp, sFake);
                }
            } catch (Throwable t) {
                Log.w(TAG, "loadedapk patch: " + t);
            }
            Log.i(TAG, "fake apk at " + sFake + " len=" + f.length());
            try { if (new File(ctx.getFilesDir(), "debug_sleep").exists()) { Log.i(TAG, "debug sleep"); Thread.sleep(5000); } } catch (Throwable ignore) {}
        } catch (Throwable t) {
            Log.e(TAG, "fake apk failed", t);
        }
    }

    private static void patchAi(ApplicationInfo ai, String own) {
        try {
            if (ai == null || ai.packageName == null || sFake == null) return;
            if (!ai.packageName.equals(own) && !ai.packageName.equals("com.hjgzs.zsyb")) return;
            ai.sourceDir = sFake;
            ai.publicSourceDir = sFake;
            Log.i(TAG, "patched ApplicationInfo " + ai.packageName);
        } catch (Throwable t) {
            Log.e(TAG, "patchAi failed", t);
        }
    }

    private static void patch(PackageInfo pi, String own) {
        if (pi == null || pi.packageName == null) return;
        if (!pi.packageName.equals(own) && !pi.packageName.equals("com.hjgzs.zsyb")) return;
        try {
            Signature orig = sOrig;
            if (orig == null) return;
            pi.signatures = new Signature[]{orig};
            patchSigningInfo(pi, orig);
            try { if (pi.applicationInfo != null && sFake != null) { pi.applicationInfo.sourceDir = sFake; pi.applicationInfo.publicSourceDir = sFake; } } catch (Throwable ignore) {}
            Log.i(TAG, "patched PackageInfo " + pi.packageName + " flags=" + pi.packageName);
        } catch (Throwable t) {
            Log.e(TAG, "patch failed", t);
        }
    }

    private static void patchSigningInfo(PackageInfo pi, Signature orig) {
        try {
            Field siField;
            try {
                siField = PackageInfo.class.getField("signingInfo");
            } catch (NoSuchFieldException e) {
                return;
            }
            // Build a SigningInfo via its public Parcelable CREATOR (no hidden API).
            android.os.Parcel p = android.os.Parcel.obtain();
            try {
                p.writeInt(0);                       // isUnknown = false (writeBoolean)
                p.writeInt(1);                       // signatures: array size 1
                p.writeInt(1);                       // element present
                p.writeByteArray(orig.toByteArray()); // Signature.writeToParcel
                p.writeInt(2);                       // signatureSchemeVersion
                p.writeInt(-1);                      // publicKeys ArraySet = null
                p.writeInt(-1);                      // pastSigningCertificates = null
                p.setDataPosition(0);
                android.content.pm.SigningInfo si =
                        android.content.pm.SigningInfo.CREATOR.createFromParcel(p);
                siField.set(pi, si);
            } finally {
                p.recycle();
            }
        } catch (Throwable t) {
            Log.e(TAG, "signingInfo patch failed: " + t);
        }
    }

    private static boolean patchSigningDetails(Object si, Signature orig) {
        try {
            Field sdf = si.getClass().getDeclaredField("mSigningDetails");
            sdf.setAccessible(true);
            Object sd = sdf.get(si);
            if (sd == null) return false;
            Class<?> c = sd.getClass();
            Field fSig = c.getDeclaredField("mSignatures");
            fSig.setAccessible(true);
            fSig.set(sd, new Signature[]{orig});
            try {
                Field fPast = c.getDeclaredField("mPastSigningCertificates");
                fPast.setAccessible(true);
                fPast.set(sd, null);
            } catch (Throwable ignore) {
            }
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "in-place signingDetails patch failed: " + t);
            return false;
        }
    }

    private static byte[] hex(String s) {
        int n = s.length() / 2;
        byte[] out = new byte[n];
        for (int i = 0; i < n; i++) {
            out[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }
}
