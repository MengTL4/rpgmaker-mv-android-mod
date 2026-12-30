# Windows PowerShell 5.1+. Read-only, scoped to the same-package 5.6.2 build.
param([string]$Serial)
$ErrorActionPreference = 'Stop'
trap {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
$package = 'com.hjgzs.zsyb'
$component = "$package/com.tq77ai3el.f15omzkj5.MainActivity"
$selector = @('-d')
if ($Serial) { $selector = @('-s', $Serial) }
$adb = @("$PSScriptRoot\platform-tools\adb.exe", "$PSScriptRoot\adb.exe") |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (!$adb) { $adb = (Get-Command adb.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
if (!$adb) { throw '找不到 adb.exe。请将官方 platform-tools 文件夹放到 check.cmd 旁。' }

function Read-Device {
    # Windows PowerShell 5.1 treats even adb daemon startup notices as errors.
    $ErrorActionPreference = 'Continue'
    $lines = & $adb @selector @args 2>$null
    if ($LASTEXITCODE -eq 0) { return ($lines -join [Environment]::NewLine).Trim() }
    return ''
}

function Get-Field([string]$Data, [string]$Pattern) {
    if ($Data -match $Pattern) { return $Matches[1] }
    return '未知'
}

function Get-LaunchReport([string]$Events, [string]$Views) {
    $markers = [ordered]@{
        '应用初始化' = 'RmFactory: pkg=com\.hjgzs\.zsyb'
        '主界面开始轮询' = 'RmMod: polling started'
        '调用悬浮球显示' = 'RmMod: ball shown'
        '系统 WebView 加载' = 'WebViewFactory.*Loading '
        '找到系统 WebView' = 'RmMod: webview '
        '游戏类就绪，尝试加载菜单核心' = 'RmMod: injecting core'
    }
    $issues = [ordered]@{
        '原生崩溃' = 'Fatal signal \d+'
        'Java 崩溃' = 'FATAL EXCEPTION'
        '页面渲染进程异常' = 'onRenderProcessGone|Renderer process .*crash|render_process_gone'
        'WebView 初始化失败' = 'MissingWebViewPackageException|Failed to load WebView'
        '页面探测异常' = 'evaluate probe:'
        '菜单核心异常' = 'injectCore:|CORE_ERR'
        '资源读取错误' = 'Resources\$NotFoundException|ERR_FILE_NOT_FOUND|ERR_ACCESS_DENIED'
        'JavaScript 异常' = 'Uncaught (SyntaxError|TypeError|ReferenceError|RangeError)'
        '图形上下文异常' = 'WebGL context lost|EGL_BAD_(ALLOC|MATCH|CONTEXT)|Failed to create GLES'
    }
    $stages = @($markers.Keys | Where-Object { $Events -match $markers[$_] })
    $errors = @($issues.Keys | Where-Object { $Events -match $issues[$_] })
    '日志里可见的阶段（不代表时序）  ' + $(if ($stages) { $stages -join '、' } else { '无记录' })
    '日志里可见的异常  ' + $(if ($errors) { $errors -join '、' } else { '未检出已知关键词' })
    if ($Events -match 'Fatal signal \d+ \((SIG[A-Z]+)\)') { '信号  ' + $Matches[1] }
    if ($Events -match 'DEBUG[^\r\n]*#00\s+pc\s+([0-9a-f]+)\s+\S*/(lib[\w.-]+\.so)\b') {
        '崩溃栈顶  ' + $Matches[2] + ' + 0x' + $Matches[1]
    } elseif ($Events -match 'houdini[^\r\n]*#00\s+pc\s+([0-9a-f]+)\s+\S*/(lib[\w.-]+\.so)\b') {
        'ARM 转译栈顶  ' + $Matches[2] + ' + 0x' + $Matches[1]
    }
    if ($Views -match 'ACTIVITY com\.hjgzs\.zsyb/') {
        '主界面处于恢复状态  ' + (Get-Field $Views 'mResumed=(true|false)')
        '视图中出现 X5 外层  ' + ($Views -match '\bX5WebView\{|com\.tencent\.smtt\.sdk\.WebView\{')
        '视图中出现系统 WebView 或其已知子类  ' + ($Views -match 'android\.webkit\.WebView\{|com\.tencent\.smtt\.sdk\.WebView\$a\{')
    }
}

Write-Host '请让手机保持白屏或刚闪退的状态。正在读取设备和游戏启动信息…'
if ((Read-Device get-state) -ne 'device') { throw '请只连接一台 USB 调试手机，解锁并允许这台电脑调试。' }
$paths = Read-Device shell pm path $package
if ($paths -notmatch '(?m)^package:(/[a-zA-Z0-9/._+=~-]+/base\.apk)\r?$') {
    throw '未找到 com.hjgzs.zsyb 的安装路径，请确认安装包和当前手机用户。'
}
$apk = $Matches[1]
$pkg = Read-Device shell dumpsys package $package
$version = Get-Field $pkg '\bversionName=([\d.]+)'
$sdk = Get-Field (Read-Device shell getprop ro.build.version.sdk) '^(\d+)$'
$pages = Get-Field (Read-Device shell getconf PAGE_SIZE) '^(\d+)$'
$web = Read-Device shell dumpsys webviewupdate
$gamePid = Read-Device shell pidof $package
$views = ''
$events = ''
$state = '未发现主进程，也未找到退出记录'
if ($gamePid -match '^\d+$') {
    $state = '主进程仍在运行'
    $views = Read-Device shell dumpsys activity $component
} else {
    # Only the last exit of the main process. Never mix a previous crash into a live white screen.
    $history = Read-Device shell dumpsys activity exit-info $package
    # Android 12 may print one field per line. Parse one record at a time so a
    # secondary process cannot supply the PID for the main process's reason.
    foreach ($entry in ($history -split 'ApplicationExitInfo #\d+:')) {
        if ($entry -notmatch '\bprocess=com\.hjgzs\.zsyb\s') { continue }
        $lastPid = Get-Field $entry '\bpid=(\d+)\b'
        $stamp = Get-Field $entry '\btimestamp=(\d{4}-\d\d-\d\d [\d.:]+)'
        $reason = Get-Field $entry '\breason=(\d+ \([A-Z ()_]+\))\s'
        $state = "主进程已退出。最近历史记录 $stamp，原因 $reason"
        $gamePid = $lastPid
        break
    }
}
if ($gamePid -match '^\d+$') {
    $events = Read-Device logcat -d -b main -b system -b crash -v brief "--pid=$gamePid" -t 2500
    if ($events -notmatch 'com\.hjgzs\.zsyb|/RMMOD\s*\(') { $events = '' }
}
$sha = Get-Field (Read-Device shell sha256sum $apk) '^([A-Fa-f0-9]{64})\s'
$build = switch ($sha) {
    'fc73d74d2488dbd203f8a2c037d72874d0652eef9446458dab1edd959e14b7b2' { '与 576080350 字节 MOD 一致' }
    '97af843e72a46a99bb366b6530cdb237ac4c3c22a972351cba5eb9de3b6df3f1' { '与 575490036 字节原包一致' }
    '未知' { '无法读取安装包哈希' }
    default { '与已核对的两份 APK 均不同' }
}
if ((Read-Device get-state) -ne 'device') { throw '设备已断开，请重新连接后再试。' }
$report = @(
    '再刷一把 5.6.2 启动诊断'
    '机型  ' + (Read-Device shell getprop ro.product.brand) + ' ' + (Read-Device shell getprop ro.product.model)
    'Android API 级别  ' + $sdk + '    内存页字节  ' + $pages
    '系统 ABI  ' + (Read-Device shell getprop ro.product.cpu.abilist)
    '应用 ABI  ' + (Get-Field $pkg 'primaryCpuAbi=([\w-]+)')
    '系统 WebView 候选（不代表游戏实际内核）  ' + (Get-Field $web 'Current WebView package .*?: \(([\w.-]+, [\w.-]+)\)')
    "游戏版本  $version    包名  $package"
    "安装包  $build"
    "进程  $state"
    Get-LaunchReport $events $views
    if ($sdk -match '^\d+$' -and [int]$sdk -lt 29) { 'API 级别低于 29，当前 MOD 所需的启动回调不可用。' }
    if ($pages -eq '16384') { '系统采用 16 KB 内存页，需进一步核对原生库兼容性。' }
    '日志可能已被系统清理或过滤。缺少某一步记录不能证明该步骤失败。'
)
$file = Join-Path $PSScriptRoot ('result-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
$report | Set-Content -LiteralPath $file -Encoding UTF8
$report
Write-Host "已保存到 $file"
