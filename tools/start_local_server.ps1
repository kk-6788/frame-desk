param([ValidateRange(1,65535)][int]$Port = 18923)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$prefix = "http://127.0.0.1:$Port/"
$mime = @{ '.html'='text/html'; '.css'='text/css'; '.js'='text/javascript' }
$allowed = @('index.html','styles.css','js/state.js','js/zip.js','js/video-engine.js',
    'js/canvas-annot.js','js/audio-waveform.js','js/exporters.js','js/app.js')
function Get-DeskResponse([string]$Method, [string]$Path) {
    $path = $Path.Split('?')[0].TrimStart('/')
    if (-not $path) { $path = 'index.html' }
    $reply = @{Status = 200; Type = 'text/plain'; Data = [byte[]]@()}
    if ($Method -notin 'GET','HEAD') { $reply.Status = 405 }
    elseif ($path -eq 'favicon.ico') { $reply.Status = 204 }
    elseif ($path -notin $allowed) { $reply.Status = 404 }
    else {
        $reply.Data = [IO.File]::ReadAllBytes((Join-Path $root $path))
        $reply.Type = $mime[[IO.Path]::GetExtension($path)] + '; charset=utf-8'
    }
    return $reply
}

# 某些受限 Windows 环境禁用 HTTP.sys。沿用同一份静态文件白名单。
function Start-LoopbackFallback {
    $tcp = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
    try {
        $tcp.Start()
        Write-Host "逐帧 Frame Desk  $prefix  （回环兼容模式，按 Ctrl+C 停止）"
        while ($true) {
            if (-not $tcp.Pending()) { Start-Sleep -Milliseconds 40; continue }
            $client = $tcp.AcceptTcpClient()
            try {
                $client.ReceiveTimeout = 2000
                $client.SendTimeout = 3000
                $stream = $client.GetStream()
                $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::ASCII)
                $line = $reader.ReadLine()
                if ($line -notmatch '^([A-Z]+) (/\S*) HTTP/1\.[01]$') { continue }
                $method = $Matches[1]
                $path = $Matches[2]
                $hostOK = $false
                for ($i = 0; $i -lt 100; $i++) {
                    $line = $reader.ReadLine()
                    if (-not $line) { break }
                    if ($line -eq "Host: 127.0.0.1:$Port") { $hostOK = $true }
                }
                if (-not $hostOK) { continue }
                $reply = Get-DeskResponse $method $path
                $status = @{200='OK';204='No Content';404='Not Found';405='Method Not Allowed'}
                $headers = @("HTTP/1.1 $($reply.Status) $($status[$reply.Status])", "Content-Type: $($reply.Type)",
                    "Content-Length: $($reply.Data.Length)", 'X-Content-Type-Options: nosniff',
                    'Cache-Control: no-store', 'Connection: close', '', '') -join "`r`n"
                $bytes = [Text.Encoding]::ASCII.GetBytes($headers)
                $stream.Write($bytes, 0, $bytes.Length)
                if ($method -eq 'GET') { $stream.Write($reply.Data, 0, $reply.Data.Length) }
            } catch [IO.IOException] {
                Write-Verbose '浏览器已断开连接'
            } finally { $client.Close() }
        }
    } finally { $tcp.Stop() }
}
if (-not [Net.HttpListener]::IsSupported) { Start-LoopbackFallback; return }
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)
try {
    try { $listener.Start() }
    catch [Net.HttpListenerException] {
        if ($_.Exception.NativeErrorCode -ne 5) { throw }
        Start-LoopbackFallback
        return
    }
    Write-Host "逐帧 Frame Desk  $prefix  （按 Ctrl+C 停止）"
    while ($listener.IsListening) {
        $task = $listener.GetContextAsync()
        while (-not $task.Wait(250)) { }
        $context = $task.Result
        $request = $context.Request
        $response = $context.Response
        try {
            $reply = Get-DeskResponse $request.HttpMethod $request.Url.AbsolutePath
            $response.StatusCode = $reply.Status
            $bytes = $reply.Data
            $response.ContentType = $reply.Type
            $response.Headers['Cache-Control'] = 'no-store'
            $response.Headers['X-Content-Type-Options'] = 'nosniff'
            $response.ContentLength64 = $bytes.Length
            if ($request.HttpMethod -eq 'GET') { $response.OutputStream.Write($bytes,0,$bytes.Length) }
        } catch [System.Net.HttpListenerException] {
            Write-Verbose '浏览器已断开连接'
        } finally { $response.Close() }
    }
} finally { $listener.Close() }
