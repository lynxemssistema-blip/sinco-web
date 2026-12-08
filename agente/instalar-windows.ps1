# Instala o SincoWeb Agente para iniciar automaticamente com o Windows.
# Execute como Administrador, na pasta onde estão sinco-agente.exe (ou sinco-agente.js) e config.json.
#
#   powershell -ExecutionPolicy Bypass -File .\instalar-windows.ps1
#
# Observação: a tarefa roda como SYSTEM. Unidades de rede mapeadas (Z:) NÃO existem para o SYSTEM;
# use caminho de rede (UNC), ex.: \\servidor\ordem_servico, ou rode com um usuário da rede: -Usuario "DOMINIO\usuario".
param(
    [string]$Usuario = "",
    [string]$NomeTarefa = "SincoWeb Agente"
)

$pasta = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $pasta "sinco-agente.exe"
$js  = Join-Path $pasta "sinco-agente.js"

if (Test-Path $exe) {
    $acao = New-ScheduledTaskAction -Execute $exe -WorkingDirectory $pasta
} elseif (Test-Path $js) {
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) { Write-Error "Node.js não encontrado e sinco-agente.exe ausente."; exit 1 }
    $acao = New-ScheduledTaskAction -Execute $node -Argument "`"$js`"" -WorkingDirectory $pasta
} else {
    Write-Error "Não encontrei sinco-agente.exe nem sinco-agente.js em $pasta"; exit 1
}
if (-not (Test-Path (Join-Path $pasta "config.json"))) {
    Write-Error "Crie o config.json (copie config.exemplo.json) antes de instalar."; exit 1
}

$gatilho = New-ScheduledTaskTrigger -AtStartup
$config  = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero)

if ($Usuario) {
    $senha = Read-Host "Senha de $Usuario" -AsSecureString
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($senha))
    Register-ScheduledTask -TaskName $NomeTarefa -Action $acao -Trigger $gatilho -Settings $config -User $Usuario -Password $plain -RunLevel Highest -Force | Out-Null
} else {
    $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
    Register-ScheduledTask -TaskName $NomeTarefa -Action $acao -Trigger $gatilho -Settings $config -Principal $principal -Force | Out-Null
}
Start-ScheduledTask -TaskName $NomeTarefa
Write-Host "Agente instalado e iniciado. Acompanhe o arquivo agente.log em $pasta"
