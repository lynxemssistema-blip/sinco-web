# SincoWeb Agente de Pastas

Cria, na rede/servidor da **sua empresa**, as pastas das Ordens de ServiÃ§o criadas no SincoWeb
(mesmo que o usuÃ¡rio esteja em home office). A conexÃ£o sai da empresa para o SincoWeb; nÃ£o Ã© preciso
abrir portas nem usar VPN.

## InstalaÃ§Ã£o (Windows)
1. No SincoWeb, abra **ConfiguraÃ§Ãµes > Agente de pastas** e clique em **Gerar chave**. Copie a chave (ela aparece uma vez sÃ³).
2. Em **ConfiguraÃ§Ãµes**, preencha o **Caminho raiz das pastas das OS** (ex.: `\\servidor\ordem_servico` ou `Z:\ORDEM_SERVICO`).
3. No computador/servidor da empresa que tem acesso a essa pasta e fica ligado, copie para uma pasta (ex.: `C:\SincoAgente`):
   `sinco-agente.exe` (ou `sinco-agente.js` + Node.js 18+), `config.exemplo.json` e `instalar-windows.ps1`.
4. Renomeie `config.exemplo.json` para `config.json` e edite: `url`, `chave` e `pastaRaizPermitida`.
5. Como Administrador: `powershell -ExecutionPolicy Bypass -File .\instalar-windows.ps1`

> Unidades mapeadas (Z:) nÃ£o existem para a conta SYSTEM. Prefira caminho de rede `\\servidor\pasta`
> ou instale com um usuÃ¡rio da rede: `.\instalar-windows.ps1 -Usuario "DOMINIO\usuario"`.

## Teste rÃ¡pido (sem instalar)
```
node sinco-agente.js
```
Crie uma OS no SincoWeb: em alguns segundos o log mostra `OK pedido ...` e a pasta aparece.

## Linux / Mac
`node sinco-agente.js` (Node 18+). Use `mapeamento` no `config.json` para traduzir caminhos Windows em caminhos locais,
ex.: `{ "Z:\\ORDEM_SERVICO": "/mnt/ordem_servico" }`. Para iniciar com o sistema use `systemd`/`launchd`.

## SeguranÃ§a
- A chave identifica a empresa. Se vazar, gere uma nova em ConfiguraÃ§Ãµes (a antiga deixa de valer).
- O agente sÃ³ executa "criar pasta", recusa `..` e, se `pastaRaizPermitida` estiver definida, sÃ³ cria dentro dela.

## Quando o agente estÃ¡ desligado
Os pedidos ficam na fila e as pastas sÃ£o criadas assim que ele voltar (atÃ© 5 tentativas por pedido).
Em ConfiguraÃ§Ãµes Ã© possÃ­vel ver se o agente estÃ¡ conectado, quantos pedidos estÃ£o pendentes e os Ãºltimos resultados.

## Como gerar o executável (para o desenvolvedor)
```powershell
cd agente
node --experimental-sea-config sea-config.json
Copy-Item (Get-Command node).Source dist\sinco-agente.exe -Force
npx postject dist\sinco-agente.exe NODE_SEA_BLOB dist\sea.blob --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
```
O arquivo `dist\sinco-agente.exe` (cerca de 86 MB, já com o Node embutido) não precisa de Node instalado no cliente. Para Linux/Mac gere no próprio sistema, com o mesmo procedimento (sem o sufixo .exe) ou use `node sinco-agente.js`.

