<#
    build.ps1 —— 重新打包 JavdbFacets 插件，并生成 Stash 插件源用的 index.yml

    用法（在仓库根目录）：
        .\build.ps1                      # 从 Stash 的 plugins 目录拷贝并打包
        .\build.ps1 -From "D:\某处\JavdbFacets"

    做的事：
      1. 把 -From 目录的插件文件复制到 plugins\<id>\
      2. 压成 <id>.zip（zip 根目录就是插件文件，Stash 安装时会解到 plugins/<id>/）
      3. 按 Stash 官方 index.yml 格式重算 sha256、日期、版本
#>
param(
  [string]$From = "D:\6_Utility\Stash\plugins\JavdbFacets"
)

$ErrorActionPreference = "Stop"
$id  = "JavdbFacets"
$Out = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }

if (-not (Test-Path (Join-Path $From "$id.yml"))) {
  throw "找不到 $From\$id.yml，用 -From 指定插件目录"
}

$src = Join-Path $Out "plugins\$id"
New-Item -ItemType Directory -Force -Path $src | Out-Null
Copy-Item (Join-Path $From "*") $src -Recurse -Force

$yml  = Get-Content (Join-Path $src "$id.yml") -Raw -Encoding UTF8
$name = ([regex]::Match($yml, '(?m)^name:\s*(.+)$')).Groups[1].Value.Trim()
$desc = ([regex]::Match($yml, '(?m)^description:\s*(.+)$')).Groups[1].Value.Trim()
$ver  = ([regex]::Match($yml, '(?m)^version:\s*(.+)$')).Groups[1].Value.Trim()

$zip = Join-Path $Out "$id.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $src "*") -DestinationPath $zip -CompressionLevel Optimal

$sha  = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
$date = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")

$index = "- id: $id`n" +
         "  name: $name`n" +
         "  metadata:`n" +
         "    description: $desc`n" +
         "  version: $ver`n" +
         "  date: $date`n" +
         "  path: $id.zip`n" +
         "  sha256: $sha`n"

[IO.File]::WriteAllText((Join-Path $Out "index.yml"), $index, (New-Object Text.UTF8Encoding($false)))

Write-Host "版本   : $ver"
Write-Host "压缩包 : $zip ($([math]::Round((Get-Item $zip).Length/1KB,1)) KB)"
Write-Host "sha256 : $sha"
Write-Host "索引   : $(Join-Path $Out 'index.yml')"
