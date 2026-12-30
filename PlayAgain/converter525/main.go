package main

import (
	"bufio"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

func pauseIfInteractive(interactive bool) {
	if !interactive {
		return
	}
	fmt.Print("\n按回车键退出...")
	_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
}

func cleanInputPath(s string) string {
	s = strings.TrimSpace(s)
	s = strings.Trim(s, `"'`)
	return strings.TrimSpace(s)
}

func discoverCandidateAPKs() []string {
	seen := make(map[string]bool)
	var out []string
	scanDir := func(dir string) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			if e.IsDir() {
				continue
			}
			name := e.Name()
			low := strings.ToLower(name)
			if !strings.HasSuffix(low, ".apk") {
				continue
			}
			if strings.Contains(name, "_R35_") || strings.Contains(low, "nomenu") || strings.Contains(low, "mod版") {
				continue
			}
			full, err := filepath.Abs(filepath.Join(dir, name))
			if err != nil {
				continue
			}
			if !seen[full] {
				seen[full] = true
				out = append(out, full)
			}
		}
	}
	if cwd, err := os.Getwd(); err == nil {
		scanDir(cwd)
	}
	if exe, err := os.Executable(); err == nil {
		scanDir(filepath.Dir(exe))
	}
	return out
}

func loadAssets(patchPath, certPath, keyPath string) (*PatchBundle, *SigningCredentials, error) {
	var patchRaw, certRaw, keyRaw []byte
	var err error

	if patchPath != "" {
		patchRaw, err = os.ReadFile(patchPath)
		if err != nil {
			return nil, nil, fmt.Errorf("读取外置补丁包失败: %w", err)
		}
	} else if hasEmbeddedAssets && len(embeddedPatchBundle) > 0 {
		patchRaw = embeddedPatchBundle
	} else {
		return nil, nil, fmt.Errorf("当前二进制未内嵌补丁包，请使用 --patch 指定 patch525.bin")
	}

	if certPath != "" {
		certRaw, err = os.ReadFile(certPath)
		if err != nil {
			return nil, nil, fmt.Errorf("读取签名证书失败: %w", err)
		}
	} else if hasEmbeddedAssets && len(embeddedSignCert) > 0 {
		certRaw = embeddedSignCert
	} else {
		return nil, nil, fmt.Errorf("当前二进制未内嵌签名证书，请使用 --cert 指定 sign_cert.der")
	}

	if keyPath != "" {
		keyRaw, err = os.ReadFile(keyPath)
		if err != nil {
			return nil, nil, fmt.Errorf("读取签名私钥失败: %w", err)
		}
	} else if hasEmbeddedAssets && len(embeddedSignKey) > 0 {
		keyRaw = embeddedSignKey
	} else {
		return nil, nil, fmt.Errorf("当前二进制未内嵌签名私钥，请使用 --key 指定 sign_key.der")
	}

	bundle, err := LoadPatchBundle(patchRaw)
	if err != nil {
		return nil, nil, err
	}
	creds, err := LoadSigningCredentials(certRaw, keyRaw)
	if err != nil {
		return nil, nil, err
	}
	return bundle, creds, nil
}

func parseModes(mode string) ([]string, error) {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "opt", "1":
		return []string{"opt"}, nil
	case "mod", "2":
		return []string{"mod"}, nil
	case "both", "3", "":
		return []string{"opt", "mod"}, nil
	default:
		return nil, fmt.Errorf("无效模式 %q（可选: opt / mod / both）", mode)
	}
}

func main() {
	modeFlag := flag.String("mode", "", "输出模式: opt=优化版(无菜单), mod=优化+MOD版, both=两版都生成")
	outDirFlag := flag.String("out-dir", "", "输出目录（默认与原版 APK 同目录）")
	skipMD5 := flag.Bool("skip-md5", false, "跳过原版 5.2.5 MD5 校验（仅调试）")
	patchFlag := flag.String("patch", "", "外置 patch525.bin 路径（默认使用内嵌补丁）")
	certFlag := flag.String("cert", "", "外置签名证书 DER 路径（默认使用内嵌证书）")
	keyFlag := flag.String("key", "", "外置签名私钥 PKCS#8 DER 路径（默认使用内嵌私钥）")
	flag.Usage = func() {
		fmt.Fprintf(os.Stderr, "《再刷一把》v5.2.5 -> R35 一键免环境转换器\n\n")
		fmt.Fprintf(os.Stderr, "用法:\n")
		fmt.Fprintf(os.Stderr, "  1) 直接将原版 5.2.5 APK 拖到本程序图标上，按提示选择版本\n")
		fmt.Fprintf(os.Stderr, "  2) 命令行: %s [--mode opt|mod|both] [--out-dir 目录] <原版5.2.5.apk>\n\n", filepath.Base(os.Args[0]))
		flag.PrintDefaults()
	}
	flag.Parse()

	bundle, creds, err := loadAssets(*patchFlag, *certFlag, *keyFlag)
	if err != nil {
		fmt.Fprintf(os.Stderr, "初始化失败: %v\n", err)
		pauseIfInteractive(*modeFlag == "")
		os.Exit(1)
	}

	// Determine whether interactive mode is needed (double-click or drag-and-drop without --mode)
	interactive := *modeFlag == "" || flag.NArg() == 0
	reader := bufio.NewReader(os.Stdin)

	fmt.Println("========================================================")
	fmt.Printf("  《再刷一把》v5.2.5 -> %s 一键离线转换器\n", bundle.Manifest.Version)
	fmt.Println("  · 零原版游戏代码，完全本地转换，免 Java/Node/Python")
	fmt.Println("  · 沿用 R35 公共调试签名，可与旧版直接覆盖安装不丢存档")
	fmt.Println("========================================================")
	fmt.Println()

	var inputAPK string
	if flag.NArg() >= 1 {
		inputAPK = cleanInputPath(flag.Arg(0))
	} else {
		cands := discoverCandidateAPKs()
		if len(cands) > 0 {
			fmt.Println("在当前目录发现以下 APK 文件:")
			for i, p := range cands {
				fi, _ := os.Stat(p)
				var mb float64
				if fi != nil {
					mb = float64(fi.Size()) / 1024 / 1024
				}
				fmt.Printf("  [%d] %s (%.1f MB)\n", i+1, filepath.Base(p), mb)
			}
			fmt.Print("\n请输入编号（或直接拖入原版 5.2.5 APK 路径后按回车）[默认 1]: ")
			line, _ := reader.ReadString('\n')
			line = cleanInputPath(line)
			if line == "" {
				inputAPK = cands[0]
			} else if idx, err := strconv.Atoi(line); err == nil && idx >= 1 && idx <= len(cands) {
				inputAPK = cands[idx-1]
			} else {
				inputAPK = line
			}
		} else {
			fmt.Print("请将原版 5.2.5 APK 拖入本窗口（或输入完整路径）后按回车: ")
			line, _ := reader.ReadString('\n')
			inputAPK = cleanInputPath(line)
		}
	}

	if inputAPK == "" {
		fmt.Fprintln(os.Stderr, "错误: 未提供原版 APK 路径。")
		pauseIfInteractive(true)
		os.Exit(1)
	}
	absIn, err := filepath.Abs(inputAPK)
	if err != nil {
		fmt.Fprintf(os.Stderr, "错误: 无效路径 %s: %v\n", inputAPK, err)
		pauseIfInteractive(interactive)
		os.Exit(1)
	}
	fi, err := os.Stat(absIn)
	if err != nil || fi.IsDir() {
		fmt.Fprintf(os.Stderr, "错误: 找不到文件 %s\n", absIn)
		pauseIfInteractive(interactive)
		os.Exit(1)
	}
	fmt.Printf("输入原版包: %s (%.2f MB)\n\n", absIn, float64(fi.Size())/1024/1024)

	modeStr := *modeFlag
	if modeStr == "" {
		fmt.Println("请选择要生成的版本:")
		fmt.Printf("  [1] 优化版（纯性能/去广告，无菜单，包名 %s）\n", bundle.Manifest.PkgOpt)
		fmt.Printf("  [2] 优化+MOD版（性能优化 + 修改器菜单，包名 %s）\n", bundle.Manifest.PkgMod)
		fmt.Printf("  [3] 两个版本都生成（默认）\n")
		fmt.Print("请输入选项 [1/2/3] 并按回车: ")
		line, _ := reader.ReadString('\n')
		modeStr = strings.TrimSpace(line)
		fmt.Println()
	}

	modes, err := parseModes(modeStr)
	if err != nil {
		fmt.Fprintf(os.Stderr, "错误: %v\n", err)
		pauseIfInteractive(interactive)
		os.Exit(1)
	}

	outDir := *outDirFlag
	if outDir == "" {
		outDir = filepath.Dir(absIn)
	}
	outDir, _ = filepath.Abs(outDir)

	results, err := ConvertAPK(ConvertOptions{
		InputAPK: absIn,
		OutDir:   outDir,
		Modes:    modes,
		SkipMD5:  *skipMD5,
	}, bundle, creds)
	if err != nil {
		fmt.Fprintf(os.Stderr, "\n转换失败: %v\n", err)
		pauseIfInteractive(interactive)
		os.Exit(1)
	}

	fmt.Println("\n--------------------------------------------------------")
	fmt.Println("输出文件:")
	for _, r := range results {
		fmt.Printf("  · %s\n", r.OutputPath)
		fmt.Printf("    包名: %s | 大小: %.2f MB\n", r.Package, float64(r.Size)/1024/1024)
		fmt.Printf("    APK SHA-256: %s\n", r.SHA256)
	}
	if len(results) > 0 {
		fmt.Printf("  证书 SHA-256: %s\n", results[0].CertSHA256)
	}
	fmt.Println("--------------------------------------------------------")
	fmt.Println("可直接传到手机安装（与原版 com.hjgzs.zsyb 独立共存）。")
	pauseIfInteractive(interactive)
}
