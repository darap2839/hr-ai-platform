# Явная загрузка только весов и конфигурации. Запуск из backend.
$ErrorActionPreference = 'Stop'
$models = @{
    E5 = 'intfloat/multilingual-e5-small/resolve/614241f622f53c4eeff9890bdc4f31cfecc418b3'
    NLI = 'MoritzLaurer/multilingual-MiniLMv2-L6-mnli-xnli/resolve/0a71e92a985b6e1ad1828cf67ce9c459639c1dca'
}
foreach ($kind in 'E5','NLI') {
    $dir = Join-Path $PSScriptRoot "../../data/ai-models/engineering/$kind"
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    foreach ($file in 'config.json','tokenizer_config.json','special_tokens_map.json','tokenizer.json','model.safetensors') {
        $path = Join-Path $dir $file
        if (Test-Path -LiteralPath $path) { continue }
        Write-Output "$kind $file"
        curl.exe -fsSL --retry 2 --connect-timeout 12 --max-time 300 "https://huggingface.co/$($models[$kind])/$file" -o "$path.part"
        if ($LASTEXITCODE) { throw "Ошибка загрузки $file" }
        Move-Item -LiteralPath "$path.part" -Destination $path
    }
}
