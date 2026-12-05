# Runs PaperOrchestra on the Pluto 2.0 / CGSO-RAG materials.
# Needs: a .env with GEMINI_API_KEY (or VERTEX_AI_PROJECT + VERTEX_AI_LOCATION) in the
# paper-orchestra folder, optionally SEMANTIC_SCHOLAR_API_KEY; and pdflatex + latexmk on PATH
# (MiKTeX or TeX Live, which also provide IEEEtran.cls).
param(
    # The repo defaults (gemini-3.1-pro-preview, gemini-3-pro-image-preview) are not available to
    # this key; these are the newest models it lists. gemini-2.5-pro is the only Pro option.
    [string]$TextModel = "gemini-3.8-flash",
    [string]$ImageModel = "gemini-3-pro-image"
)
$ErrorActionPreference = "Stop"
$repo = "D:\VIT\SET_Conference\2.0\paper-orchestra"
$here = $PSScriptRoot

$miktex = "$env:LOCALAPPDATA\Programs\MiKTeX\miktex\bin\x64"
if (Test-Path "$miktex\pdflatex.exe") { $env:Path = "$miktex;$env:Path" }
if (-not (Test-Path "$repo\.env")) { throw "Create $repo\.env with your API key first." }
if (-not (Get-Command pdflatex -ErrorAction SilentlyContinue)) { throw "pdflatex not found: install MiKTeX or TeX Live." }

$out = Join-Path $here ("output-" + (Get-Date -Format "yyyyMMdd-HHmm"))
Push-Location $repo
try {
    & "$repo\venv\Scripts\python.exe" paper_writing_cli.py `
        --raw_materials_dir "$here\raw_materials" `
        --latex_template_dir "$here\template-ieee" `
        --output_dir $out `
        --use_plotting true `
        --writer_model_name $TextModel `
        --reflection_model_name $TextModel `
        --plotting_model_name $TextModel `
        --image_model_name $ImageModel 2>&1 | Tee-Object -FilePath "$out.log"
} finally { Pop-Location }
Write-Host "Done. Paper: $out\final_paper.pdf   Log: $out.log"
