# Record Room: reads what Windows says is playing (the same info as the volume pop-up)
# from Spotify, Apple Music, iTunes or a browser, and prints one JSON line whenever it changes.
# Commands on stdin (one per line): play, pause, toggle, next, prev.
# It only reads the now-playing info and presses media keys for the app; it has no network access.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Op($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  [void]$task.Wait(5000)
  if (-not $task.IsCompleted) { return $null }
  return $task.Result
}

$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))
$T = 'Windows.Media.Control.GlobalSystemMediaTransportControlsSession'
$mgr = Wait-Op ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Type]"${T}Manager")

function Get-Score($s) {
  $id = "$($s.SourceAppUserModelId)"
  $score = 0
  if ($s.GetPlaybackInfo().PlaybackStatus -eq 'Playing') { $score += 10 }
  if ($id -match 'Spotify|AppleMusic|iTunes') { $score += 5 }
  return $score
}

function Get-Art($props) {
  try {
    if (-not $props.Thumbnail) { return '' }
    $stream = Wait-Op ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    if (-not $stream) { return '' }
    # PowerShell will not pass the WinRT stream to AsStreamForRead directly; reflection does the interface cast.
    $net = $asStream.Invoke($null, @($stream))
    $ms = New-Object System.IO.MemoryStream
    $net.CopyTo($ms); $net.Dispose()
    return [Convert]::ToBase64String($ms.ToArray())
  } catch { return '' }
}

# [Console]::In.ReadLineAsync() blocks in Windows PowerShell 5.1; a StreamReader over the raw stream does not.
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$pending = $stdin.ReadLineAsync()
$lastKey = ''; $lastTrack = ''; $art = ''; $lastSent = [DateTime]::MinValue
$trackSince = [DateTime]::UtcNow; $artRead = [DateTime]::MinValue

while ($true) {
  $cmd = $null
  if ($pending.IsCompleted) {
    $cmd = $pending.Result
    if ($null -eq $cmd) { break }   # the bridge closed stdin: stop
    $pending = $stdin.ReadLineAsync()
  }
  try {
    $sessions = @($mgr.GetSessions())
    $s = $sessions | Sort-Object { - (Get-Score $_) } | Select-Object -First 1
    if ($cmd -and $s) {
      switch ($cmd.Trim()) {
        'play'   { [void](Wait-Op ($s.TryPlayAsync()) ([bool])) }
        'pause'  { [void](Wait-Op ($s.TryPauseAsync()) ([bool])) }
        'toggle' { [void](Wait-Op ($s.TryTogglePlayPauseAsync()) ([bool])) }
        'next'   { [void](Wait-Op ($s.TrySkipNextAsync()) ([bool])) }
        'prev'   { [void](Wait-Op ($s.TrySkipPreviousAsync()) ([bool])) }
      }
    }
    if (-not $s) {
      $out = @{ ok = $true; none = $true }
    } else {
      $props = Wait-Op ($s.TryGetMediaPropertiesAsync()) ([Type]"${T}MediaProperties")
      $tl = $s.GetTimelineProperties()
      $pb = $s.GetPlaybackInfo()
      $track = "$($s.SourceAppUserModelId)|$($props.Title)|$($props.Artist)|$($props.AlbumTitle)"
      # Apple Music changes the title a moment before the cover, so a cover read at the change can be the
      # previous song's. Read it again every 1.5 s for the first 12 s of a song, then every 20 s.
      $utc = [DateTime]::UtcNow
      if ($track -ne $lastTrack) { $lastTrack = $track; $trackSince = $utc; $artRead = [DateTime]::MinValue }
      $sinceArt = ($utc - $artRead).TotalSeconds
      if ($sinceArt -ge 20 -or (($utc - $trackSince).TotalSeconds -lt 12 -and $sinceArt -ge 1.5)) { $art = Get-Art $props; $artRead = $utc }
      $out = [ordered]@{
        ok = $true
        app = "$($s.SourceAppUserModelId)"
        title = "$($props.Title)"
        artist = "$($props.Artist)"
        album = "$($props.AlbumTitle)"
        albumArtist = "$($props.AlbumArtist)"
        status = "$($pb.PlaybackStatus)"
        posMs = [math]::Round($tl.Position.TotalMilliseconds)
        startMs = [math]::Round($tl.StartTime.TotalMilliseconds)
        endMs = [math]::Round($tl.EndTime.TotalMilliseconds)
        updatedAt = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
        sessions = $sessions.Count
        art = $art
      }
    }
    $key = ($out | ConvertTo-Json -Compress -Depth 3)
    $now = [DateTime]::UtcNow
    if ($key -ne $lastKey -or ($now - $lastSent).TotalSeconds -ge 5) {
      [Console]::Out.WriteLine($key); [Console]::Out.Flush()
      $lastKey = $key; $lastSent = $now
    }
  } catch {
    [Console]::Out.WriteLine((@{ ok = $false; error = "$($_.Exception.Message)" } | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
  }
  Start-Sleep -Milliseconds 400
}
