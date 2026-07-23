[CmdletBinding()]
param(
  [string]$BaseUrl = "http://115.159.212.190",
  [ValidateRange(1, 50)]
  [int]$Runs = 7,
  [string]$OutputPath = "output/perf/api-performance.json"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Net.Http
$base = $BaseUrl.TrimEnd("/")
$targets = @(
  @{ name = "health"; path = "/api/health" },
  @{ name = "home"; path = "/api/catalog/home" },
  @{ name = "search-qianxiang"; path = "/api/catalog/list?keyword=%E5%8D%83%E9%A6%99" },
  @{ name = "detail-qianxiang"; path = "/api/catalog/detail/143603?providerId=seed-provider-0" }
)

function Get-Summary([double[]]$Samples) {
  $sorted = @($Samples | Sort-Object)
  $count = $sorted.Count
  $middle = [math]::Floor(($count - 1) / 2)
  $median = if ($count % 2) {
    $sorted[$middle]
  } else {
    ($sorted[$middle] + $sorted[$middle + 1]) / 2
  }
  $p95Index = [math]::Min($count - 1, [math]::Ceiling($count * 0.95) - 1)
  [PSCustomObject]@{
    minMs = [math]::Round($sorted[0], 1)
    medianMs = [math]::Round($median, 1)
    p95Ms = [math]::Round($sorted[$p95Index], 1)
    maxMs = [math]::Round($sorted[$count - 1], 1)
    meanMs = [math]::Round((($Samples | Measure-Object -Average).Average), 1)
  }
}

$client = [System.Net.Http.HttpClient]::new()
$client.Timeout = [TimeSpan]::FromSeconds(20)

try {
  $measurements = foreach ($target in $targets) {
    $samples = @()
    $statuses = @()
    foreach ($run in 1..$Runs) {
      $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
      try {
        $response = $client.GetAsync("$base$($target.path)").GetAwaiter().GetResult()
        $null = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
        $statuses += [int]$response.StatusCode
        $samples += $stopwatch.Elapsed.TotalMilliseconds
      } finally {
        $stopwatch.Stop()
      }
    }
    [PSCustomObject]@{
      name = $target.name
      path = $target.path
      statusCodes = $statuses
      samplesMs = @($samples | ForEach-Object { [math]::Round($_, 1) })
      summary = Get-Summary $samples
    }
  }

  $result = [PSCustomObject]@{
    capturedAtUtc = [DateTime]::UtcNow.ToString("o")
    baseUrl = $base
    runsPerEndpoint = $Runs
    measurements = $measurements
  }
  $directory = Split-Path -Parent $OutputPath
  if ($directory) {
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
  }
  $result | ConvertTo-Json -Depth 8 | Set-Content -Encoding UTF8 $OutputPath
  $result | ConvertTo-Json -Depth 8
} finally {
  $client.Dispose()
}
