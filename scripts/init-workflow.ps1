#Requires -Version 5.1
# Needs no administrator rights and no Developer Mode.
param([switch]$Global, [switch]$ProtectMain)
$options = @()
if ($Global) { $options += "--global" }
if ($ProtectMain) { $options += "--protect-main" }
node (Join-Path $PSScriptRoot "init-workflow.mjs") @options
exit $LASTEXITCODE
