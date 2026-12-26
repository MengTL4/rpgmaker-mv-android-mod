package com.rmmod;

import android.app.AppComponentFactory;
import android.content.pm.ApplicationInfo;
import android.util.Log;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Enumeration;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

/**
 * Custom AppComponentFactory (manifest android:appComponentFactory). Runs before the
 * stub Application is created, i.e. before the packer's attachBaseContext natives.
 *
 * Builds a "source APK" copy in files/orig.apk that contains the original payload entries
 * (r/**) plus the original APK signing block (assets/rm_sigblock.bin), then points the
 * packer's source path (sourceDir/publicSourceDir/LoadedApk.mAppDir) at it. LoadedApk.mResDir
 * is left on the installed APK so Resources keep working.
 *
 * After the packer is up (instantiateProvider), SigSpoof installs the PackageManager proxy
 * that presents the original signing certificate to the app-level signature check.
 */
public class RmFactory extends AppComponentFactory {
    private static final String TAG = "RMSPOOF";
    private static final String SIGBLOCK_ASSET = "assets/rm_sigblock.bin";
    private static volatile String sPkg;
    private static volatile String sFake;

    public RmFactory() {
    }

    @Override
    public android.app.Activity instantiateActivity(ClassLoader cl, String className, android.content.Intent intent)
            throws InstantiationException, IllegalAccessException, ClassNotFoundException {
        android.app.Activity a = super.instantiateActivity(cl, className, intent);
        try {
            if (a != null && className != null && className.endsWith("MainActivity")) {
                RmMod.onMainActivity(a);
            }
        } catch (Throwable t) {
            Log.w(TAG, "instantiateActivity: " + t);
        }
        return a;
    }

    @Override
    public android.content.ContentProvider instantiateProvider(ClassLoader cl, String className)
            throws InstantiationException, IllegalAccessException, ClassNotFoundException {
        try {
            if (sPkg != null) {
                SigSpoof.install(sPkg, sFake);
            }
        } catch (Throwable t) {
            Log.w(TAG, "instantiateProvider install: " + t);
        }
        return super.instantiateProvider(cl, className);
    }

    @Override
    public ClassLoader instantiateClassLoader(ClassLoader cl, ApplicationInfo ai) {
        try {
            String fake = null;
            try {
                String real = ai.sourceDir;
                File files = new File(ai.dataDir, "files");
                if (!files.exists()) files.mkdirs();
                File f = new File(files, "orig.apk");
                File stamp = new File(files, "orig.stamp");
                File realFile = new File(real);
                String want = realFile.length() + ":" + realFile.lastModified();
                boolean valid = f.exists() && f.length() > 1000 && stamp.exists()
                        && want.equals(readSmall(stamp));
                if (!valid) {
                    long t0 = System.currentTimeMillis();
                    buildSynth(real, f);
                    writeSmall(stamp, want);
                    Log.i(TAG, "built source apk " + f.length() + " bytes in "
                            + (System.currentTimeMillis() - t0) + "ms");
                }
                if (f.exists() && f.length() > 1000) {
                    fake = f.getAbsolutePath();
                }
            } catch (Throwable t) {
                Log.w(TAG, "factory probe: " + t);
            }
            if (fake != null) {
                ai.sourceDir = fake;
                ai.publicSourceDir = fake;
                patchLoadedApk(fake);
            }
            sPkg = ai.packageName;
            sFake = fake;
            Log.i(TAG, "RmFactory: pkg=" + ai.packageName + " sourceDir=" + ai.sourceDir + " fake=" + fake);
        } catch (Throwable t) {
            Log.e(TAG, "RmFactory init failed", t);
        }
        return super.instantiateClassLoader(cl, ai);
    }

    private static void patchLoadedApk(String fake) {
        try {
            Class<?> at = Class.forName("android.app.ActivityThread");
            Method cur = at.getDeclaredMethod("currentActivityThread");
            cur.setAccessible(true);
            Object thread = cur.invoke(null);
            if (thread == null) return;
            Field baf = at.getDeclaredField("mBoundApplication");
            baf.setAccessible(true);
            Object bind = baf.get(thread);
            if (bind == null) return;
            Field infof = bind.getClass().getDeclaredField("info");
            infof.setAccessible(true);
            Object lp = infof.get(bind);
            if (lp == null) return;
            Field ad = lp.getClass().getDeclaredField("mAppDir");
            ad.setAccessible(true);
            ad.set(lp, fake);
            // NOTE: keep mResDir pointing at the installed APK so Resources still load from it.
            Field maif = lp.getClass().getDeclaredField("mApplicationInfo");
            maif.setAccessible(true);
            Object lai = maif.get(lp);
            if (lai != null) {
                ApplicationInfo.class.getField("sourceDir").set(lai, fake);
                ApplicationInfo.class.getField("publicSourceDir").set(lai, fake);
            }
            Field bafi = bind.getClass().getDeclaredField("appInfo");
            bafi.setAccessible(true);
            Object bai = bafi.get(bind);
            if (bai != null) {
                ApplicationInfo.class.getField("sourceDir").set(bai, fake);
                ApplicationInfo.class.getField("publicSourceDir").set(bai, fake);
            }
        } catch (Throwable t) {
            Log.w(TAG, "patchLoadedApk: " + t);
        }
    }

    /**
     * Writes out a ZIP with every r/** entry of realApk (same compression method) followed by
     * the original APK signing block placed immediately before the central directory.
     */
    private static void buildSynth(String realApk, File out) throws IOException {
        File tmp = new File(out.getParentFile(), out.getName() + ".tmp");
        if (tmp.exists()) tmp.delete();
        ZipFile zf = new ZipFile(realApk);
        try {
            ZipEntry sb = zf.getEntry(SIGBLOCK_ASSET);
            if (sb == null) throw new IOException("missing " + SIGBLOCK_ASSET);
            byte[] block = readAll(zf.getInputStream(sb));
            if (block.length < 64) throw new IOException("bad sigblock " + block.length);
            ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(tmp)));
            try {
                Enumeration<? extends ZipEntry> en = zf.entries();
                while (en.hasMoreElements()) {
                    ZipEntry e = en.nextElement();
                    String name = e.getName();
                    if (!name.startsWith("r/") || e.isDirectory()) continue;
                    ZipEntry n = new ZipEntry(name);
                    n.setMethod(e.getMethod());
                    n.setTime(e.getTime());
                    if (e.getMethod() == ZipEntry.STORED) {
                        n.setSize(e.getSize());
                        n.setCompressedSize(e.getSize());
                        n.setCrc(e.getCrc());
                    }
                    zos.putNextEntry(n);
                    InputStream in = zf.getInputStream(e);
                    try {
                        copy(in, zos);
                    } finally {
                        in.close();
                    }
                    zos.closeEntry();
                }
            } finally {
                zos.close();
            }
            insertSignBlock(tmp, block);
        } finally {
            zf.close();
        }
        if (out.exists()) out.delete();
        if (!tmp.renameTo(out)) {
            // fall back to copy+delete if rename fails
            InputStream in = new java.io.FileInputStream(tmp);
            try {
                FileOutputStream fo = new FileOutputStream(out);
                try {
                    copy(in, fo);
                } finally {
                    fo.close();
                }
            } finally {
                in.close();
            }
            tmp.delete();
        }
    }

    private static void insertSignBlock(File f, byte[] block) throws IOException {
        RandomAccessFile raf = new RandomAccessFile(f, "rw");
        try {
            long len = raf.length();
            int scan = (int) Math.min(len, 66000);
            byte[] tail = new byte[scan];
            raf.seek(len - scan);
            raf.readFully(tail);
            int eocd = -1;
            for (int i = scan - 22; i >= 0; i--) {
                if (tail[i] == 0x50 && tail[i + 1] == 0x4b && tail[i + 2] == 5 && tail[i + 3] == 6) {
                    int cmlen = (tail[i + 20] & 0xff) | ((tail[i + 21] & 0xff) << 8);
                    if (i + 22 + cmlen == scan) {
                        eocd = i;
                        break;
                    }
                }
            }
            if (eocd < 0) throw new IOException("eocd not found");
            long cdOffset = ((long) (tail[eocd + 16] & 0xff))
                    | ((long) (tail[eocd + 17] & 0xff) << 8)
                    | ((long) (tail[eocd + 18] & 0xff) << 16)
                    | ((long) (tail[eocd + 19] & 0xff) << 24);
            int regionLen = (int) (len - cdOffset);
            if (regionLen <= 0 || regionLen > scan) throw new IOException("bad cd offset " + cdOffset);
            byte[] region = new byte[regionLen];
            raf.seek(cdOffset);
            raf.readFully(region);
            int eocdInRegion = eocd - (scan - regionLen);
            long newCd = cdOffset + block.length;
            region[eocdInRegion + 16] = (byte) (newCd & 0xff);
            region[eocdInRegion + 17] = (byte) ((newCd >> 8) & 0xff);
            region[eocdInRegion + 18] = (byte) ((newCd >> 16) & 0xff);
            region[eocdInRegion + 19] = (byte) ((newCd >> 24) & 0xff);
            raf.seek(cdOffset);
            raf.write(block);
            raf.write(region);
            raf.setLength(newCd + region.length);
        } finally {
            raf.close();
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        try {
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return bo.toByteArray();
        } finally {
            in.close();
        }
    }

    private static void copy(InputStream in, java.io.OutputStream out) throws IOException {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    private static String readSmall(File f) {
        try {
            byte[] b = readAll(new java.io.FileInputStream(f));
            return new String(b, "UTF-8").trim();
        } catch (Throwable t) {
            return "";
        }
    }

    private static void writeSmall(File f, String s) throws IOException {
        FileOutputStream fo = new FileOutputStream(f);
        try {
            fo.write(s.getBytes("UTF-8"));
        } finally {
            fo.close();
        }
    }
}
