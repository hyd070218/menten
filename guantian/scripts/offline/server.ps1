# 观天·浑天仪 本地服务。仅用 Windows 自带的 PowerShell 与 .NET，不安装任何东西，只监听本机。
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot 'site'
$mime = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript; charset=utf-8'; '.css'='text/css; charset=utf-8'; '.json'='application/json; charset=utf-8'; '.glb'='model/gltf-binary'; '.webp'='image/webp'; '.woff2'='font/woff2'; '.svg'='image/svg+xml'; '.bin'='application/octet-stream' }
$listener = $null; $port = 0
foreach ($p in 8437..8457) { try { $l = New-Object System.Net.HttpListener; $l.Prefixes.Add("http://localhost:$p/"); $l.Start(); $listener = $l; $port = $p; break } catch { } }
if (-not $listener) { Write-Host '没有可用端口，请关闭占用 8437-8457 端口的程序后重试。'; Read-Host '按回车退出'; exit 1 }
Write-Host ''; Write-Host "  观天 · 浑天仪 已启动： http://localhost:$port/"; Write-Host '  欣赏期间请保持本窗口开启；关闭窗口即退出。'; Write-Host ''
Start-Process "http://localhost:$port/"
$full = [IO.Path]::GetFullPath($root)
while ($listener.IsListening) {
  $c = $listener.GetContext(); $r = $c.Response
  try {
    $u = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath).TrimStart('/'); if ($u -eq '') { $u = 'index.html' }
    $f = [IO.Path]::GetFullPath((Join-Path $root $u))
    if ($f.StartsWith($full + [IO.Path]::DirectorySeparatorChar) -and [IO.File]::Exists($f)) {
      $e = [IO.Path]::GetExtension($f).ToLower(); if ($mime.ContainsKey($e)) { $r.ContentType = $mime[$e] }
      $s = [IO.File]::OpenRead($f); $r.ContentLength64 = $s.Length; $s.CopyTo($r.OutputStream); $s.Close()
    } else { $r.StatusCode = 404 }
  } catch { } finally { try { $r.Close() } catch { } }
}
