/**
 * Agente de pastas: cria as pastas das OS no servidor/rede da própria empresa.
 *
 * O backend roda na nuvem e não enxerga a rede do cliente. Por isso, ao criar uma OS, o backend grava um
 * pedido na fila (tabela central `fila_pastas`). Um programa leve (agente), instalado na empresa, consulta essa
 * fila a cada poucos segundos e cria as pastas no caminho local/de rede, confirmando o resultado.
 *
 * Segurança: cada empresa tem uma chave própria (guardada apenas como hash SHA-256). O agente só recebe pedidos
 * "criar pasta" da própria empresa.
 *
 * Tabelas no banco central (lynxlocal): agentes_pasta e fila_pastas (criadas automaticamente).
 */
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const rateLimit = require('express-rate-limit');

const MAX_TENTATIVAS = 10;
const BLOQUEIO_MIN = 2;       // minutos até um pedido "em andamento" voltar para a fila
const CONECTADO_SEG = 120;    // agente considerado conectado se falou nos últimos 120s

const sha256 = (txt) => crypto.createHash('sha256').update(String(txt)).digest('hex');

module.exports = function registerAgentePastas(app, deps) {
    const { CENTRAL_DB_CONFIG } = deps;

    let tabelasOk = false;
    async function withCentral(fn) {
        const conn = await mysql.createConnection(CENTRAL_DB_CONFIG);
        try {
            if (!tabelasOk) {
                await conn.execute(`
                    CREATE TABLE IF NOT EXISTS agentes_pasta (
                        id INT AUTO_INCREMENT PRIMARY KEY,
                        id_conexao_banco INT NOT NULL,
                        chave_hash CHAR(64) NOT NULL,
                        criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        ultimo_contato DATETIME NULL,
                        versao_agente VARCHAR(30) NULL,
                        host_agente VARCHAR(100) NULL,
                        UNIQUE KEY uq_conexao (id_conexao_banco),
                        INDEX idx_hash (chave_hash)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                `);
                await conn.execute(`
                    CREATE TABLE IF NOT EXISTS fila_pastas (
                        id INT AUTO_INCREMENT PRIMARY KEY,
                        id_conexao_banco INT NOT NULL,
                        id_os INT NULL,
                        caminho VARCHAR(500) NOT NULL,
                        subpastas TEXT NULL,
                        status VARCHAR(15) NOT NULL DEFAULT 'PENDENTE',
                        tentativas INT NOT NULL DEFAULT 0,
                        erro VARCHAR(255) NULL,
                        bloqueado_ate DATETIME NULL,
                        criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        concluido_em DATETIME NULL,
                        INDEX idx_conexao_status (id_conexao_banco, status)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                `);
                tabelasOk = true;
            }
            return await fn(conn);
        } finally {
            await conn.end();
        }
    }

    async function idConexaoPorBanco(conn, dbName) {
        const [r] = await conn.execute('SELECT id FROM conexoes_bancos WHERE db_name = ? LIMIT 1', [dbName]);
        return r.length ? r[0].id : null;
    }

    // ---------------------------------------------------------------
    // Usada pelo cadastro de OS: enfileira a criação da pasta se a empresa tem agente.
    // Retorna true se enfileirou (o backend não deve criar a pasta localmente).
    // ---------------------------------------------------------------
    async function enfileirarPasta(dbName, { idOs, caminho, subpastas }) {
        try {
            return await withCentral(async (conn) => {
                const idConexao = await idConexaoPorBanco(conn, dbName);
                if (!idConexao) return false;
                const [ag] = await conn.execute('SELECT id FROM agentes_pasta WHERE id_conexao_banco = ? LIMIT 1', [idConexao]);
                if (ag.length === 0) return false;
                await conn.execute(
                    'INSERT INTO fila_pastas (id_conexao_banco, id_os, caminho, subpastas) VALUES (?, ?, ?, ?)',
                    [idConexao, idOs || null, String(caminho).substring(0, 500), JSON.stringify(subpastas || [])]
                );
                return true;
            });
        } catch (err) {
            console.error('[AgentePastas] Falha ao enfileirar pasta (será criada localmente):', err.message);
            return false;
        }
    }

    // ---------------------------------------------------------------
    // ROTAS DO AGENTE (autenticadas pela chave da empresa)
    // ---------------------------------------------------------------
    const agenteLimiter = rateLimit({
        windowMs: 60 * 1000,
        max: 120,
        standardHeaders: true,
        legacyHeaders: false,
        message: { success: false, message: 'Muitas requisições.' }
    });

    async function autenticarAgente(conn, req) {
        const chave = String(req.headers['x-agente-chave'] || '').trim();
        if (chave.length < 20) return null;
        const [r] = await conn.execute('SELECT id, id_conexao_banco FROM agentes_pasta WHERE chave_hash = ? LIMIT 1', [sha256(chave)]);
        return r.length ? r[0] : null;
    }

    app.get('/api/agente/pendentes', agenteLimiter, async (req, res) => {
        try {
            const out = await withCentral(async (conn) => {
                const ag = await autenticarAgente(conn, req);
                if (!ag) return null;
                await conn.execute(
                    'UPDATE agentes_pasta SET ultimo_contato = NOW(), versao_agente = ?, host_agente = ? WHERE id = ?',
                    [String(req.query.versao || '').substring(0, 30) || null, String(req.query.host || '').substring(0, 100) || null, ag.id]
                );
                const [jobs] = await conn.execute(
                    `SELECT id, caminho, subpastas FROM fila_pastas
                     WHERE id_conexao_banco = ? AND tentativas < ?
                       AND (status = 'PENDENTE' OR (status = 'EM_ANDAMENTO' AND bloqueado_ate < NOW()))
                     ORDER BY id LIMIT 20`,
                    [ag.id_conexao_banco, MAX_TENTATIVAS]
                );
                for (const j of jobs) {
                    await conn.execute(
                        `UPDATE fila_pastas SET status = 'EM_ANDAMENTO', tentativas = tentativas + 1,
                         bloqueado_ate = DATE_ADD(NOW(), INTERVAL ${BLOQUEIO_MIN} MINUTE) WHERE id = ?`,
                        [j.id]
                    );
                }
                return jobs.map(j => {
                    let sub = [];
                    try { sub = JSON.parse(j.subpastas || '[]'); } catch (_) { /* ignora */ }
                    return { id: j.id, caminho: j.caminho, subpastas: sub };
                });
            });
            if (out === null) return res.status(401).json({ success: false, message: 'Chave do agente inválida.' });
            res.json({ success: true, pedidos: out });
        } catch (err) {
            console.error('[AgentePastas] Erro em /pendentes:', err.message);
            res.status(500).json({ success: false, message: 'Erro interno.' });
        }
    });

    app.post('/api/agente/resultado', agenteLimiter, async (req, res) => {
        const id = parseInt(req.body?.id, 10);
        const sucesso = req.body?.sucesso === true;
        const erro = String(req.body?.erro || '').substring(0, 255) || null;
        if (!id) return res.status(400).json({ success: false, message: 'id é obrigatório.' });
        try {
            const ok = await withCentral(async (conn) => {
                const ag = await autenticarAgente(conn, req);
                if (!ag) return null;
                if (sucesso) {
                    await conn.execute(
                        "UPDATE fila_pastas SET status = 'CONCLUIDO', erro = NULL, concluido_em = NOW(), bloqueado_ate = NULL WHERE id = ? AND id_conexao_banco = ?",
                        [id, ag.id_conexao_banco]
                    );
                } else {
                    // Falha: tenta de novo com espera crescente (1, 2, 3... minutos) até esgotar as tentativas
                    await conn.execute(
                        `UPDATE fila_pastas SET erro = ?,
                         status = IF(tentativas >= ?, 'ERRO', 'EM_ANDAMENTO'),
                         bloqueado_ate = DATE_ADD(NOW(), INTERVAL LEAST(tentativas, 10) MINUTE)
                         WHERE id = ? AND id_conexao_banco = ?`,
                        [erro, MAX_TENTATIVAS, id, ag.id_conexao_banco]
                    );
                }
                return true;
            });
            if (ok === null) return res.status(401).json({ success: false, message: 'Chave do agente inválida.' });
            res.json({ success: true });
        } catch (err) {
            console.error('[AgentePastas] Erro em /resultado:', err.message);
            res.status(500).json({ success: false, message: 'Erro interno.' });
        }
    });

    // ---------------------------------------------------------------
    // ROTAS DA TELA DE CONFIGURAÇÕES (administrador da empresa)
    // ---------------------------------------------------------------
    const ehAdmin = (u) => !!u && (u.role === 'admin' || u.isSuperadmin === true);

    app.get('/api/config/agente/status', async (req, res) => {
        if (!ehAdmin(req.tenantUser)) return res.status(403).json({ success: false, message: 'Apenas administradores.' });
        try {
            const out = await withCentral(async (conn) => {
                const idConexao = await idConexaoPorBanco(conn, req.tenantUser.dbName);
                if (!idConexao) return { configurado: false };
                const [ag] = await conn.execute(
                    'SELECT criado_em, ultimo_contato, versao_agente, host_agente, TIMESTAMPDIFF(SECOND, ultimo_contato, NOW()) AS seg FROM agentes_pasta WHERE id_conexao_banco = ? LIMIT 1',
                    [idConexao]
                );
                if (ag.length === 0) return { configurado: false };
                const [cnt] = await conn.execute(
                    `SELECT SUM(status IN ('PENDENTE','EM_ANDAMENTO')) AS pendentes, SUM(status = 'ERRO') AS erros, SUM(status = 'CONCLUIDO') AS concluidos
                     FROM fila_pastas WHERE id_conexao_banco = ?`, [idConexao]
                );
                const [ult] = await conn.execute(
                    'SELECT id_os, caminho, status, erro, criado_em FROM fila_pastas WHERE id_conexao_banco = ? ORDER BY id DESC LIMIT 5', [idConexao]
                );
                return {
                    configurado: true,
                    conectado: ag[0].seg !== null && ag[0].seg <= CONECTADO_SEG,
                    ultimoContato: ag[0].ultimo_contato,
                    versaoAgente: ag[0].versao_agente,
                    hostAgente: ag[0].host_agente,
                    pendentes: Number(cnt[0].pendentes || 0),
                    erros: Number(cnt[0].erros || 0),
                    concluidos: Number(cnt[0].concluidos || 0),
                    ultimosPedidos: ult
                };
            });
            res.json({ success: true, ...out });
        } catch (err) {
            console.error('[AgentePastas] Erro em /status:', err.message);
            res.status(500).json({ success: false, message: 'Erro ao consultar o agente.' });
        }
    });

    app.post('/api/config/agente/chave', async (req, res) => {
        if (!ehAdmin(req.tenantUser)) return res.status(403).json({ success: false, message: 'Apenas administradores.' });
        try {
            const chave = 'sinco_' + crypto.randomBytes(24).toString('hex');
            const ok = await withCentral(async (conn) => {
                const idConexao = await idConexaoPorBanco(conn, req.tenantUser.dbName);
                if (!idConexao) return false;
                await conn.execute(
                    `INSERT INTO agentes_pasta (id_conexao_banco, chave_hash) VALUES (?, ?)
                     ON DUPLICATE KEY UPDATE chave_hash = VALUES(chave_hash), criado_em = NOW(), ultimo_contato = NULL`,
                    [idConexao, sha256(chave)]
                );
                return true;
            });
            if (!ok) return res.status(404).json({ success: false, message: 'Empresa não encontrada no cadastro de bancos.' });
            // A chave só é exibida agora; no banco fica apenas o hash.
            res.json({ success: true, chave, message: 'Chave gerada. Copie agora: ela não será exibida novamente.' });
        } catch (err) {
            console.error('[AgentePastas] Erro ao gerar chave:', err.message);
            res.status(500).json({ success: false, message: 'Erro ao gerar a chave.' });
        }
    });

    app.post('/api/config/agente/reprocessar', async (req, res) => {
        if (!ehAdmin(req.tenantUser)) return res.status(403).json({ success: false, message: 'Apenas administradores.' });
        try {
            const n = await withCentral(async (conn) => {
                const idConexao = await idConexaoPorBanco(conn, req.tenantUser.dbName);
                if (!idConexao) return 0;
                const [r] = await conn.execute(
                    "UPDATE fila_pastas SET status = 'PENDENTE', tentativas = 0, erro = NULL, bloqueado_ate = NULL WHERE id_conexao_banco = ? AND status = 'ERRO'",
                    [idConexao]
                );
                return r.affectedRows;
            });
            res.json({ success: true, message: n ? `${n} pedido(s) recolocado(s) na fila.` : 'Nenhum pedido com erro para reenviar.' });
        } catch (err) {
            res.status(500).json({ success: false, message: 'Erro ao reenviar pedidos.' });
        }
    });

    app.delete('/api/config/agente', async (req, res) => {
        if (!ehAdmin(req.tenantUser)) return res.status(403).json({ success: false, message: 'Apenas administradores.' });
        try {
            await withCentral(async (conn) => {
                const idConexao = await idConexaoPorBanco(conn, req.tenantUser.dbName);
                if (idConexao) await conn.execute('DELETE FROM agentes_pasta WHERE id_conexao_banco = ?', [idConexao]);
            });
            res.json({ success: true, message: 'Agente removido. As pastas voltam a ser criadas no servidor do sistema.' });
        } catch (err) {
            res.status(500).json({ success: false, message: 'Erro ao remover o agente.' });
        }
    });

    return { enfileirarPasta };
};
