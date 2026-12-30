package main

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"crypto/aes"
	"crypto/cipher"
	"crypto/md5"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"playagain/converter525/internal/bsdiff"
)

type BundleManifest struct {
	Version     string            `json:"version"`
	OrigMD5     string            `json:"orig_md5"`
	OrigPackage string            `json:"orig_package"`
	PkgOpt      string            `json:"pkg_opt"`
	PkgMod      string            `json:"pkg_mod"`
	ExpectedSHA map[string]string `json:"expected_sha256"`
	PatchedJS   []string          `json:"patched_js"`
}

type PatchBundle struct {
	Manifest    BundleManifest
	ResourceMap map[string]string
	Files       map[string][]byte
}

func LoadPatchBundle(raw []byte) (*PatchBundle, error) {
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return nil, fmt.Errorf("解析内嵌补丁包失败: %w", err)
	}
	files := make(map[string][]byte, len(zr.File))
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		data, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			return nil, err
		}
		files[f.Name] = data
	}

	var manifest BundleManifest
	if err := json.Unmarshal(files["manifest.json"], &manifest); err != nil {
		return nil, fmt.Errorf("解析补丁清单 manifest.json 失败: %w", err)
	}
	var resMap map[string]string
	if err := json.Unmarshal(files["resource-map.json"], &resMap); err != nil {
		return nil, fmt.Errorf("解析 resource-map.json 失败: %w", err)
	}
	return &PatchBundle{
		Manifest:    manifest,
		ResourceMap: resMap,
		Files:       files,
	}, nil
}

func fileMD5(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := md5.New()
	buf := make([]byte, 1<<20)
	if _, err := io.CopyBuffer(h, f, buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func sha256Hex(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

func encodeUTF16LE(s string) []byte {
	u := utf16.Encode([]rune(s))
	out := make([]byte, len(u)*2)
	for i, v := range u {
		out[i*2] = byte(v)
		out[i*2+1] = byte(v >> 8)
	}
	return out
}

func patchPackageBinaryEqualLen(data []byte, oldPkg, newPkg string) ([]byte, error) {
	if oldPkg == newPkg {
		return data, nil
	}
	oldB := encodeUTF16LE(oldPkg)
	newB := encodeUTF16LE(newPkg)
	if len(oldB) != len(newB) {
		return nil, fmt.Errorf("包名长度必须与 %s 一致: %s", oldPkg, newPkg)
	}
	if bytes.Count(data, oldB) != 1 {
		return nil, fmt.Errorf("未在二进制文件中唯一匹配包名 %s", oldPkg)
	}
	return bytes.Replace(data, oldB, newB, 1), nil
}

func patchResourcesArscPackage(arsc []byte, oldPkg, newPkg string) ([]byte, error) {
	if oldPkg == newPkg {
		return arsc, nil
	}
	oldB := encodeUTF16LE(oldPkg)
	newB := encodeUTF16LE(newPkg)
	if len(newB) > 254 {
		return nil, fmt.Errorf("包名过长: %s", newPkg)
	}
	if bytes.Count(arsc, oldB) != 1 {
		return nil, fmt.Errorf("resources.arsc 中未唯一匹配包名 %s", oldPkg)
	}
	pos := bytes.Index(arsc, oldB)
	if pos+256 > len(arsc) {
		return nil, errors.New("resources.arsc 包名槽越界")
	}
	for i := len(oldB); i < 256; i++ {
		if arsc[pos+i] != 0 {
			return nil, errors.New("resources.arsc 包名槽填充格式异常")
		}
	}
	out := make([]byte, len(arsc))
	copy(out, arsc)
	copy(out[pos:pos+len(newB)], newB)
	for i := len(newB); i < 256; i++ {
		out[pos+i] = 0
	}
	return out, nil
}

func looksPlain(buf []byte) bool {
	if len(buf) >= 4 && buf[0] == 0 && buf[1] == 'a' && buf[2] == 's' && buf[3] == 'm' {
		return true
	}
	n := len(buf)
	if n > 256 {
		n = 256
	}
	printable := 0
	for i := 0; i < n; i++ {
		b := buf[i]
		if (b >= 32 && b < 127) || b == 9 || b == 10 || b == 13 {
			printable++
		}
	}
	return printable >= 200
}

func decryptGameEntry(digest string, enc []byte) ([]byte, error) {
	if looksPlain(enc) {
		return enc, nil
	}
	if len(digest) < 64 {
		return nil, fmt.Errorf("异常资源文件名长度: %s", digest)
	}
	if len(enc) < 16 {
		return nil, fmt.Errorf("密文长度不足: %s", digest)
	}
	key := make([]byte, 16)
	for i := 0; i < 16; i++ {
		key[i] = digest[48+i] ^ 0xb6
	}
	iv := []byte(digest[0:16])

	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCMWithNonceSize(block, 16)
	if err != nil {
		return nil, err
	}
	return gcm.Open(nil, iv, enc, nil)
}

func isSignatureMetaInf(name string) bool {
	if !strings.HasPrefix(name, "META-INF/") {
		return false
	}
	rest := name[len("META-INF/"):]
	if strings.Contains(rest, "/") {
		return false
	}
	up := strings.ToUpper(rest)
	return strings.HasSuffix(up, ".RSA") ||
		strings.HasSuffix(up, ".DSA") ||
		strings.HasSuffix(up, ".EC") ||
		strings.HasSuffix(up, ".MF") ||
		strings.HasSuffix(up, ".SF")
}

func shouldDropOrigEntry(name string) bool {
	if isSignatureMetaInf(name) {
		return true
	}
	switch name {
	case "assets/1422834508", "assets/default_config.json", "assets/supplierconfig.json":
		return true
	}
	return strings.HasPrefix(name, "assets/1422834508/") ||
		strings.HasPrefix(name, "assets/gdt_plugin/") ||
		strings.HasPrefix(name, "assets/www/jfm_data/") ||
		strings.HasPrefix(name, "assets/www/qingyi/") ||
		strings.HasPrefix(name, "lib/")
}

func readZipFileBytes(zf *zip.File) ([]byte, error) {
	rc, err := zf.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	return io.ReadAll(rc)
}

func patchAndVerify(label string, base, delta []byte, expectedSHA string) ([]byte, error) {
	out, err := bsdiff.Patch(base, delta)
	if err != nil {
		return nil, fmt.Errorf("应用 %s 差分补丁失败: %w", label, err)
	}
	if expectedSHA != "" {
		got := sha256Hex(out)
		if got != expectedSHA {
			return nil, fmt.Errorf("%s 差分还原校验不通过 (got=%s want=%s)", label, got, expectedSHA)
		}
	}
	return out, nil
}

type ConvertOptions struct {
	InputAPK string
	OutDir   string
	Modes    []string // "opt", "mod"
	SkipMD5  bool
}

type ConvertResult struct {
	Mode       string
	Package    string
	OutputPath string
	Size       int64
	SHA256     string
	CertSHA256 string
	Elapsed    time.Duration
}

type copyEntryInfo struct {
	zf         *zip.File
	dataOffset int64
}

func precomputeCopyHashes(srcFile *os.File, entries []copyEntryInfo) (map[string][32]byte, error) {
	need := make([]copyEntryInfo, 0, len(entries))
	for _, e := range entries {
		if strings.HasPrefix(e.zf.Name, "META-INF/") {
			continue
		}
		need = append(need, e)
	}

	workers := runtime.NumCPU()
	if workers < 2 {
		workers = 2
	}
	if workers > 16 {
		workers = 16
	}

	type jobResult struct {
		name   string
		digest [32]byte
		err    error
	}

	jobs := make(chan copyEntryInfo, workers*4)
	results := make(chan jobResult, workers*4)

	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			buf := make([]byte, 64*1024)
			for item := range jobs {
				sr := io.NewSectionReader(srcFile, item.dataOffset, int64(item.zf.CompressedSize64))
				h := sha256.New()
				var err error
				if item.zf.Method == zipMethodStore {
					_, err = io.CopyBuffer(h, sr, buf)
				} else {
					fr := flate.NewReader(sr)
					_, err = io.CopyBuffer(h, fr, buf)
					if cerr := fr.Close(); err == nil {
						err = cerr
					}
				}
				var sum [32]byte
				if err == nil {
					h.Sum(sum[:0])
				}
				results <- jobResult{name: item.zf.Name, digest: sum, err: err}
			}
		}()
	}

	go func() {
		for _, item := range need {
			jobs <- item
		}
		close(jobs)
		wg.Wait()
		close(results)
	}()

	out := make(map[string][32]byte, len(need))
	var firstErr error
	for r := range results {
		if r.err != nil && firstErr == nil {
			firstErr = fmt.Errorf("计算原包条目 %s 摘要失败: %w", r.name, r.err)
		}
		if r.err == nil {
			out[r.name] = r.digest
		}
	}
	return out, firstErr
}

func ConvertAPK(opts ConvertOptions, bundle *PatchBundle, creds *SigningCredentials) ([]ConvertResult, error) {
	tAll := time.Now()
	if !opts.SkipMD5 {
		fmt.Printf("[1/5] 校验原版 APK 完整性 ...\n")
		gotMD5, err := fileMD5(opts.InputAPK)
		if err != nil {
			return nil, fmt.Errorf("无法读取原版 APK: %w", err)
		}
		if gotMD5 != bundle.Manifest.OrigMD5 {
			return nil, fmt.Errorf(
				"输入文件 MD5 不匹配！\n  当前文件: %s\n  预期原版 5.2.5: %s\n请确认拖入的是原版《再刷一把》v5.2.5（vc525）安装包，而非 5.6.2 或其他修改版。",
				gotMD5, bundle.Manifest.OrigMD5,
			)
		}
		fmt.Printf("      MD5 校验通过 (%s)\n", gotMD5)
	} else {
		fmt.Printf("[1/5] 已跳过 MD5 校验 (--skip-md5)\n")
	}

	srcFile, err := os.Open(opts.InputAPK)
	if err != nil {
		return nil, err
	}
	defer srcFile.Close()
	fi, err := srcFile.Stat()
	if err != nil {
		return nil, err
	}
	zr, err := zip.NewReader(srcFile, fi.Size())
	if err != nil {
		return nil, fmt.Errorf("输入文件不是有效的 APK/ZIP: %w", err)
	}

	wantOpt, wantMod := false, false
	for _, m := range opts.Modes {
		if m == "opt" {
			wantOpt = true
		} else if m == "mod" {
			wantMod = true
		}
	}

	// Categorize entries from original APK
	var origClasses1, origClasses2, origArsc []byte
	var encFiles []*zip.File
	copyEntries := make([]copyEntryInfo, 0, len(zr.File))

	replacedSpecial := map[string]bool{
		"AndroidManifest.xml":   true,
		"resources.arsc":        true,
		"classes.dex":           true,
		"classes2.dex":          true,
		"classes3.dex":          true,
		"assets/www/index.html": true,
	}

	for _, zf := range zr.File {
		name := zf.Name
		if shouldDropOrigEntry(name) {
			if strings.HasPrefix(name, "assets/www/jfm_data/") || strings.HasPrefix(name, "assets/www/qingyi/") {
				encFiles = append(encFiles, zf)
			}
			continue
		}
		switch name {
		case "classes.dex":
			if origClasses1, err = readZipFileBytes(zf); err != nil {
				return nil, err
			}
			continue
		case "classes2.dex":
			if origClasses2, err = readZipFileBytes(zf); err != nil {
				return nil, err
			}
			continue
		case "resources.arsc":
			if origArsc, err = readZipFileBytes(zf); err != nil {
				return nil, err
			}
			continue
		}
		if replacedSpecial[name] {
			continue
		}
		off, err := zf.DataOffset()
		if err != nil {
			return nil, fmt.Errorf("定位原包条目偏移失败 (%s): %w", name, err)
		}
		copyEntries = append(copyEntries, copyEntryInfo{zf: zf, dataOffset: off})
	}
	if len(origClasses1) == 0 || len(origClasses2) == 0 || len(origArsc) == 0 {
		return nil, errors.New("原版 APK 缺少核心条目（classes.dex / classes2.dex / resources.arsc）")
	}

	fmt.Printf("[2/5] 应用二进制差分补丁还原 DEX ...\n")
	tDex := time.Now()
	classes1, err := patchAndVerify(
		"classes.dex", origClasses1,
		bundle.Files["diffs/classes.dex.bsdiff"],
		bundle.Manifest.ExpectedSHA["classes.dex"],
	)
	if err != nil {
		return nil, err
	}
	classes2Mod, err := patchAndVerify(
		"classes2_mod.dex", origClasses2,
		bundle.Files["diffs/classes2_mod.dex.bsdiff"],
		bundle.Manifest.ExpectedSHA["classes2_mod.dex"],
	)
	if err != nil {
		return nil, err
	}
	var classes2Opt []byte
	if wantOpt {
		classes2Opt, err = patchAndVerify(
			"classes2_opt.dex", classes2Mod,
			bundle.Files["diffs/classes2_opt.dex.bsdiff"],
			bundle.Manifest.ExpectedSHA["classes2_opt.dex"],
		)
		if err != nil {
			return nil, err
		}
	}
	fmt.Printf("      DEX 差分还原与 SHA-256 校验通过 (%.2fs)\n", time.Since(tDex).Seconds())

	fmt.Printf("[3/5] 离线解密游戏脚本与数据，并修补 8 个 JS 文件 ...\n")
	tDec := time.Now()
	wwwFiles := make(map[string][]byte, len(bundle.ResourceMap))
	var decMu sync.Mutex
	var decErr error
	var decWg sync.WaitGroup
	decSem := make(chan struct{}, runtime.NumCPU())

	for _, zf := range encFiles {
		baseName := filepath.Base(zf.Name)
		relPath, ok := bundle.ResourceMap[baseName]
		if !ok || strings.HasPrefix(relPath, "_unknown/") {
			continue
		}
		encData, err := readZipFileBytes(zf)
		if err != nil {
			return nil, err
		}
		decWg.Add(1)
		decSem <- struct{}{}
		go func(digest, rel string, enc []byte) {
			defer decWg.Done()
			defer func() { <-decSem }()
			pt, derr := decryptGameEntry(digest, enc)
			decMu.Lock()
			defer decMu.Unlock()
			if derr != nil {
				if decErr == nil {
					decErr = fmt.Errorf("解密 %s 失败: %w", rel, derr)
				}
				return
			}
			wwwFiles[rel] = pt
		}(baseName, relPath, encData)
	}
	decWg.Wait()
	if decErr != nil {
		return nil, decErr
	}

	// Apply bsdiff to all 8 patched JS files
	for _, rel := range bundle.Manifest.PatchedJS {
		origJS, ok := wwwFiles[rel]
		if !ok {
			return nil, fmt.Errorf("解密产物中缺少待修补脚本: %s", rel)
		}
		deltaKey := "diffs/js/" + rel + ".bsdiff"
		delta, ok := bundle.Files[deltaKey]
		if !ok {
			return nil, fmt.Errorf("补丁包缺少 JS 差分: %s", deltaKey)
		}
		patched, err := patchAndVerify(rel, origJS, delta, bundle.Manifest.ExpectedSHA["www/"+rel])
		if err != nil {
			return nil, err
		}
		wwwFiles[rel] = patched
	}
	fmt.Printf("      已解密 %d 个脚本/数据文件，8 个 JS 补丁校验通过 (%.2fs)\n", len(wwwFiles), time.Since(tDec).Seconds())

	fmt.Printf("[4/5] 并行计算未改动资源的摘要（%d 个文件）...\n", len(copyEntries))
	tHash := time.Now()
	origHashes, err := precomputeCopyHashes(srcFile, copyEntries)
	if err != nil {
		return nil, err
	}
	fmt.Printf("      资源摘要完成 (%.2fs)\n", time.Since(tHash).Seconds())

	if err := os.MkdirAll(opts.OutDir, 0o755); err != nil {
		return nil, fmt.Errorf("创建输出目录失败: %w", err)
	}

	certSHA := sha256Hex(creds.Cert.Raw)
	baseManifest := bundle.Files["manifest/AndroidManifest.xml"]

	// Collect sorted keys for deterministic output
	wwwKeys := make([]string, 0, len(wwwFiles))
	for k := range wwwFiles {
		wwwKeys = append(wwwKeys, k)
	}
	sort.Strings(wwwKeys)

	modCommonKeys := make([]string, 0)
	modExtraKeys := make([]string, 0)
	for k := range bundle.Files {
		if strings.HasPrefix(k, "www/mod_common/") {
			modCommonKeys = append(modCommonKeys, k)
		} else if strings.HasPrefix(k, "www/mod_extra/") {
			modExtraKeys = append(modExtraKeys, k)
		}
	}
	sort.Strings(modCommonKeys)
	sort.Strings(modExtraKeys)

	fmt.Printf("[5/5] 极速拼装、4字节对齐并执行 v1+v2 签名 ...\n")
	var results []ConvertResult
	for _, mode := range opts.Modes {
		if (mode == "opt" && !wantOpt) || (mode == "mod" && !wantMod) {
			continue
		}
		tBuild := time.Now()
		var pkg, outName string
		var c2, c3, idxHTML []byte
		if mode == "opt" {
			pkg = bundle.Manifest.PkgOpt
			outName = fmt.Sprintf("再刷一把_%s_优化版.apk", bundle.Manifest.Version)
			c2 = classes2Opt
			c3 = bundle.Files["dex/classes3_opt.dex"]
			idxHTML = bundle.Files["www/index_opt.html"]
		} else {
			pkg = bundle.Manifest.PkgMod
			outName = fmt.Sprintf("再刷一把_%s_MOD版.apk", bundle.Manifest.Version)
			c2 = classes2Mod
			c3 = bundle.Files["dex/classes3_mod.dex"]
			idxHTML = bundle.Files["www/index_mod.html"]
		}

		manifestBin, err := patchPackageBinaryEqualLen(baseManifest, bundle.Manifest.OrigPackage, pkg)
		if err != nil {
			return nil, err
		}
		arscBin, err := patchResourcesArscPackage(origArsc, bundle.Manifest.OrigPackage, pkg)
		if err != nil {
			return nil, err
		}

		outPath := filepath.Join(opts.OutDir, outName)
		tmpPath := outPath + ".tmp"
		_ = os.Remove(tmpPath)

		outFile, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_RDWR|os.O_TRUNC, 0o644)
		if err != nil {
			return nil, fmt.Errorf("无法创建输出文件 %s: %w", tmpPath, err)
		}

		buildOne := func() error {
			aw := NewAPKWriter(outFile)
			allDigests := make(map[string][32]byte, len(origHashes)+len(wwwFiles)+64)
			for k, v := range origHashes {
				allDigests[k] = v
			}

			// 1. Copy all unchanged entries directly via raw compressed stream
			for _, ce := range copyEntries {
				if err := aw.WriteRawCopy(srcFile, ce.zf, ce.dataOffset); err != nil {
					return err
				}
			}

			// 2. Write core APK files (resources.arsc MUST be STORED + 4-byte aligned)
			writeNew := func(name string, data []byte, store bool) error {
				d, err := aw.WriteBytes(name, data, store)
				if err != nil {
					return err
				}
				if !strings.HasPrefix(name, "META-INF/") {
					allDigests[name] = d
				}
				return nil
			}

			if err := writeNew("AndroidManifest.xml", manifestBin, false); err != nil {
				return err
			}
			if err := writeNew("resources.arsc", arscBin, true); err != nil {
				return err
			}
			if err := writeNew("classes.dex", classes1, false); err != nil {
				return err
			}
			if err := writeNew("classes2.dex", c2, false); err != nil {
				return err
			}
			if err := writeNew("classes3.dex", c3, false); err != nil {
				return err
			}
			if err := writeNew("assets/www/index.html", idxHTML, false); err != nil {
				return err
			}

			// 3. Write decrypted + patched js/data
			for _, rel := range wwwKeys {
				if err := writeNew("assets/www/"+rel, wwwFiles[rel], false); err != nil {
					return err
				}
			}

			// 4. Write perf525 + hwgoe-shim (common)
			for _, k := range modCommonKeys {
				rel := strings.TrimPrefix(k, "www/mod_common/")
				if err := writeNew("assets/www/mod/"+rel, bundle.Files[k], false); err != nil {
					return err
				}
			}

			// 5. Write MOD menu + pets525 + vendor (mod edition only)
			if mode == "mod" {
				for _, k := range modExtraKeys {
					rel := strings.TrimPrefix(k, "www/mod_extra/")
					if err := writeNew("assets/www/mod/"+rel, bundle.Files[k], false); err != nil {
						return err
					}
				}
			}

			// 6. Write JAR v1 signature entries
			mf, sf, rsaSig, err := BuildV1SignatureFiles(allDigests, creds)
			if err != nil {
				return err
			}
			if _, err := aw.WriteBytes("META-INF/MANIFEST.MF", mf, false); err != nil {
				return err
			}
			if _, err := aw.WriteBytes("META-INF/ANDROIDD.SF", sf, false); err != nil {
				return err
			}
			if _, err := aw.WriteBytes("META-INF/ANDROIDD.RSA", rsaSig, false); err != nil {
				return err
			}

			// 7. Finish ZIP CD/EOCD and apply APK Signature Scheme v2
			cdOff, cdBytes, eocdBytes, err := aw.Finish()
			if err != nil {
				return err
			}
			if err := ApplyV2Signature(outFile, cdOff, cdBytes, eocdBytes, creds); err != nil {
				return err
			}
			return nil
		}

		if err := buildOne(); err != nil {
			outFile.Close()
			_ = os.Remove(tmpPath)
			return nil, err
		}
		if err := outFile.Close(); err != nil {
			_ = os.Remove(tmpPath)
			return nil, err
		}
		if err := os.Rename(tmpPath, outPath); err != nil {
			_ = os.Remove(tmpPath)
			return nil, fmt.Errorf("写入最终文件失败: %w", err)
		}

		outStat, _ := os.Stat(outPath)
		apkHash, err := fileSHA256(outPath)
		if err != nil {
			return nil, err
		}
		elapsed := time.Since(tBuild)
		results = append(results, ConvertResult{
			Mode:       mode,
			Package:    pkg,
			OutputPath: outPath,
			Size:       outStat.Size(),
			SHA256:     apkHash,
			CertSHA256: certSHA,
			Elapsed:    elapsed,
		})
		fmt.Printf("  [OK] %s (%.2f MB, 耗时 %.2fs)\n", outName, float64(outStat.Size())/1024/1024, elapsed.Seconds())
	}

	fmt.Printf("全部转换完成，总耗时 %.2fs\n", time.Since(tAll).Seconds())
	return results, nil
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	buf := make([]byte, 1<<20)
	if _, err := io.CopyBuffer(h, f, buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
