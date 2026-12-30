param(
    [Parameter(Mandatory = $true)][string]$InputPath,
    [string]$OutputPath = '',
    [int]$Fps = 30,
    [int]$Crf = 18,
    [switch]$AllIntra
)
$ErrorActionPreference = 'Stop'

function Read-VideoStream([string]$Path) {
    $raw = & ffprobe -v error -select_streams v:0 -show_entries 'stream=r_frame_rate,avg_frame_rate,codec_name,width,height,nb_frames,duration' -of json $Path
    if ($LASTEXITCODE -ne 0) { throw "ffprobe 读取失败，退出码 $LASTEXITCODE" }
    $info = ($raw -join [Environment]::NewLine) | ConvertFrom-Json
    if (-not $info.streams) { throw '文件中没有视频流。' }
    return $info.streams[0]
}

try {
    if (-not (Test-Path -LiteralPath $InputPath -PathType Leaf)) { throw "找不到输入文件 $InputPath" }
    foreach ($tool in 'ffmpeg','ffprobe') {
        if (-not (Get-Command $tool -CommandType Application -ErrorAction SilentlyContinue)) {
            throw "找不到 $tool，请先确认本机 FFmpeg 的 bin 目录在 PATH 中。"
        }
    }
    if ($Fps -lt 1 -or $Crf -lt 0 -or $Crf -gt 51) { throw 'Fps 需为正整数，Crf 范围为 0 至 51。' }
    $source = Get-Item -LiteralPath $InputPath
    $InputPath = $source.FullName
    if ([string]::IsNullOrWhiteSpace($OutputPath)) {
        $base = Join-Path $source.DirectoryName ($source.BaseName + "_cfr$Fps")
        $OutputPath = $base + '.mp4'
        if (Test-Path -LiteralPath $OutputPath) {
            $OutputPath = $base + '_' + (Get-Date -Format yyyyMMdd-HHmmss-fff) + '.mp4'
        }
    }
    $OutputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
    if (Test-Path -LiteralPath $OutputPath) { throw "输出已存在，请另选文件名。$OutputPath" }
    if ([IO.Path]::GetExtension($OutputPath) -ne '.mp4') { throw '输出路径须为 .mp4 文件。' }
    $src = Read-VideoStream $InputPath
    Write-Host ("源视频 {0} {1}x{2}  r_frame_rate={3}  avg_frame_rate={4}" -f $src.codec_name,$src.width,$src.height,$src.r_frame_rate,$src.avg_frame_rate)
    $gop = $Fps
    if ($AllIntra) { $gop = 1 }
    # 仅覆盖本进程以独占新建方式保留的空文件。
    $reservation = [IO.File]::Open($OutputPath, [IO.FileMode]::CreateNew)
    $reservation.Dispose()
    & ffmpeg -hide_banner -loglevel error -y -i $InputPath -fps_mode cfr -r $Fps -c:v libx264 -pix_fmt yuv420p -profile:v high -crf $Crf -g $gop -bf 0 -movflags +faststart -c:a aac -ar 48000 -ac 2 -b:a 192k $OutputPath
    if ($LASTEXITCODE -ne 0) { throw "代理转码失败，ffmpeg 退出码 $LASTEXITCODE" }
    $out = Read-VideoStream $OutputPath
    if ($out.codec_name -ne 'h264' -or $out.r_frame_rate -ne "$Fps/1" -or $out.avg_frame_rate -ne "$Fps/1" -or [long]$out.nb_frames -le 0 -or [double]$out.duration -le 0) {
        throw '输出的编码、帧率、总帧数或时长不符合预期。'
    }
    Write-Host ("验收通过  nb_frames={0}  r_frame_rate={1}  avg_frame_rate={2}  duration={3}s" -f $out.nb_frames,$out.r_frame_rate,$out.avg_frame_rate,$out.duration) -ForegroundColor Green
    Write-Host $OutputPath
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
