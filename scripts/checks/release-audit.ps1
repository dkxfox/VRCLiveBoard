# 发布前审计(流程 3 的一键入口): 全部门禁 + 安全扫描 + 包审计 + 授权链沙箱 + 校验和清单
# 产出: dist\公开版\SHA256SUMS-v<版本>.txt 与 审计报告-AUDIT-<时间>.txt
# 用法: powershell -File scripts\checks\release-audit.ps1 [-SkipSmoke] [-NoSelftest] [-SkipPackAccept]
param(
  [switch]$SkipSmoke,
  [switch]$NoSelftest,
  [switch]$SkipPackAccept
)
$proj = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $proj
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$ver = (Get-Content (Join-Path $proj 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$report = Join-Path $proj ('审计报告-AUDIT-' + $stamp + '.txt')
$log = [System.Collections.ArrayList]@()
function Log($line) { [void]$log.Add($line); Write-Output $line }
$exit = 0

Log ('==== VRCLiveBoard v' + $ver + ' 发布前审计 ' + $stamp + ' ====')
Log ''

function RunStep($name, $block) {
  Log ('---- 步骤: ' + $name + ' ----')
  $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $before = $script:exit
  $out = & $block 2>&1 | Out-String
  $code = $LASTEXITCODE
  $ErrorActionPreference = $prevEap
  Log $out.Trim()
  # 步骤判定 = 子进程退出码 **或** 块内主动标记的失败(2026-09-27 修): 以前块内 `$script:exit=1` 后若最后一条命令退出码为 0,
  # 报告会写"步骤结果: PASS"而结论却是 AUDIT FAIL —— 报告自相矛盾(实测: BUILD-INFO 漂移那次)。
  $bad = ($code -ne 0) -or ($script:exit -ne $before)
  Log ('步骤结果 ' + $name + ': ' + $(if ($bad) { 'FAIL' } else { 'PASS' }))
  if ($bad) { $script:exit = 1 }
  Log ''
}

# 0a. 打包脚本自身健康(2026-09-11 审计 H1): make-dist 是"什么能出厂"的唯一执行者 —— 它一旦丢 BOM 或解析失败,
#     中文排除项(秘密开发*/旧版控制台/测试素材)会静默失效, 而脚本仍会打印 integrity OK。
RunStep '0a. 打包脚本自身检查(BOM + PS5.1 解析)' { node scripts\checks\pack-script-check.js }

# 0. 检查器自测(审计之前先审审计器)
if (-not $NoSelftest) {
  RunStep '0. 门禁有效性自测(红队夹具)' { powershell -NoProfile -ExecutionPolicy Bypass -File scripts\checks\gate-selftest.ps1 }
} else { Log '[skipped] 0. 门禁自测(-NoSelftest)'; Log '' }

# 1. 机密扫描(工作区 + git 历史)
RunStep '1. 机密扫描(工作区 + git 历史)' { node scripts\checks\secret-scan.js }

# 2. 攻击面基线
RunStep '2. 攻击面基线比对' { node scripts\checks\surface-scan.js }

# 3. 授权体系状态(仅开发者机; 非开发者机自动跳过; 只输出投影信息, 不打印口令)
RunStep '3. 授权体系状态(登记表/锚点/盐/mini-template)' { node scripts\checks\auth-state-check.js }

# 4. 依赖与产物完整性 + npm audit
RunStep '4. 依赖审计(npm audit + 产物哈希)' { node scripts\checks\dep-audit.js }

# 5. 常规门禁
RunStep '5. 常规门禁(语法/编码/版本/i18n/HTML/插件/配置)' { powershell -NoProfile -ExecutionPolicy Bypass -File scripts\checks\run-gates.ps1 -AllowDirty }

# 6. 隔离冒烟
if (-not $SkipSmoke) {
  RunStep '6. 隔离冒烟(端口 19260)' { powershell -NoProfile -ExecutionPolicy Bypass -File scripts\checks\smoke.ps1 -Port 19260 }
} else { Log '[skipped] 6. 冒烟(-SkipSmoke)'; Log '' }

# 6b. 产物级验收(M-20260911-52): 前面所有步骤验的都是"工作树", 而用户拿到的是 zip —— 解包后真跑一遍。
#     打包规则(彩蛋素材只进自包含包)与"包内事件/素材一致性"由 backend-flow 的 ⑩ 段断言, 这里只负责把包装进去跑。
if (-not $SkipPackAccept -and -not $SkipSmoke) {
  RunStep '6b. 产物级验收(发布包解包后跑冒烟 + 包内一致性)' {
    $pub = Join-Path $proj 'dist\公开版'
    $lite = @(Get-ChildItem $pub -Filter ('*Lite*v' + $ver + '.zip') -ErrorAction SilentlyContinue)[0]
    $sc = @(Get-ChildItem $pub -Filter ('*SelfContained*v' + $ver + '.zip') -ErrorAction SilentlyContinue)[0]
    $bad = 0
    if (-not $lite -or -not $sc) { Log 'FAIL dist\公开版 缺少本版 Lite / 自包含包(先跑 make-dist)'; $bad = 1 }
    else {
      foreach ($t in @(@{ z = $lite; port = 19262 }, @{ z = $sc; port = 19264 })) {
        Log ('---- 解包验收: ' + $t.z.Name + ' (:' + $t.port + ') ----')
        powershell -NoProfile -ExecutionPolicy Bypass -File scripts\checks\smoke.ps1 -Zip $t.z.FullName -Port $t.port -Flow
        if ($LASTEXITCODE -ne 0) { Log ('FAIL 产物级验收未通过: ' + $t.z.Name); $bad = 1 } else { Log ('OK   产物级验收通过: ' + $t.z.Name) }
      }
    }
    cmd /c exit $bad
  }
} else { Log '[skipped] 6b. 产物级验收'; Log '' }

# 7. 发布包审计 + SHA256 清单
RunStep '7. 发布包审计 + SHA256 清单' {
  $pub = Join-Path $proj 'dist\公开版'
  $zips = @(Get-ChildItem $pub -Filter ('*v' + $ver + '.zip') | ForEach-Object { $_.FullName })
  if ($zips.Count -eq 0) { Log 'FAIL dist\公开版 没有当前版本号的 zip(先跑 make-dist)'; $script:exit = 1; return }
  # 新鲜度(M-20260911-37): 包比源码旧 = 有人改完代码没重新打包 —— 以前审计发现不了这类漂移, 报告还会被 exit 跳过
  $srcDirs = @((Join-Path $proj 'src'), (Join-Path $proj 'electron'), (Join-Path $proj 'plugins'))
  $newest = Get-ChildItem $srcDirs -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\(node_modules|vendor|dist)\\' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  $zipTime = (Get-Item $zips[0]).LastWriteTime
  if ($newest -and $newest.LastWriteTime -gt $zipTime) { Log ('FAIL 包比源码旧: ' + (Split-Path $newest.FullName -Leaf) + ' (' + $newest.LastWriteTime + ') 晚于 zip (' + $zipTime + ') -> 先重新跑 make-dist'); $script:exit = 1; return }
  node scripts\checks\pack-audit.js $zips
  # 包与提交绑定(M-20260911-39): BUILD-INFO.commit 必须等于 HEAD, 否则说明包是从旧代码打的
  $head = ''
  try { $head = (git rev-parse HEAD).Trim() } catch {}
  $biZip = $zips | Select-Object -First 1
  $biTxt = ''
  try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $z = [System.IO.Compression.ZipFile]::OpenRead($biZip)
    try {
      $entry = $z.GetEntry('BUILD-INFO.json')
      if ($entry) { $sr = New-Object System.IO.StreamReader($entry.Open()); $biTxt = $sr.ReadToEnd(); $sr.Dispose() }
    } finally { $z.Dispose() }
  } catch { Log ('WARN 读取 BUILD-INFO 失败: ' + $_.Exception.Message) }
  if (-not $biTxt) { Log 'WARN 包内没有 BUILD-INFO.json(旧包或未用新版 make-dist 构建)' }
  else {
    $bi = $biTxt | ConvertFrom-Json
    if ($head -and $bi.commit -and ($bi.commit -ne $head)) {
      # 打包后只允许"文档追记"(M-20260911-52 实测痛点): 否则每次审计后写记录, 重跑审计就会红 —— 而包里的代码并没变。
      # 判定: 差集里的文件必须全部在 docs/ 下; 任何 src/electron/plugins/scripts/配置 的改动仍然算漂移。
      $diff = @()
      try { $diff = @(git diff --name-only ($bi.commit + '..HEAD') 2>$null | Where-Object { $_ }) } catch {}
      $nonDoc = @($diff | Where-Object { $_ -notlike 'docs/*' })
      if ($diff.Count -gt 0 -and $nonDoc.Count -eq 0) {
        Log ('包与提交绑定: 包装于 ' + $bi.commit.Substring(0,7) + ', 其后仅有文档追记(' + $diff.Count + ' 个 docs/ 文件) -> 视为绑定有效')
      } else {
        Log ('FAIL 包内 BUILD-INFO.commit(' + $bi.commit.Substring(0,7) + ') 与当前 HEAD(' + $head.Substring(0,7) + ') 不一致, 且差异不止文档(' + $nonDoc.Count + ' 个非 docs 文件) -> 用当前代码重打一次包')
        $script:exit = 1
      }
    }
  }
  # 插件更新包也要过一遍禁入名单/机密/文件名编码(M-20260911-39)
  $plugDir = Join-Path $proj 'dist\插件更新包'
  $plugZips = @(Get-ChildItem $plugDir -Filter '*.zip' -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
  if ($plugZips.Count) { node scripts\checks\pack-audit.js --plugin-pack @plugZips; if ($LASTEXITCODE -ne 0) { Log 'FAIL 插件更新包审计未通过'; $script:exit = 1 } else { Log ('插件更新包审计通过(' + $plugZips.Count + ' 个)') } }
  else { Log 'WARN 没有找到插件更新包(dist\插件更新包\*.zip)' }
  # 市场目录当前引用的包也要能安全解压: 中文文件名带 UTF-8 标志、无禁入文件/机密
  $miPath = Join-Path $proj 'market\index.json'
  if (Test-Path $miPath) {
    $mi = Get-Content $miPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $marketZips = @($mi.items | ForEach-Object { $zipName = [string]$_.url -replace '^.*/', ''; Join-Path (Join-Path $proj 'market\packages') $zipName } | Where-Object { Test-Path -LiteralPath $_ })
    if ($marketZips.Count) {
      node scripts\checks\pack-audit.js --plugin-pack @marketZips
      if ($LASTEXITCODE -ne 0) { Log 'FAIL 市场目录包审计未通过'; $script:exit = 1 } else { Log ('市场目录包审计通过(' + $marketZips.Count + ' 个)') }
    } else { Log 'WARN 市场目录没有可审计的当前包' }
  }
  # 发布后追记检查(2026-09-27 增补, WARN 不阻塞): docs/RELEASE-ASSETS.json 必须有本版条目 —— 客户端从它读校验和;
  # 1.4.4 发布时漏了这步(客户端只能看到 1.4.3), 所以这里留个可见提醒(追记发生在发布之后, 故不能是 FAIL)。
  try {
    $ra = Get-Content (Join-Path $proj 'docs\RELEASE-ASSETS.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not ($ra.versions.PSObject.Properties.Name -contains $ver)) { Log ('WARN docs/RELEASE-ASSETS.json 还没有 v' + $ver + ' 条目 —— 发布后记得追记(否则客户端显示不出校验值)') }
    else { Log ('RELEASE-ASSETS.json 已追记 v' + $ver) }
  } catch { Log ('WARN 读取 RELEASE-ASSETS.json 失败: ' + $_.Exception.Message) }
  $sums = Join-Path $pub ('SHA256SUMS-v' + $ver + '.txt')
  Get-FileHash $zips -Algorithm SHA256 | ForEach-Object { '{0}  {1}' -f $_.Hash.ToLower(), (Split-Path $_.Path -Leaf) } | Set-Content -Path $sums -Encoding ascii
  Log ('已生成校验和清单: ' + $sums)
}

# 8. git 同步
RunStep '8. git 同步状态' { node scripts\checks\git-sync-check.js }

Log '==================== 审计结论 ===================='
Log $(if ($exit -eq 0) { 'AUDIT PASS —— 可以发布' } else { 'AUDIT FAIL —— 修复所有 FAIL 后重跑' })
Log '=================================================='
[System.IO.File]::WriteAllText($report, ($log -join [Environment]::NewLine), (New-Object System.Text.UTF8Encoding($true)))
Log ('报告已写入: ' + $report)
exit $exit
