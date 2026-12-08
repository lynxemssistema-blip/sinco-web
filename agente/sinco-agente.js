#!/usr/bin/env node
/**
 * SincoWeb - Agente de Pastas (v1.0.0)
 *
 * Roda na rede/servidor da empresa e cria, nessa rede, as pastas das Ordens de Serviço
 * pedidas pelo SincoWeb. A conexão é sempre feita DA empresa PARA o SincoWeb (nenhuma porta precisa ser aberta).
 *
 * Configuração (arquivo config.json ao lado do programa, ou variáveis de ambiente):
 *   url                 Endereço do SincoWeb, ex.: https://sinco.lynxems.com.br
 *   chave               Chave do agente (gerada em Configurações > Agente de pastas)
 *   intervaloSegundos   (opcional) de quanto em quanto tempo consulta pedidos. Padrão: 5
 *   pastaRaizPermitida  (opcional, recomendado) só cria pastas dentro deste caminho. Ex.: Z:\ORDEM_SERVICO
 *   mapeamento          (opcional) troca prefixos de caminho. Ex.: { "Z:\\ORDEM_SERVICO": "/mnt/os" }
 *
 * Variáveis de ambiente equivalentes: SINCO_URL, SINCO_CHAVE, SINCO_INTERVALO, SINCO_PASTA_RAIZ_PERMITIDA
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const VERSAO = '1.0.0';
const ehWindows = process.platform === 'win32';

// ---------------------------------------------------------------- configuração
function carregarConfig() {
    let cfg = {};
    const candidatos = [
        path.join(process.cwd(), 'config.json'),
        path.join(path.dirname(process.execPath), 'config.json'),
        path.join(__dirname, 'config.json')
    ];
    for (const arq of candidatos) {
        try {
            if (fs.existsSync(arq)) { cfg = JSON.parse(fs.readFileSync(arq, 'utf8')); break; }
        } catch (e) {
            console.error(`Erro ao ler ${arq}: ${e.message}`);
            process.exit(1);
        }
    }
    return {
        url: String(process.env.SINCO_URL || cfg.url || '').replace(/\/+$/, ''),
        chave: String(process.env.SINCO_CHAVE || cfg.chave || '').trim(),
        intervalo: Math.max(2, parseInt(process.env.SINCO_INTERVALO || cfg.intervaloSegundos || 5, 10)),
        raizPermitida: String(process.env.SINCO_PASTA_RAIZ_PERMITIDA || cfg.pastaRaizPermitida || '').trim(),
        mapeamento: cfg.mapeamento && typeof cfg.mapeamento === 'object' ? cfg.mapeamento : {}
    };
}

const cfg = carregarConfig();
if (!cfg.url || !cfg.chave) {
    console.error('Configuração incompleta: informe "url" e "chave" no config.json (veja config.exemplo.json).');
    process.exit(1);
}

// ---------------------------------------------------------------- log
const arquivoLog = path.join(process.cwd(), 'agente.log');
function log(msg) {
    const linha = `[${new Date().toLocaleString('pt-BR')}] ${msg}`;
    console.log(linha);
    try {
        if (fs.existsSync(arquivoLog) && fs.statSync(arquivoLog).size > 2 * 1024 * 1024) {
            fs.renameSync(arquivoLog, arquivoLog + '.1');
        }
        fs.appendFileSync(arquivoLog, linha + '\n');
    } catch (_) { /* log em arquivo é opcional */ }
}

// ---------------------------------------------------------------- caminhos
const normaliza = (p) => (ehWindows ? p.replace(/\//g, '\\') : p.replace(/\\/g, '/'));
const chaveComparacao = (p) => (ehWindows ? p.toLowerCase() : p).replace(/[\\/]+$/, '');

function aplicarMapeamento(caminho) {
    for (const [de, para] of Object.entries(cfg.mapeamento)) {
        const a = String(de).replace(/\//g, '\\').toLowerCase();
        const c = caminho.replace(/\//g, '\\');
        if (c.toLowerCase().startsWith(a)) {
            return String(para) + c.substring(a.length);
        }
    }
    return caminho;
}

function validarCaminho(caminhoOriginal) {
    if (typeof caminhoOriginal !== 'string' || caminhoOriginal.trim().length < 4) throw new Error('caminho vazio');
    if (/(^|[\\/])\.\.([\\/]|$)/.test(caminhoOriginal)) throw new Error('caminho contém ".."');
    const final = normaliza(aplicarMapeamento(caminhoOriginal.trim()));
    const absoluto = /^[a-zA-Z]:[\\/]/.test(final) || /^\\\\/.test(final) || final.startsWith('/');
    if (!absoluto) throw new Error('caminho não é absoluto');
    if (cfg.raizPermitida) {
        const raiz = chaveComparacao(normaliza(cfg.raizPermitida));
        const alvo = chaveComparacao(final);
        if (!(alvo === raiz || alvo.startsWith(raiz + (ehWindows ? '\\' : '/')))) {
            throw new Error(`fora da pasta raiz permitida (${cfg.raizPermitida})`);
        }
    }
    return final;
}

function nomeSubpastaValido(n) {
    return typeof n === 'string' && n.length > 0 && n.length < 100 && !/[\\/:*?"<>|]/.test(n) && n !== '.' && n !== '..';
}

// ---------------------------------------------------------------- comunicação
const cabecalhos = { 'x-agente-chave': cfg.chave, 'Content-Type': 'application/json' };

async function buscarPedidos() {
    const qs = `?versao=${encodeURIComponent(VERSAO)}&host=${encodeURIComponent(os.hostname())}`;
    const r = await fetch(`${cfg.url}/api/agente/pendentes${qs}`, { headers: cabecalhos, signal: AbortSignal.timeout(20000) });
    if (r.status === 401) throw Object.assign(new Error('Chave do agente inválida (gere uma nova em Configurações).'), { fatal: true });
    if (!r.ok) throw new Error(`Servidor respondeu HTTP ${r.status}`);
    const j = await r.json();
    return Array.isArray(j.pedidos) ? j.pedidos : [];
}

async function enviarResultado(id, sucesso, erro) {
    try {
        await fetch(`${cfg.url}/api/agente/resultado`, {
            method: 'POST', headers: cabecalhos, signal: AbortSignal.timeout(20000),
            body: JSON.stringify({ id, sucesso, erro: erro ? String(erro).substring(0, 250) : null })
        });
    } catch (e) {
        log(`Não foi possível confirmar o pedido ${id}: ${e.message} (será reenviado pelo servidor)`);
    }
}

// ---------------------------------------------------------------- execução
async function processar(pedido) {
    try {
        const destino = validarCaminho(pedido.caminho);
        await fs.promises.mkdir(destino, { recursive: true });
        for (const sub of pedido.subpastas || []) {
            if (!nomeSubpastaValido(sub)) { log(`  subpasta ignorada (nome inválido): ${sub}`); continue; }
            await fs.promises.mkdir(path.join(destino, sub), { recursive: true });
        }
        log(`OK  pedido ${pedido.id}: ${destino}`);
        await enviarResultado(pedido.id, true);
    } catch (e) {
        log(`ERRO pedido ${pedido.id}: ${e.message}`);
        await enviarResultado(pedido.id, false, e.message);
    }
}

let falhasSeguidas = 0;
async function ciclo() {
    try {
        const pedidos = await buscarPedidos();
        if (falhasSeguidas > 0) log('Conexão com o SincoWeb restabelecida.');
        falhasSeguidas = 0;
        for (const p of pedidos) await processar(p);
    } catch (e) {
        if (e.fatal) { log(`ERRO FATAL: ${e.message}`); process.exitCode = 2; return; } // encerra naturalmente (sem novo ciclo)
        falhasSeguidas++;
        if (falhasSeguidas === 1 || falhasSeguidas % 12 === 0) log(`Sem conexão com o SincoWeb: ${e.message}`);
    }
    // espera maior após falhas (até 60s) para não sobrecarregar
    const espera = Math.min(60, cfg.intervalo * (1 + Math.min(falhasSeguidas, 10)));
    setTimeout(ciclo, espera * 1000);
}

log(`SincoWeb Agente ${VERSAO} iniciado em ${os.hostname()} (${process.platform}). Servidor: ${cfg.url}`);
if (cfg.raizPermitida) log(`Só cria pastas dentro de: ${cfg.raizPermitida}`);
else log('AVISO: "pastaRaizPermitida" não definida. Recomenda-se limitar as pastas a um caminho raiz.');
ciclo();
