$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, 16, 1)
$lines = Get-Content ".\scripts\voice-fixtures.json" -Raw | ConvertFrom-Json
$i = 0
foreach ($line in $lines) {
  $voice.SelectVoice(@('Microsoft David Desktop','Microsoft Zira Desktop')[$i % 2])
  $voice.Rate = @(1, 2, 0)[$i % 3]
  $voice.SetOutputToWaveFile("$PWD\.moonshine\$i.wav", $format)
  $voice.Speak($line[0])
  $voice.SetOutputToNull()
  $i++
}
$voice.Dispose()
