param(
  [Parameter(Mandatory = $true)][string]$Md,
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = 'Stop'
$lines = Get-Content -LiteralPath $Md -Encoding UTF8

$word = New-Object -ComObject Word.Application
$word.Visible = $false
$doc = $word.Documents.Add()
$doc.PageSetup.TopMargin = 72
$doc.PageSetup.BottomMargin = 72
$doc.PageSetup.LeftMargin = 76
$doc.PageSetup.RightMargin = 76

$sel = $word.Selection
$sel.Font.Name = '微软雅黑'
$sel.Font.NameFarEast = '微软雅黑'
$sel.Font.Size = 10.5

$text = [string]($lines[0] -replace '^#\s*', '')
$sel.Font.Size = 17
$sel.Font.Bold = $true
$sel.Font.Color = 6836196
[void]$sel.TypeText($text)
[void]$sel.TypeParagraph()
$sel.Font.Bold = $false
$sel.Font.Color = 0
$sel.Font.Size = 10.5

$i = 1
while ($i -lt $lines.Count) {
  $line = $lines[$i].TrimEnd()
  $text = [string]$line
  $i += 1

  if ($text -eq '' -or $text -eq '---') { continue }

  if ($text -match '^#\s+') {
    $body = [string]($text -replace '^#\s+', '')
    $sel.Font.Size = 15
    $sel.Font.Bold = $true
    $sel.Font.Color = 6836196
    [void]$sel.TypeText($body)
    [void]$sel.TypeParagraph()
    $sel.Font.Bold = $false
    $sel.Font.Color = 0
    $sel.Font.Size = 10.5
    continue
  }

  if ($text -match '^##\s+') {
    $body = [string]($text -replace '^##\s+', '')
    $sel.Font.Size = 13
    $sel.Font.Bold = $true
    $sel.Font.Color = 6836196
    $sel.ParagraphFormat.SpaceBefore = 12
    [void]$sel.TypeText($body)
    [void]$sel.TypeParagraph()
    $sel.Font.Bold = $false
    $sel.Font.Color = 0
    $sel.Font.Size = 10.5
    continue
  }

  if ($text -match '^\s*-\s+') {
    $body = [string]($text -replace '^\s*-\s+', '' -replace '\*\*', '' -replace '`', '')
    $sel.ParagraphFormat.LeftIndent = 20
    $sel.ParagraphFormat.FirstLineIndent = -14
    [void]$sel.TypeText([string]('· ' + $body))
    [void]$sel.TypeParagraph()
    $sel.ParagraphFormat.LeftIndent = 0
    $sel.ParagraphFormat.FirstLineIndent = 0
    continue
  }

  if ($text -match '^\s*\d+\.\s+') {
    $body = [string]($text -replace '\*\*', '' -replace '`', '')
    $sel.ParagraphFormat.LeftIndent = 20
    $sel.ParagraphFormat.FirstLineIndent = -20
    [void]$sel.TypeText($body)
    [void]$sel.TypeParagraph()
    $sel.ParagraphFormat.LeftIndent = 0
    $sel.ParagraphFormat.FirstLineIndent = 0
    continue
  }

  $body = [string]($text -replace '\*\*', '' -replace '`', '')
  [void]$sel.TypeText($body)
  [void]$sel.TypeParagraph()
}

if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Force }
$doc.SaveAs([ref]$Out, [ref]16)
$doc.Close()
$word.Quit()
'SAVED ' + $Out