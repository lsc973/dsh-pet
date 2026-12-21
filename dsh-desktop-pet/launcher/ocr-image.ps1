# Windows 自带的 OCR 引擎（Windows.Media.Ocr）：离线可用。
# 注意：必须用 Windows PowerShell 5.1 运行（powershell.exe），pwsh 7 里没有 WinRT 投影。
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$Language = 'zh-Hans-CN',
  [int]$Scale = 3
)

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing

# 先引用 WinRT 类型，后面才能用 `[Type]::Method`。
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType = WindowsRuntime]

# WinRT 的 IAsyncOperation`1 转同步结果。
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await-WinRT($winRtTask, $resultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($resultType)
  $netTask = $asTask.Invoke($null, @($winRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

$upscaleCode = @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
public static class OcrUpscale {
  public static string ScaleToPng(string path, int factor) {
    using (var src = Image.FromFile(path))
    using (var dst = new Bitmap(src.Width * factor, src.Height * factor, PixelFormat.Format32bppArgb))
    using (var g = Graphics.FromImage(dst)) {
      g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
      g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
      g.DrawImage(src, 0, 0, dst.Width, dst.Height);
      using (var ms = new System.IO.MemoryStream()) {
        dst.Save(ms, ImageFormat.Png);
        return Convert.ToBase64String(ms.ToArray());
      }
    }
  }
}
'@
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition $upscaleCode

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language $Language))
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $engine) { Write-Error 'no OCR engine available'; exit 2 }
Write-Output ("engine language: " + $engine.RecognizerLanguage.LanguageTag)

$base64 = [OcrUpscale]::ScaleToPng($Path, $Scale)
$stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$writer = New-Object Windows.Storage.Streams.DataWriter $stream
$writer.WriteBytes([Convert]::FromBase64String($base64))
$store = $writer.StoreAsync()
[System.WindowsRuntimeSystemExtensions]::AsTask($store).Wait(-1) | Out-Null
$null = $writer.DetachStream()
$stream.Seek(0)

$decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result = Await-WinRT ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

Write-Output ("lines: " + $result.Lines.Count)
foreach ($line in $result.Lines) {
  $text = ($line.Words | ForEach-Object { $_.Text }) -join ' '
  Write-Output ("  " + $text)
}
