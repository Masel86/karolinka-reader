# Wandelt die beiden Word-Dateien in data/de.json und data/pl.json um.
# Aufruf (im Projektordner):  powershell -File tools\docx-to-json.ps1 -De "<pfad>.docx" -Pl "<pfad>.docx"
param(
  [Parameter(Mandatory)][string]$De,
  [Parameter(Mandatory)][string]$Pl
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot

function Read-Paragraphs([string]$docx) {
  $z = [IO.Compression.ZipFile]::OpenRead($docx)
  try {
    $e = $z.GetEntry('word/document.xml')
    $r = New-Object IO.StreamReader($e.Open(), [Text.Encoding]::UTF8)
    $xml = $r.ReadToEnd(); $r.Close()
  } finally { $z.Dispose() }
  foreach ($p in [regex]::Matches($xml, '<w:p[ >].*?</w:p>', 'Singleline')) {
    $pv = $p.Value
    $text = [Net.WebUtility]::HtmlDecode((([regex]::Matches($pv, '<w:t[^>]*>(.*?)</w:t>', 'Singleline') | ForEach-Object { $_.Groups[1].Value }) -join ''))
    [pscustomobject]@{
      text    = $text.Trim()
      heading = ($pv -match 'w:pStyle w:val="Heading1"')
      jc      = ([regex]::Match($pv, '<w:jc w:val="([^"]+)"')).Groups[1].Value
      italic  = ($pv -match '<w:i/>|<w:i ')
    }
  }
}

function Convert-Book([string]$docx, [string]$id, [string]$lang) {
  $paras = @(Read-Paragraphs $docx)
  $firstHeading = 0
  for ($i = 0; $i -lt $paras.Count; $i++) { if ($paras[$i].heading) { $firstHeading = $i; break } }

  # Titelseite: alles vor dem Vorwort-Label (Absatz direkt vor der ersten Ueberschrift)
  $front = @()
  for ($i = 0; $i -lt $firstHeading - 1; $i++) {
    if ($paras[$i].text -ne '') { $front += $paras[$i].text }
  }

  $chapters = @()
  $cur = $null
  for ($i = $firstHeading - 1; $i -lt $paras.Count; $i++) {
    $p = $paras[$i]
    if ($p.heading) {
      if ($cur) { $chapters += $cur }
      $cur = [ordered]@{ label = $paras[$i - 1].text; title = $p.text; paras = @() }
      continue
    }
    if (-not $cur) { continue }
    $nextIsHeading = ($i + 1 -lt $paras.Count) -and $paras[$i + 1].heading
    if ($nextIsHeading) { continue }          # das ist das Label des naechsten Kapitels
    if ($p.text -eq '') { continue }
    $item = [ordered]@{ x = $p.text }
    if ($p.jc -eq 'right') { $item['k'] = 'sig' }
    $cur.paras += $item
  }
  if ($cur) { $chapters += $cur }

  [ordered]@{
    id = $id; lang = $lang
    front = @($front)
    chapters = @($chapters)
  }
}

$dataDir = Join-Path $root 'data'
New-Item -ItemType Directory -Force $dataDir | Out-Null
$utf8 = New-Object Text.UTF8Encoding $false
foreach ($b in @(@{ f = $De; id = 'de'; lang = 'de' }, @{ f = $Pl; id = 'pl'; lang = 'pl' })) {
  $book = Convert-Book $b.f $b.id $b.lang
  $json = $book | ConvertTo-Json -Depth 6
  [IO.File]::WriteAllText((Join-Path $dataDir "$($b.id).json"), $json, $utf8)
  $words = ($book.chapters | ForEach-Object { $_.paras | ForEach-Object { ($_.x -split '\s+').Count } } | Measure-Object -Sum).Sum
  "{0}: {1} Kapitel, {2} Woerter" -f $b.id, $book.chapters.Count, $words
}
