package main

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"crypto/x509/pkix"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAPKWriterAlignmentAndSign(t *testing.T) {
	dir := t.TempDir()
	apkPath := filepath.Join(dir, "test.apk")
	f, err := os.OpenFile(apkPath, os.O_CREATE|os.O_RDWR|os.O_TRUNC, 0o644)
	if err != nil {
		t.Fatal(err)
	}

	priv, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "Test Debug", Organization: []string{"Android"}, Country: []string{"US"}},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
	}
	certDER, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
	if err != nil {
		t.Fatal(err)
	}
	cert, err := x509.ParseCertificate(certDER)
	if err != nil {
		t.Fatal(err)
	}
	creds := &SigningCredentials{Cert: cert, PrivKey: priv}

	aw := NewAPKWriter(f)
	digests := make(map[string][32]byte)
	entries := []struct {
		name  string
		data  []byte
		store bool
	}{
		{"AndroidManifest.xml", []byte("dummy manifest bytes"), false},
		{"resources.arsc", []byte("dummy resources arsc payload 12345678"), true},
		{"lib/arm64-v8a/libdummy.so", []byte("ELF dummy"), true},
		{"assets/www/index.html", []byte("<html>hello</html>"), false},
	}
	for _, e := range entries {
		d, err := aw.WriteBytes(e.name, e.data, e.store)
		if err != nil {
			t.Fatal(err)
		}
		digests[e.name] = d
	}

	mf, sf, rsaSig, err := BuildV1SignatureFiles(digests, creds)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := aw.WriteBytes("META-INF/MANIFEST.MF", mf, false); err != nil {
		t.Fatal(err)
	}
	if _, err := aw.WriteBytes("META-INF/ANDROIDD.SF", sf, false); err != nil {
		t.Fatal(err)
	}
	if _, err := aw.WriteBytes("META-INF/ANDROIDD.RSA", rsaSig, false); err != nil {
		t.Fatal(err)
	}

	cdOff, cdBytes, eocdBytes, err := aw.Finish()
	if err != nil {
		t.Fatal(err)
	}
	if err := ApplyV2Signature(f, cdOff, cdBytes, eocdBytes, creds); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}

	// Verify ZIP readable and stored entry offsets aligned
	zr, err := zip.OpenReader(apkPath)
	if err != nil {
		t.Fatalf("signed APK unreadable as ZIP: %v", err)
	}
	defer zr.Close()
	for _, zf := range zr.File {
		off, err := zf.DataOffset()
		if err != nil {
			t.Fatal(err)
		}
		if zf.Name == "resources.arsc" && off%4 != 0 {
			t.Fatalf("resources.arsc not 4-byte aligned: offset=%d", off)
		}
		if zf.Name == "lib/arm64-v8a/libdummy.so" && off%4096 != 0 {
			t.Fatalf(".so not 4096-byte aligned: offset=%d", off)
		}
	}

	// Verify APK Sig Block 42 magic exists
	raw, err := os.ReadFile(apkPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(raw, []byte(apkSigBlockMagic)) {
		t.Fatal("missing APK Sig Block 42")
	}
}

func TestPatchResourcesArscPackage(t *testing.T) {
	arsc := make([]byte, 512)
	orig := encodeUTF16LE("com.hjgzs.zsyb")
	copy(arsc[100:], orig)
	out, err := patchResourcesArscPackage(arsc, "com.hjgzs.zsyb", "com.hjgzs.p525")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out[100:100+len(orig)], encodeUTF16LE("com.hjgzs.p525")) {
		t.Fatal("package name not replaced")
	}
}
