# VRCLiveBoard packaging script (ASCII only - PS5.1 GBK parsing safety)
# Outputs: dist\VRCLiveBoard-Desktop-SelfContained-vX.zip (no Node/npm needed)
#          dist\VRCLiveBoard-Lite-RequiresNode-vX.zip (first run auto-installs deps)
param([switch]$SkipLight)
$ErrorActionPreference = 'Stop'
$p = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $p
$pkg = Get-Content 'package.json' -Raw -Encoding UTF8 | ConvertFrom-Json
$ver = $pkg.version
$dist = Join-Path $p 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
# 成品分两个区(中文名用码点构造, 保持本脚本 ASCII 安全): 公开版 / 开发者申请版
$pubDir = Join-Path $dist (-join @([char]0x516C,[char]0x5F00,[char]0x7248))
$appDir = Join-Path $dist (-join @([char]0x5F00,[char]0x53D1,[char]0x8005,[char]0x7533,[char]0x8BF7,[char]0x7248))
New-Item -ItemType Directory -Force -Path $pubDir | Out-Null
New-Item -ItemType Directory -Force -Path $appDir | Out-Null
$appNote = (-join @([char]0x7533,[char]0x8BF7,[char]0x8BF4,[char]0x660E)) + '.txt'
Copy-Item (Join-Path $p 'scripts\dev-apply-note.txt') (Join-Path $appDir $appNote) -Force
# 旧包清理(M-20260911-37): 原写法只过滤 dist 根, 而 zip 实际写在 公开版\ 里 = 死代码, 旧版本 zip 与旧校验和会一直留着
Get-ChildItem $dist -Filter 'VRCLiveBoard-*.zip' -File -ErrorAction SilentlyContinue | Remove-Item -Force
Get-ChildItem $pubDir -Filter '*.zip' -File -ErrorAction SilentlyContinue | Remove-Item -Force
Get-ChildItem $pubDir -Filter 'SHA256SUMS-*.txt' -File -ErrorAction SilentlyContinue | Remove-Item -Force
Get-ChildItem $appDir -Filter '*.zip' -File -ErrorAction SilentlyContinue | Remove-Item -Force
# 打包中途失败会留下完整 stage 副本(dist\stage-*): 每次开跑先清历史残留(审计 M1)
Get-ChildItem $dist -Directory -Filter 'stage-*' -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
# 交付物只有 zip; 若 公开版 里出现"解压目录"(历史遗留或人工解压的), 提醒一句 —— 本脚本从不刷新它, 别拿它当交付物
Get-ChildItem $pubDir -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'VRCLiveBoard-*' } | ForEach-Object {
  Write-Output ('[WARN] ' + $pubDir + ' 里有解压目录(不是交付物, 交付物只有 zip, 本脚本也不会刷新它): ' + $_.Name)
}
# exclude dirs whose names match test/OCR material (Unicode-safe: via variables, not literals)
$userDirs = @(Get-ChildItem $p -Directory | Where-Object { $_.Name -match '测试|OCR|截图' } | ForEach-Object { $_.Name })
$exclDirs = @('node_modules','logs','.electron-cache','.ocr-cache','.ocr-langs','.pydist','.git') + $userDirs
# 只排除项目顶层的 dist(用绝对路径),避免误伤插件自带的 vendor\dist 等嵌套同名目录
# scripts\checks 是开发期门禁工具, 不随分发包出厂(仓库里保留)
# 排除清单唯一来源(2026-09-11): scripts\pack-exclude.json —— make-dist 与 pack-audit 共用, 新增项改清单文件
$pe = Get-Content (Join-Path $p 'scripts\pack-exclude.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$exclAbs = @($dist) + @($pe.dirs | ForEach-Object { Join-Path $p $_ }) + $exclDirs
# (并集在 $xfFiles 定义之后计算 —— 见下方 peFiles 行; 之前写在这里时 $xfFiles 还没定义, 等于整段历史字面量没生效)

Write-Output '==== 1. integrity check ===='
$problems = @()
$required = @('package.json','config.json','config.default.json','启动.bat','启动桌面版.bat','使用说明.txt','软件图标.png','官方可选插件\说明-如何装回插件.txt','src\main.js','src\composer.js','src\osc.js','src\ocrtranslate.js','src\vrcstatus.js','src\housekeeping.js','src\diagnose.js','src\autostart.js','src\helpers\smtc.py','src\helpers\screen_capture.ps1','src\helpers\capture_core.ps1','src\helpers\capture_host.ps1','src\capturehost.js','src\web\server.js','src\web\public\index.html','src\sources\hardware.js','src\sources\media.js','src\sources\pages.js','plugins\livetranslate.js','plugins\friend-welcome\vendor\xlsx.js','plugins\friend-welcome\vendor\dist\cpexcel.js','plugins\scheduled-board\vendor\xlsx.js','plugins\scheduled-board\vendor\dist\cpexcel.js','electron\main.js','electron\app.ico','scripts\ensure-deps.js','scripts\install-electron.js','docs\DEV-NOTES.md','README.md')
foreach ($f in $required) {
  if (-not (Test-Path (Join-Path $p $f))) { $problems += ('missing: ' + $f) }
}
try { $null = Get-Content 'config.json' -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $problems += 'config.json parse failed' }
foreach ($b in @('启动.bat','启动桌面版.bat')) {
  $raw = [System.IO.File]::ReadAllText((Join-Path $p $b))
  if (-not $raw.Contains([char]13 + [char]10)) { $problems += ($b + ': not CRLF') }
  if ($raw -match '[\u4e00-\u9fff]') { $problems += ($b + ': contains CJK chars') }
}
foreach ($d in @('osc','systeminformation','electron\dist\electron.exe')) {
  if (-not (Test-Path (Join-Path $p ('node_modules\' + $d)))) { $problems += ('missing dep: node_modules\' + $d) }
}
Write-Output '== 1b. secret scan (sk- keys) =='
# 扫描范围排除两个不随包出厂、且自带"假密钥夹具"的开发目录: node_modules(第三方)与 scripts\checks(门禁自测会故意放 sk- 样例)
$secAll = Get-ChildItem $p -Recurse -File -Include *.json,*.txt,*.js,*.md,*.log,*.ps1,*.py,*.bat,*.cfg | Where-Object { $_.FullName -notmatch 'node_modules' -and $_.FullName -notmatch '\\scripts\\checks\\' } | Select-String -Pattern 'sk-[a-zA-Z0-9]{16,}|SESSDATA=[0-9a-fA-F]{8}' -ErrorAction SilentlyContinue
$secFatal = $secAll | Where-Object { $_.Path -notmatch '\\config\.json$' }
if ($secFatal) { $problems += ('[SECRET] key found: ' + ($secFatal | Select-Object -First 3 | ForEach-Object { $_.Path.Replace($p + '\', '') })) }
$secCfg = $secAll | Where-Object { $_.Path -match '\\config\.json$' }
if ($secCfg) { Write-Output '[WARN] config.json 含密钥, 打包时自动清空(不会带进 zip)' }
if ($problems.Count -eq 0) { Write-Output 'integrity: ALL OK' } else { $problems | ForEach-Object { Write-Output ('[PROBLEM] ' + $_) }; exit 1 }
function Scrub-Secrets($f) {
  if (-not (Test-Path $f)) { return }
  try {
    $j = Get-Content $f -Raw -Encoding UTF8 | ConvertFrom-Json
    function Recurse($o) {
      foreach ($prop in @($o.PSObject.Properties)) {
        if ($prop.Name -match 'key|token|secret|cookie|sessdata') { $prop.Value = ''; continue }
        if ($prop.Value -is [PSCustomObject]) { Recurse $prop.Value }
      }
    }
    Recurse $j
    [System.IO.File]::WriteAllText($f, ($j | ConvertTo-Json -Depth 24), (New-Object System.Text.UTF8Encoding($false)))
  } catch { Write-Output ('[WARN] config 脱敏失败: ' + $_.Exception.Message) }
}

# 内部宣传素材(汉弗莱版说明/宣传片剧本)严禁进入分发包 — 用码点构造文件名, 保持脚本 ASCII 安全
$humphrey = (-join @([char]0x7248, [char]0x672C, [char]0x8BF4, [char]0x660E)) + '-v1.1.0-' + (-join @([char]0x6C49, [char]0x5F17, [char]0x83B1)) + (-join @([char]0x7248)) + '.md'
$promoScript = (-join @([char]0x5BA3, [char]0x4F20, [char]0x7247, [char]0x5267, [char]0x672C)) + '-v1.1.0.md'
$verNote = -join @([char]0x7248, [char]0x672C, [char]0x8BF4, [char]0x660E)  # 版本说明
$secStmt = (-join @([char]0x52A0,[char]0x5BC6,[char]0x72D7,[char]0x5B89,[char]0x5168,[char]0x58F0,[char]0x660E)) + '.txt'  # 加密狗安全声明(只随授权包经 mini-template 分发, 不进公开包)
$releaseNote = (-join @([char]0x53D1,[char]0x5E03,[char]0x516C,[char]0x544A)) + '-' + (-join @([char]0x661F,[char]0x5149)) + '.txt'  # 发布公告-星光.txt(对外公告, 不进包)
$launcherExe = 'VRCLiveBoard.exe'  # 自建桌面版启动器(scripts\launcher\build.bat 编译; 是否随包分发由用户定, 目前不进包)
$dongleDoc = (-join @([char]0x52A0,[char]0x5BC6,[char]0x72D7,[char]0x5DE5,[char]0x4F5C,[char]0x539F,[char]0x7406,[char]0x8BF4,[char]0x660E)) + '.txt'  # 加密狗工作原理说明(开发者申请版内容, 不进公开包)
$contNote = (-join @([char]0x7EE7,[char]0x7EED,[char]0x5F00,[char]0x53D1,[char]0x547D,[char]0x4EE4)) + '.txt'  # 继续开发命令.txt(开发者本地便签, 不进包)
# 注意: robocopy /XF 只认文件名不认相对路径, 这里写裸文件名; '*.bak' 拦截 config.json.bak 这类含真实密钥的本地备份
$xfFiles = @('config.json', 'config.json.bak', '*.bak', '.ocr-tmp.png', '.ocr-preview.png', 'dev-unlocker.js', 'dev-unlocker.bat', 'dev-unlocker.ps1', $secStmt, $releaseNote, $launcherExe, $dongleDoc, $contNote, 'dev-apply-note.txt', $humphrey, $promoScript, ($verNote + '-v1.1.0.md'), ($verNote + '-v1.2.1.md'), '秘密开发-新版UI计划.txt', '秘密开发-彩蛋设计*', 'conflict-test', '.gitignore', 'startup-test.html', '打包与分发.md', 'ui-dashboard-preview.html', '.serve-preview.js')  # 旧版说明/秘密开发/预览 仅存档不进包

# zip writer: .NET ZipFile writes non-ASCII entry names as UTF-8 with the EFS flag set
# (Windows tar.exe writes GBK-codepage bytes without the flag -> breaks extractors on non-CJK systems)
Add-Type -AssemblyName System.IO.Compression.FileSystem
function New-VrcbZip($srcDir, $zipPath) {
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force -ErrorAction SilentlyContinue }
  [System.IO.Compression.ZipFile]::CreateFromDirectory($srcDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($node) { & node (Join-Path $p 'scripts\fix-zip-sep.js') $zipPath } else { Write-Output '[WARN] node 不存在, 跳过 zip 分隔符规整' }
}
# 出厂前最后一道闸: 扫描 stage 目录(= 即将打进 zip 的真实内容), 命中真实密钥/私有字段即中止
$peFiles = @($pe.files) + @($xfFiles)   # 清单文件段 + 历史字面量(M-20260911-46: 必须在 $xfFiles 之后计算)
function Check-Stage($dir) {
  $bad = @()
  $files = Get-ChildItem $dir -Recurse -File -Include *.json,*.bak,*.txt,*.cfg,*.ini,*.env -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch 'node_modules' }
  $hits = $files | Select-String -Pattern 'sk-[a-zA-Z0-9]{16,}', '"(devchain|level1Password)"\s*:', 'SESSDATA=[0-9a-fA-F]{8}' -ErrorAction SilentlyContinue
  foreach ($h in $hits) { $bad += ($h.Path.Replace($dir + '\', '') + ' line ' + $h.LineNumber) }
  foreach ($b in @(Get-ChildItem $dir -Recurse -File -Filter '*.bak' -ErrorAction SilentlyContinue)) { $bad += ('stray backup file: ' + $b.FullName.Replace($dir + '\', '')) }
  if ($bad.Count -gt 0) {
    Write-Output '[PROBLEM] stage secret scan FAILED (real key / private field about to ship):'
    $bad | Select-Object -First 12 | ForEach-Object { Write-Output ('   ' + $_) }
    exit 1
  }
  Write-Output 'stage secret scan: CLEAN'
}
# 插件单一源: plugins\ 是唯一源, 打包时在 stage 里生成 官方可选插件\ 恢复备份(用户误删可从这里拷回)
function Copy-OfficialPlugins($stageDir) {
  $optName = -join @([char]0x5B98, [char]0x65B9, [char]0x53EF, [char]0x9009, [char]0x63D2, [char]0x4EF6)  # 官方可选插件
  $optDir = Join-Path $stageDir $optName
  New-Item -ItemType Directory -Force -Path $optDir | Out-Null
  $n = 0
  foreach ($d in @(Get-ChildItem (Join-Path $p 'plugins') -Directory)) {
    if ($d.Name -like 'conflict-test*') { continue }   # 开发自测夹具(全权限 + 冲突演示), 不进包(2026-09-11 审计 H2; 2026-09-27 改为前缀匹配, 覆盖 conflict-test / -b / -dep)
    $rel = 'plugins\' + $d.Name
    # 整目录被 pack-exclude 排除的插件(如实验插件 camera-path)不允许从“官方可选插件”恢复备份漏进包
    $wholeExcluded = $false
    foreach ($x in @($pe.dirs)) {
      if (([string]$x).Replace('/', '\').TrimEnd('\') -ieq $rel) { $wholeExcluded = $true; break }
    }
    if ($wholeExcluded) { Write-Output ('official plugin backups: skip excluded ' + $d.Name); continue }
    # 2026-09-25 audit fix: the restore-backup must honour pack-exclude too. The main copy skipped
    # plugins/<id>/test, but this backup used a plain recursive robocopy, so dev-only test files
    # (fake server + child_process usage) shipped inside the backup (measured in the 1.4.4 build:
    # 11 files under <backup>/bilibili-live/test). Exclude the same entries here.
    $plugXd = @()
    foreach ($x in @($pe.dirs)) {
      $xs = ([string]$x).Replace('/', '\')
      if ($xs.StartsWith($rel + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
        $plugXd += (Join-Path $d.FullName $xs.Substring($rel.Length).TrimStart('\'))
      }
    }
    $plugXf = @()
    foreach ($x in @($pe.files)) {
      $xs = ([string]$x).Replace('/', '\')
      if ($xs.StartsWith($rel + '\', [System.StringComparison]::OrdinalIgnoreCase)) { $plugXf += (Split-Path $xs -Leaf) }
    }
    if ($plugXd.Count) {
      if ($plugXf.Count) { robocopy $d.FullName (Join-Path $optDir $d.Name) /E /NFL /NDL /NJH /NJS /XD $plugXd /XF $plugXf | Out-Null }
      else { robocopy $d.FullName (Join-Path $optDir $d.Name) /E /NFL /NDL /NJH /NJS /XD $plugXd | Out-Null }
    }
    else { robocopy $d.FullName (Join-Path $optDir $d.Name) /E /NFL /NDL /NJH /NJS | Out-Null }
    $n++
  }
  Write-Output ('official plugin backups: ' + $n + ' 个 -> ' + $optName + '\')
}
function Get-ZipNames($zipPath) {
  $z = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  $names = @($z.Entries | ForEach-Object { $_.FullName })
  $z.Dispose()
  return $names
}

# docs 白名单(M-20260911-46): 只发对外文档; 内部流程/基线文件不进包
# (审计指出"黑名单式排除必然越用越漏", 所以 docs/ 用白名单: 清单外的文件与目录一律删掉)
function Prune-Docs($dir) {
  $keep = @($pe.docsWhitelist)
  if (-not $keep -or $keep.Count -eq 0) { throw 'pack-exclude.docsWhitelist is empty' }
  $dd = Join-Path $dir 'docs'
  if (-not (Test-Path $dd)) { return }
  Get-ChildItem $dd -File -ErrorAction SilentlyContinue | Where-Object { $keep -notcontains $_.Name } | Remove-Item -Force -ErrorAction SilentlyContinue
  Get-ChildItem $dd -Directory -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Output '==== 2. stage self-contained (full deps) ===='
$stage = Join-Path $dist ('stage-sc-' + $ver)
# 清理 stage(2026-10-05 修): 原来这里用 -ErrorAction SilentlyContinue —— 删不掉(被占用/权限)时会**静默保留陈旧文件**,
# 而 robocopy /E 只覆盖不删除 -> 打出的包里混着上一版的文件(实测: 一个 10-03 的 dsel.js 让用户白试了一次)。
# 现在改成: 清不掉就**报错并中止打包** —— 宁可不打包, 也不出一个内容不纯的包。
if (Test-Path $stage) {
  try { Remove-Item $stage -Recurse -Force -ErrorAction Stop }
  catch {
    Write-Output ('[PROBLEM] stage 目录清不掉(多半是被占用了): ' + $stage)
    Write-Output '          请先关掉正在运行的 VRCLiveBoard(或占用该目录的资源管理器窗口), 再重新打包。'
    exit 1
  }
}
if (Test-Path $stage) { Write-Output ('[PROBLEM] stage 目录清理后仍然存在: ' + $stage); exit 1 }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
robocopy $p $stage /E /NFL /NDL /NJH /NJS /XD $exclAbs /XF $peFiles | Out-Null   # peFiles = 清单文件段 + 历史字面量(M-20260911-46: 之前只用了清单的目录段)
robocopy (Join-Path $p 'node_modules') (Join-Path $stage 'node_modules') /E /NFL /NDL /NJH /NJS | Out-Null
Copy-Item (Join-Path $p 'config.default.json') (Join-Path $stage 'config.json') -Force
Scrub-Secrets (Join-Path $stage 'config.json')
# 彩蛋事件表注入(M-20260911-50): 仓库是公开的, "什么时候播什么"只放在本地 assets\videos\events.json(gitignore),
# 打包时注入包内 config.json —— 只注入自包含版(Lite 连视频都不带, 注入也没用)
# 素材来源登记(2026-09-27): 只有 docs/ASSET-PROVENANCE.json 里登记齐全、且 distribution 不是 local-only 的素材才随包。
# 这份 $approved 同时供"事件注入过滤"(下面)与"素材闸"(第 2.5 步)使用 —— 一处判定, 两处生效。
$approved = @{}
try {
  $prov = (Get-Content (Join-Path $p 'docs\ASSET-PROVENANCE.json') -Raw -Encoding UTF8) | ConvertFrom-Json
  foreach ($a in @($prov.assets)) {
    if ($a.file -and $a.source -and $a.license -and $a.confirmedBy -and ([string]$a.distribution).ToLower() -ne 'local-only') { $approved[[string]$a.file] = $true }
  }
} catch { Write-Output ('[WARN] 读取 ASSET-PROVENANCE.json 失败(按"全部未登记"处理): ' + $_.Exception.Message) }
$eggEv = Join-Path $p 'assets\videos\events.json'
if (Test-Path $eggEv) {
  try {
    $evObj = (Get-Content $eggEv -Raw -Encoding UTF8) | ConvertFrom-Json
    $evArr = @($evObj.specialEvents)
    # 只注入"素材确实随包"的事件(2026-09-27): 否则包里会留下指向不存在视频的事件(素材闸把视频移除后就是这种状态)。
    $evKept = @($evArr | Where-Object { $n = Split-Path ([string]$_.video) -Leaf; $n -and $approved.ContainsKey($n) })
    if ($evKept.Count -ne $evArr.Count) { Write-Output ('[WARN] 彩蛋事件表 ' + $evArr.Count + ' 条里有 ' + ($evArr.Count - $evKept.Count) + ' 条指向未随包的素材, 已跳过注入') }
    $evArr = $evKept
    if ($evArr.Count -gt 0) {
      $cfgSc = Join-Path $stage 'config.json'
      $cfgObj = (Get-Content $cfgSc -Raw -Encoding UTF8) | ConvertFrom-Json
      $cfgObj | Add-Member -NotePropertyName specialEvents -NotePropertyValue $evArr -Force
      [System.IO.File]::WriteAllText($cfgSc, ($cfgObj | ConvertTo-Json -Depth 8), (New-Object System.Text.UTF8Encoding($false)))
      Write-Output ('egg events injected: ' + $evArr.Count + ' -> ' + $eggN + ' video(s)')
    }
  } catch { Write-Output ('[WARN] 彩蛋事件表注入失败: ' + $_.Exception.Message) }
}
Copy-OfficialPlugins $stage
      # BUILD-INFO(M-20260911-37): 包内记录构建来源; 让"审计后又改代码/重新打包"的时序漂移可被发现
      $gitHead = ''
      try { $gitHead = (git rev-parse HEAD).Trim() } catch {}
      $bi = [ordered]@{ version = $ver; commit = $gitHead; builtAt = (Get-Date).ToString('s'); kind = 'self-contained' }
      [System.IO.File]::WriteAllText((Join-Path $stage 'BUILD-INFO.json'), ($bi | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
Prune-Docs $stage
Check-Stage $stage
# 彩蛋素材只在开发机本地(gitignore): 干净克隆上打出来的包没有视频, 必须让这件事在日志里看得见(M-20260911-50)
# 素材来源登记(2026-09-27 新增): 只有 docs/ASSET-PROVENANCE.json 里 source/license/confirmedBy 三项都填了的素材才随包出厂。
# 规则来源: docs/THIRD-PARTY.md §5 规则 3 —— "来源说不清的不进包"; 在此之前彩蛋视频的来源一直是未知状态。
$eggDir = Join-Path $p 'assets\videos'
$stageEgg = Join-Path $stage 'assets\videos'
if (Test-Path $stageEgg) {
  foreach ($f in @(Get-ChildItem $stageEgg -File -ErrorAction SilentlyContinue)) {
    if ($f.Extension -ne '.mp4' -and $f.Extension -ne '.webm') { continue }
    if (-not $approved.ContainsKey($f.Name)) {
      Remove-Item $f.FullName -Force -ErrorAction SilentlyContinue
      Write-Output ('[WARN] 素材未登记(或标为 local-only), 已从包中移除: ' + $f.Name + ' —— 要随包就在 docs/ASSET-PROVENANCE.json 里填齐 source/license/confirmedBy 并把 distribution 写成 package')
    }
  }
}
$eggN = 0
if (Test-Path $eggDir) { $eggN = @(Get-ChildItem $eggDir -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -eq '.mp4' -or $_.Extension -eq '.webm' }).Count }   # -Include 不带 -Recurse 恒为空(实测), 会打出"素材为空"的假日志
if ($eggN -gt 0) { Write-Output ('egg assets: ' + $eggN + ' video(s) -> self-contained package') }
else { Write-Output '[WARN] assets\videos 为空: 本次自包含包不含启动彩蛋视频(素材只在开发机本地, M-20260911-50)' }
Write-Output '==== 3. zip self-contained (big, wait) ===='
$zipSc = Join-Path $pubDir ('VRCLiveBoard-Desktop-SelfContained-v' + $ver + '.zip')
New-VrcbZip $stage $zipSc
Write-Output ('made: ' + $zipSc + ' (' + [math]::Round((Get-Item $zipSc).Length / 1MB) + ' MB)')
$manNameSc = (-join @([char]0x4F7F,[char]0x7528,[char]0x8BF4,[char]0x660E)) + '.txt'  # 使用说明.txt
$namesSc = Get-ZipNames $zipSc
if (-not ($namesSc -contains $manNameSc)) { Write-Output '[PROBLEM] self-contained zip 中文文件名编码异常'; exit 1 }
if ($namesSc | Where-Object { $_ -like '*.bak' }) { Write-Output '[PROBLEM] self-contained zip 混入 .bak 备份文件'; exit 1 }
Write-Output 'utf8 name check: OK / no .bak: OK'

if (-not $SkipLight) {
  Write-Output '==== 4. stage lite (requires Node) ===='
  $stageL = Join-Path $dist ('stage-light-' + $ver)
  Remove-Item $stageL -Recurse -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $stageL | Out-Null
  # Lite 包不含启动彩蛋视频(M-20260911-50): 素材是给自包含版的"惊喜", Lite 只有 ~8MB, 塞一个 8MB 视频就翻倍;
  # 这里用只对 lite 生效的附加 /XD, 不动两份包共用的排除清单
  $liteXd = $exclAbs + @((Join-Path $p 'assets\videos'))
  robocopy $p $stageL /E /NFL /NDL /NJH /NJS /XD $liteXd /XF $peFiles | Out-Null
  Copy-Item (Join-Path $p 'config.default.json') (Join-Path $stageL 'config.json') -Force
  Scrub-Secrets (Join-Path $stageL 'config.json')
  Copy-OfficialPlugins $stageL
      # BUILD-INFO(M-20260911-37): 包内记录构建来源; 让"审计后又改代码/重新打包"的时序漂移可被发现
      $gitHead = ''
      try { $gitHead = (git rev-parse HEAD).Trim() } catch {}
      $bi = [ordered]@{ version = $ver; commit = $gitHead; builtAt = (Get-Date).ToString('s'); kind = 'lite' }
      [System.IO.File]::WriteAllText((Join-Path $stageL 'BUILD-INFO.json'), ($bi | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
  Prune-Docs $stageL
  Check-Stage $stageL
  Write-Output '==== 5. zip lite ===='
  $zipL = Join-Path $pubDir ('VRCLiveBoard-Lite-RequiresNode-v' + $ver + '.zip')
  New-VrcbZip $stageL $zipL
  Write-Output ('made: ' + $zipL + ' (' + [math]::Round((Get-Item $zipL).Length / 1MB) + ' MB)')
  $namesL = Get-ZipNames $zipL
  $chk = $namesL | Where-Object { $_ -like '*friend-welcome*vendor*dist*cpexcel.js*' }
  if (-not $chk) { Write-Output '[PROBLEM] lite zip 缺少 vendor\dist\cpexcel.js (Excel 导入会炸)'; exit 1 }
  Write-Output 'vendor check: cpexcel.js in zip OK'
  $chkH = $namesL | Where-Object { $_ -like ('*' + $humphrey + '*') }
  if ($chkH) { Write-Output '[PROBLEM] lite zip 混入了汉弗莱版说明(内测群玩笑文件, 不得进包)'; exit 1 }
  $chkP = $namesL | Where-Object { $_ -like ('*' + $promoScript + '*') }
  if ($chkP) { Write-Output '[PROBLEM] lite zip 混入了宣传片剧本(内部素材, 不得进包)'; exit 1 }
  Write-Output 'internal-files check: excluded OK'
  $manName = (-join @([char]0x4F7F,[char]0x7528,[char]0x8BF4,[char]0x660E)) + '.txt'  # 使用说明.txt
  if (-not ($namesL -contains $manName)) { Write-Output '[PROBLEM] lite zip 中文文件名编码异常(缺 使用说明.txt)'; exit 1 }
  if ($namesL | Where-Object { $_ -like '*.bak' }) { Write-Output '[PROBLEM] lite zip 混入 .bak 备份文件'; exit 1 }
  Write-Output 'utf8 name check: OK / no .bak: OK'
}
Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
if (-not $SkipLight) { Remove-Item $stageL -Recurse -Force -ErrorAction SilentlyContinue }
# 打完包立刻自审(M-20260911-37): 以前只有 release-audit 审计"已经躺在 dist 里的"包, 存在"审计 PASS -> 又改代码 -> 重新打包"的时序漏洞
$zipsToAudit = @($zipSc)
if (-not $SkipLight) { $zipsToAudit += $zipL }
node scripts\checks\pack-audit.js @zipsToAudit
if ($LASTEXITCODE -ne 0) { Write-Output '[PROBLEM] 发布包自审未通过(scripts\checks\pack-audit.js)'; exit 1 }
Write-Output 'pack-audit: OK (刚打的两个包已自审)'
Write-Output '==== done ===='
