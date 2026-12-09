/**
 * Cadastro automático de novos clientes (pela tela de login).
 *
 * Fluxo (sem necessidade de login 'superadmin'):
 *  1. O cliente informa empresa, responsável e e-mail na tela de login.
 *  2. O sistema monta os dados do banco a partir do nome da empresa:
 *       banco = usuário = <nome da empresa sem acentos/espaços>, host = <banco>.mysql.uhserver.com,
 *       senha = senha padrão do banco (TENANT_DB_DEFAULT_PASS).
 *  3. Se o banco existir (criado no painel UOL), ele é validado, inicializado (estrutura clonada do modelo)
 *     e registrado em conexoes_bancos.
 *  4. É criado o login único 'admin.<empresa>' com senha provisória, enviado ao e-mail do cliente.
 *  5. O cliente já entra no sistema na hora e é obrigado a trocar a senha no 1º acesso.
 *
 * Se o banco ainda não existir na UOL, a solicitação fica 'AGUARDANDO_BANCO' e pode ser reprocessada
 * (botão "Tentar novamente" em Solicitações de Cadastro) assim que o banco for criado.
 *
 * E-mail via SMTP (env): SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM; PUBLIC_URL.
 * Sem SMTP o cadastro funciona normalmente (o cliente entra direto e o login aparece em Solicitações de Cadastro).
 */
const mysql = require('mysql2/promise');
const rateLimit = require('express-rate-limit');

let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch (_) { /* opcional */ }

const SENHA_PROVISORIA = 'Admin';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DB_PASS_PADRAO = process.env.TENANT_DB_DEFAULT_PASS || 'jHAzhFG848@yN@U';
// Usuário padrão fixo do banco do cliente. Se TENANT_DB_DEFAULT_USER não for definido, usa o próprio nome do banco.
const DB_USER_PADRAO = process.env.TENANT_DB_DEFAULT_USER || '';
// Endereço público do sistema usado nos e-mails enviados aos clientes (nunca localhost/127.0.0.1)
const URL_SISTEMA = process.env.PUBLIC_URL || 'https://sinco.lynxems.com.br';
const DB_HOST_SUFIXO = process.env.TENANT_DB_HOST_SUFFIX || '.mysql.uhserver.com';

function smtpConfigurado() {
    return !!(nodemailer && process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

async function enviarEmail(to, subject, html) {
    if (!smtpConfigurado()) {
        return { enviado: false, erro: 'SMTP não configurado no servidor' };
    }
    try {
        const port = parseInt(process.env.SMTP_PORT || '587', 10);
        const transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: String(process.env.SMTP_SECURE || (port === 465)).toLowerCase() === 'true',
            auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        });
        await transporter.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, html });
        return { enviado: true };
    } catch (err) {
        console.error('[Cadastro] Falha ao enviar e-mail:', err.message);
        return { enviado: false, erro: err.message };
    }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------
// Aviso por WhatsApp ao administrador a cada novo pedido de inclusão de cliente.
// Número padrão: +55 (31) 97180-0080 (variável ADMIN_WHATSAPP, somente dígitos com DDI).
// Provedor (WHATSAPP_PROVIDER):
//   callmebot -> gratuito, para número pessoal. Requer CALLMEBOT_APIKEY
//                (o destinatário envia "I allow callmebot to send me messages" para +34 644 51 95 23 e recebe a chave).
//   cloudapi  -> WhatsApp Business Cloud API (Meta). Requer WHATSAPP_TOKEN, WHATSAPP_PHONE_ID e
//                WHATSAPP_TEMPLATE (modelo aprovado com 4 variáveis: empresa, responsável, e-mail, situação).
// Sem provedor configurado nada é enviado (apenas registra no log).
// ---------------------------------------------------------------
const ADMIN_WHATSAPP = (process.env.ADMIN_WHATSAPP || '5531971800080').replace(/\D/g, '');

async function notificarWhatsApp(dados) {
    const provedor = String(process.env.WHATSAPP_PROVIDER || '').toLowerCase();
    if (!provedor) {
        console.log('[Cadastro] Aviso por WhatsApp não enviado: WHATSAPP_PROVIDER não configurado.');
        return { enviado: false, erro: 'WhatsApp não configurado' };
    }
    const texto = `Novo pedido de inclusão de cliente no SincoWeb\n` +
        `Empresa: ${dados.empresa}\nResponsável: ${dados.responsavel}\nE-mail: ${dados.email}\nSituação: ${dados.situacao}`;
    try {
        let resp;
        if (provedor === 'callmebot') {
            if (!process.env.CALLMEBOT_APIKEY) return { enviado: false, erro: 'CALLMEBOT_APIKEY não configurada' };
            const url = `https://api.callmebot.com/whatsapp.php?phone=${ADMIN_WHATSAPP}` +
                `&text=${encodeURIComponent(texto)}&apikey=${encodeURIComponent(process.env.CALLMEBOT_APIKEY)}`;
            resp = await fetch(url, { signal: AbortSignal.timeout(15000) });
        } else if (provedor === 'cloudapi') {
            const { WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_TEMPLATE } = process.env;
            if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_ID || !WHATSAPP_TEMPLATE) {
                return { enviado: false, erro: 'WHATSAPP_TOKEN, WHATSAPP_PHONE_ID e WHATSAPP_TEMPLATE são obrigatórios' };
            }
            resp = await fetch(`https://graph.facebook.com/v20.0/${WHATSAPP_PHONE_ID}/messages`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    messaging_product: 'whatsapp',
                    to: ADMIN_WHATSAPP,
                    type: 'template',
                    template: {
                        name: WHATSAPP_TEMPLATE,
                        language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'pt_BR' },
                        components: [{
                            type: 'body',
                            parameters: [dados.empresa, dados.responsavel, dados.email, dados.situacao]
                                .map(t => ({ type: 'text', text: String(t || '-').substring(0, 100) }))
                        }]
                    }
                }),
                signal: AbortSignal.timeout(15000)
            });
        } else {
            return { enviado: false, erro: `Provedor de WhatsApp desconhecido: ${provedor}` };
        }
        if (!resp.ok) {
            const corpo = (await resp.text()).substring(0, 200);
            console.error(`[Cadastro] WhatsApp (${provedor}) respondeu ${resp.status}: ${corpo}`);
            return { enviado: false, erro: `HTTP ${resp.status}` };
        }
        return { enviado: true };
    } catch (err) {
        console.error('[Cadastro] Falha ao enviar WhatsApp:', err.message);
        return { enviado: false, erro: err.message };
    }
}

function slugify(txt, max = 20) {
    return String(txt || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9]/g, '')
        .substring(0, max) || 'cliente';
}

module.exports = function registerCadastroCliente(app, deps) {
    const { CENTRAL_DB_CONFIG, authenticateAdmin, pool, jwt, JWT_SECRET, criarBancoTenant } = deps;

    let tabelaOk = false;
    async function ensureTabela(conn) {
        if (tabelaOk) return;
        await conn.execute(`
            CREATE TABLE IF NOT EXISTS solicitacoes_cadastro (
                id INT AUTO_INCREMENT PRIMARY KEY,
                nome_empresa VARCHAR(150) NOT NULL,
                responsavel VARCHAR(150) NULL,
                email VARCHAR(150) NOT NULL,
                telefone VARCHAR(30) NULL,
                cnpj VARCHAR(20) NULL,
                status VARCHAR(20) NOT NULL DEFAULT 'PENDENTE',
                token_confirmacao VARCHAR(64) NULL,
                email_confirmado TINYINT(1) NOT NULL DEFAULT 0,
                id_conexao_banco INT NULL,
                login_criado VARCHAR(100) NULL,
                email_credenciais_enviado TINYINT(1) NOT NULL DEFAULT 0,
                ip_origem VARCHAR(60) NULL,
                observacao VARCHAR(255) NULL,
                criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                concluido_em DATETIME NULL,
                INDEX idx_status (status),
                INDEX idx_email (email)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `);
        // Tabelas criadas na versão anterior tinham status VARCHAR(15)
        await conn.execute("ALTER TABLE solicitacoes_cadastro MODIFY status VARCHAR(20) NOT NULL DEFAULT 'PENDENTE'");
        tabelaOk = true;
    }

    async function withCentral(fn) {
        const conn = await mysql.createConnection(CENTRAL_DB_CONFIG);
        try {
            // Horário de Brasília, independente do fuso do servidor MySQL
            await conn.query("SET time_zone = '-03:00'");
            await ensureTabela(conn);
            return await fn(conn);
        } finally {
            await conn.end();
        }
    }

    // Dados do banco derivados do nome da empresa
    function dadosBanco(nomeEmpresa, ov = {}) {
        const nome = slugify(nomeEmpresa, 32);
        return {
            nome_cliente: String(nomeEmpresa).trim(),
            db_host: `${nome}${DB_HOST_SUFIXO}`,
            db_user: String(ov.db_user || '').trim() || DB_USER_PADRAO || nome,
            db_pass: String(ov.db_pass || '') || DB_PASS_PADRAO,
            db_name: nome,
            db_port: 3306,
            auto_clonar: true
        };
    }

    // Cria o login único do cliente (admin.<empresa>) no banco dele e no cadastro central
    async function criarLoginInicial(central, s, banco, idConexao) {
        const base = `admin.${slugify(s.nome_empresa)}`;
        let login = base;
        for (let n = 2; n < 100; n++) {
            const [ex] = await central.execute('SELECT id FROM usuarios_central WHERE login = ? LIMIT 1', [login]);
            if (ex.length === 0) break;
            login = `${base}${n}`;
        }

        const tenantConn = await mysql.createConnection({
            host: banco.db_host, user: banco.db_user, password: banco.db_pass,
            database: banco.db_name, port: banco.db_port || 3306, connectTimeout: 15000
        });
        try {
            const [colTroca] = await tenantConn.execute(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuario' AND COLUMN_NAME = 'TrocarSenha'`
            );
            if (colTroca.length === 0) {
                await tenantConn.execute("ALTER TABLE usuario ADD COLUMN TrocarSenha CHAR(1) NULL DEFAULT 'N'");
            }

            // Usa o 'Admin' clonado como modelo de permissões
            const [modelo] = await tenantConn.execute("SELECT * FROM usuario WHERE Login = 'Admin' LIMIT 1");
            const novo = modelo.length > 0 ? { ...modelo[0] } : { TipoUsuario: 'A', Setor: '', idSetor: '' };
            delete novo.idUsuario;
            novo.Login = login;
            novo.Senha = SENHA_PROVISORIA;
            novo.NomeCompleto = s.responsavel || s.nome_empresa;
            novo.email = s.email;
            novo.IdMatriz = idConexao;
            novo.CriadoPor = 'Cadastro Automatico';
            novo.TrocarSenha = 'S';
            novo.D_E_L_E_T_E = null;
            novo.TipoUsuario = novo.TipoUsuario || 'A';

            const cols = Object.keys(novo);
            const [ins] = await tenantConn.execute(
                `INSERT INTO usuario (${cols.map(c => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
                cols.map(c => novo[c])
            );

            await central.execute(
                `INSERT INTO usuarios_central (login, senha, id_conexao_banco, id_usuario_origem, ativo, IdMatriz)
                 VALUES (?, ?, ?, ?, 1, ?)`,
                [login, SENHA_PROVISORIA, idConexao, ins.insertId, idConexao]
            );

            return { login, idUsuario: ins.insertId, tipo: String(novo.TipoUsuario || '').trim().toUpperCase(), setor: novo.Setor, mapaProducao: novo.MapaProducao };
        } finally {
            await tenantConn.end();
        }
    }

    // Provisiona o ambiente completo de uma solicitação.
    // Retorna { ok, motivo?, login?, user?, token?, emailEnviado? }
    async function provisionarSolicitacao(s, baseUrl, ov = {}) {
        return withCentral(async (central) => {
            const dados = dadosBanco(s.nome_empresa, ov);

            // Já existe cliente com este banco?
            const [dup] = await central.execute(
                'SELECT id FROM conexoes_bancos WHERE db_name = ? LIMIT 1', [dados.db_name]
            );
            if (dup.length > 0) {
                await central.execute(
                    "UPDATE solicitacoes_cadastro SET status = 'DUPLICADA', observacao = ? WHERE id = ?",
                    ['Já existe um cliente com este nome/banco cadastrado', s.id]
                );
                return { ok: false, codigo: 'DUPLICADA', motivo: 'Já existe um cliente cadastrado com este nome. Use outro nome ou entre com o seu login.' };
            }

            // Valida o banco na UOL, registra e clona a estrutura
            const r = await criarBancoTenant(dados);
            if (!r.json.success && r.json.code === 'HOST_DUPLICADO') {
                await central.execute(
                    "UPDATE solicitacoes_cadastro SET status = 'DUPLICADA', observacao = ? WHERE id = ?",
                    [String(r.json.message || '').substring(0, 255), s.id]
                );
                return { ok: false, codigo: 'DUPLICADA', motivo: 'Já existe um cliente cadastrado com este nome. Use outro nome ou entre com o seu login.' };
            }
            if (!r.json.success) {
                let msg = String(r.json.message || '');
                if (/acesso negado|usu[aá]rio ou senha/i.test(msg)) {
                    msg += ` | Usuário usado: ${dados.db_user} | Banco: ${dados.db_name}. Na UOL Host o usuário deve ser igual ao nome do banco.`;
                }
                await central.execute(
                    "UPDATE solicitacoes_cadastro SET status = 'AGUARDANDO_BANCO', observacao = ? WHERE id = ?",
                    [msg.substring(0, 255), s.id]
                );
                return { ok: false, codigo: 'AGUARDANDO_BANCO', motivo: msg };
            }
            const idConexao = r.json.id;
            const [cx] = await central.execute('SELECT * FROM conexoes_bancos WHERE id = ?', [idConexao]);
            const banco = cx[0];

            const novoUsuario = await criarLoginInicial(central, s, banco, idConexao);

            const urlSistema = (baseUrl || URL_SISTEMA).replace(/\/$/, '');
            const mail = await enviarEmail(s.email, 'Seu acesso ao SincoWeb', `
                <p>Olá${s.responsavel ? ', ' + esc(s.responsavel) : ''}!</p>
                <p>O ambiente da empresa <b>${esc(s.nome_empresa)}</b> foi criado no SincoWeb. Seus dados de acesso:</p>
                <p><b>Login:</b> ${esc(novoUsuario.login)}<br><b>Senha provisória:</b> ${SENHA_PROVISORIA}</p>
                ${urlSistema ? `<p>Acesse: <a href="${urlSistema}">${urlSistema}</a></p>` : ''}
                <p><b>Por segurança, será solicitada a troca da senha no primeiro acesso.</b></p>
            `);

            await central.execute(
                `UPDATE solicitacoes_cadastro
                 SET status = 'APROVADA', id_conexao_banco = ?, login_criado = ?, email_credenciais_enviado = ?,
                     concluido_em = NOW(), observacao = ?
                 WHERE id = ?`,
                [idConexao, novoUsuario.login, mail.enviado ? 1 : 0, mail.enviado ? null : String(mail.erro || '').substring(0, 255), s.id]
            );

            // Sessão restrita: o cliente só consegue trocar a senha (mustChangePassword) e então entra no sistema
            const role = (novoUsuario.tipo === 'A' || novoUsuario.tipo === 'ADMIN') ? 'admin' : 'user';
            const token = jwt.sign({
                id: novoUsuario.idUsuario,
                login: novoUsuario.login,
                role,
                nomeCompleto: s.responsavel || s.nome_empresa,
                dbName: banco.db_name,
                isSuperadmin: false,
                tenantId: idConexao,
                mustChangePassword: true
            }, JWT_SECRET, { expiresIn: '12h' });

            return {
                ok: true,
                login: novoUsuario.login,
                senhaProvisoria: SENHA_PROVISORIA,
                emailEnviado: mail.enviado,
                emailErro: mail.erro || null,
                token,
                user: {
                    id: novoUsuario.idUsuario,
                    login: novoUsuario.login,
                    nome: s.responsavel || s.nome_empresa,
                    role,
                    setor: novoUsuario.setor,
                    mapaProducao: novoUsuario.mapaProducao,
                    isSuperadmin: false,
                    superadmin: 'N',
                    clientName: s.nome_empresa,
                    dbName: banco.db_name,
                    mustChangePassword: true
                }
            };
        });
    }

    const solicitarLimiter = rateLimit({
        windowMs: 60 * 60 * 1000,
        max: 5,
        standardHeaders: true,
        legacyHeaders: false,
        message: { success: false, message: 'Muitas solicitações. Tente novamente mais tarde.' }
    });

    // ---------------------------------------------------------------
    // PÚBLICO: cadastro automático do cliente
    // ---------------------------------------------------------------
    app.post('/api/cadastro/solicitar', solicitarLimiter, async (req, res) => {
        const { nome_empresa, responsavel, email, telefone, cnpj, website } = req.body || {};

        // Honeypot anti-robô: campo invisível que humanos não preenchem
        if (website) return res.json({ success: true, status: 'RECEBIDA', message: 'Solicitação recebida.' });

        const empresa = String(nome_empresa || '').trim();
        const resp = String(responsavel || '').trim();
        const mail = String(email || '').trim().toLowerCase();
        if (empresa.length < 3 || empresa.length > 150) {
            return res.status(400).json({ success: false, message: 'Informe o nome da empresa (mínimo 3 caracteres).' });
        }
        if (resp.length < 3 || resp.length > 150) {
            return res.status(400).json({ success: false, message: 'Informe o nome do responsável.' });
        }
        if (!EMAIL_RE.test(mail) || mail.length > 150) {
            return res.status(400).json({ success: false, message: 'Informe um e-mail válido.' });
        }
        if (String(telefone || '').replace(/\D/g, '').length < 10) {
            return res.status(400).json({ success: false, message: 'Informe o telefone com DDD.' });
        }
        if (String(cnpj || '').replace(/\D/g, '').length !== 14) {
            return res.status(400).json({ success: false, message: 'Informe um CNPJ válido (14 dígitos).' });
        }

        try {
            const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').toString().split(',')[0].trim();
            const s = await withCentral(async (conn) => {
                const [ins] = await conn.execute(
                    `INSERT INTO solicitacoes_cadastro (nome_empresa, responsavel, email, telefone, cnpj, status, ip_origem)
                     VALUES (?, ?, ?, ?, ?, 'PROCESSANDO', ?)`,
                    [empresa, resp, mail,
                     (telefone || '').toString().trim().substring(0, 30) || null,
                     (cnpj || '').toString().trim().substring(0, 20) || null, ip.substring(0, 60)]
                );
                return { id: ins.insertId, nome_empresa: empresa, responsavel: resp, email: mail };
            });

            const baseUrl = URL_SISTEMA;
            const r = await provisionarSolicitacao(s, baseUrl);

            // Aviso ao administrador (não bloqueia nem falha o cadastro)
            notificarWhatsApp({
                empresa: empresa, responsavel: resp, email: mail,
                situacao: r.ok ? 'Ambiente criado automaticamente' : (r.codigo === 'DUPLICADA' ? 'Recusado: nome já cadastrado' : 'Aguardando criação do banco na UOL')
            }).catch(() => {});
            if (r.ok) {
                return res.json({
                    success: true,
                    status: 'CRIADO',
                    message: r.emailEnviado
                        ? `Ambiente criado! Enviamos login e senha para ${mail}. Defina agora sua nova senha para entrar.`
                        : 'Ambiente criado! Defina agora sua nova senha para entrar.',
                    login: r.login,
                    senhaProvisoria: r.senhaProvisoria,
                    token: r.token,
                    user: r.user
                });
            }
            if (r.codigo === 'DUPLICADA') {
                return res.status(409).json({ success: false, message: r.motivo });
            }
            // Banco ainda não existe na UOL: fica aguardando, sem expor detalhes técnicos
            return res.json({
                success: true,
                status: 'AGUARDANDO',
                message: 'Cadastro recebido! Seu ambiente está sendo preparado. Assim que estiver pronto você receberá o login e a senha em ' + mail + '.'
            });
        } catch (err) {
            console.error('[Cadastro] Erro ao processar cadastro automático:', err);
            res.status(500).json({ success: false, message: 'Não foi possível concluir o cadastro agora. Tente novamente em instantes.' });
        }
    });

    // ---------------------------------------------------------------
    // ADMIN: listar solicitações
    // ---------------------------------------------------------------
    app.get('/api/admin/solicitacoes', authenticateAdmin, async (req, res) => {
        try {
            const rows = await withCentral(async (conn) => {
                // Pedidos concluídos (APROVADA) são excluídos da tela após 5 minutos
                await conn.execute(
                    `DELETE FROM solicitacoes_cadastro
                     WHERE status = 'APROVADA' AND COALESCE(concluido_em, criado_em) < (NOW() - INTERVAL 5 MINUTE)`
                );
                const [r] = await conn.execute(
                    `SELECT id, nome_empresa, responsavel, email, telefone, cnpj, status, email_confirmado,
                            id_conexao_banco, login_criado, email_credenciais_enviado, observacao,
                            DATE_FORMAT(criado_em, '%Y-%m-%d %H:%i:%s') AS criado_em,
                            DATE_FORMAT(concluido_em, '%Y-%m-%d %H:%i:%s') AS concluido_em
                     FROM solicitacoes_cadastro
                     ORDER BY (status IN ('PENDENTE','AGUARDANDO_BANCO')) DESC, criado_em DESC LIMIT 300`
                );
                return r;
            });
            // Dados usados na tentativa de conexão ao banco do cliente (diagnóstico para o superadmin)
            const data = rows.map(row => {
                if (!['AGUARDANDO_BANCO', 'PENDENTE', 'DUPLICADA'].includes(row.status)) return row;
                const d = dadosBanco(row.nome_empresa);
                return { ...row, tentativa_conexao: { host: d.db_host, banco: d.db_name, usuario: d.db_user, senha: d.db_pass } };
            });
            res.json({ success: true, data, smtpConfigurado: smtpConfigurado() });
        } catch (err) {
            console.error('[Cadastro] Erro ao listar solicitações:', err);
            res.status(500).json({ success: false, message: 'Erro ao listar solicitações: ' + err.message });
        }
    });

    // ---------------------------------------------------------------
    // ADMIN: reprocessar solicitação que aguardava a criação do banco
    // ---------------------------------------------------------------
    app.post('/api/admin/solicitacoes/:id/reprocessar', authenticateAdmin, async (req, res) => {
        try {
            const s = await withCentral(async (conn) => {
                const [r] = await conn.execute(
                    "SELECT * FROM solicitacoes_cadastro WHERE id = ? AND status IN ('AGUARDANDO_BANCO','PENDENTE')", [req.params.id]
                );
                return r[0];
            });
            if (!s) return res.status(404).json({ success: false, message: 'Solicitação não encontrada ou já concluída.' });

            const baseUrl = URL_SISTEMA;
            const r = await provisionarSolicitacao(s, baseUrl, { db_user: req.body?.db_user, db_pass: req.body?.db_pass });
            if (!r.ok) {
                return res.status(400).json({ success: false, message: r.motivo || 'Não foi possível criar o ambiente.' });
            }
            res.json({
                success: true,
                message: r.emailEnviado
                    ? `Ambiente criado. Login e senha enviados para ${s.email}.`
                    : `Ambiente criado, mas o e-mail NÃO foi enviado (${r.emailErro}).`,
                login: r.login,
                senhaProvisoria: r.senhaProvisoria,
                emailEnviado: r.emailEnviado
            });
        } catch (err) {
            console.error('[Cadastro] Erro ao reprocessar:', err);
            res.status(500).json({ success: false, message: 'Erro ao reprocessar: ' + err.message });
        }
    });

    // ---------------------------------------------------------------
    // ADMIN: concluir manualmente (banco cadastrado à mão na tela de Gestão de Bancos)
    // ---------------------------------------------------------------
    app.post('/api/admin/solicitacoes/:id/concluir', authenticateAdmin, async (req, res) => {
        const idConexao = parseInt(req.body?.id_conexao, 10);
        if (!idConexao) return res.status(400).json({ success: false, message: 'Informe o id do banco cadastrado (id_conexao).' });
        try {
            const out = await withCentral(async (central) => {
                const [sol] = await central.execute(
                    "SELECT * FROM solicitacoes_cadastro WHERE id = ? AND status IN ('PENDENTE','AGUARDANDO_BANCO')", [req.params.id]
                );
                if (sol.length === 0) return { erro: 404, msg: 'Solicitação pendente não encontrada.' };
                const s = sol[0];
                const [cx] = await central.execute('SELECT * FROM conexoes_bancos WHERE id = ?', [idConexao]);
                if (cx.length === 0) return { erro: 404, msg: 'Banco informado não encontrado em conexoes_bancos.' };

                const novo = await criarLoginInicial(central, s, cx[0], idConexao);
                const urlSistema = (URL_SISTEMA).replace(/\/$/, '');
                const mail = await enviarEmail(s.email, 'Seu acesso ao SincoWeb', `
                    <p>Olá${s.responsavel ? ', ' + esc(s.responsavel) : ''}!</p>
                    <p>O ambiente da empresa <b>${esc(s.nome_empresa)}</b> foi criado no SincoWeb. Seus dados de acesso:</p>
                    <p><b>Login:</b> ${esc(novo.login)}<br><b>Senha provisória:</b> ${SENHA_PROVISORIA}</p>
                    <p>Acesse: <a href="${urlSistema}">${urlSistema}</a></p>
                    <p><b>Por segurança, será solicitada a troca da senha no primeiro acesso.</b></p>
                `);
                await central.execute(
                    `UPDATE solicitacoes_cadastro SET status = 'APROVADA', id_conexao_banco = ?, login_criado = ?,
                     email_credenciais_enviado = ?, concluido_em = NOW(), observacao = ? WHERE id = ?`,
                    [idConexao, novo.login, mail.enviado ? 1 : 0, mail.enviado ? null : String(mail.erro || '').substring(0, 255), s.id]
                );
                return { login: novo.login, email: s.email, emailEnviado: mail.enviado, emailErro: mail.erro || null };
            });
            if (out.erro) return res.status(out.erro).json({ success: false, message: out.msg });
            res.json({
                success: true,
                message: out.emailEnviado
                    ? `Cadastro concluído. Login e senha enviados para ${out.email}.`
                    : `Cadastro concluído, mas o e-mail NÃO foi enviado (${out.emailErro}). Informe manualmente ao cliente.`,
                login: out.login, senhaProvisoria: SENHA_PROVISORIA, email: out.email, emailEnviado: out.emailEnviado
            });
        } catch (err) {
            console.error('[Cadastro] Erro ao concluir solicitação:', err);
            res.status(500).json({ success: false, message: 'Erro ao concluir cadastro: ' + err.message });
        }
    });

    // ---------------------------------------------------------------
    // ADMIN: enviar e-mail manual ao cliente (pedido aprovado) com mensagem digitada na tela
    // ---------------------------------------------------------------
    app.post('/api/admin/solicitacoes/:id/enviar-email', authenticateAdmin, async (req, res) => {
        const para = String(req.body?.para || '').trim().toLowerCase();
        const assunto = String(req.body?.assunto || 'Seu acesso ao SincoWeb').trim().substring(0, 150);
        const mensagem = String(req.body?.mensagem || '').trim();
        if (!EMAIL_RE.test(para) || para.length > 150) {
            return res.status(400).json({ success: false, message: 'Informe um e-mail de destino válido.' });
        }
        if (mensagem.length < 3 || mensagem.length > 4000) {
            return res.status(400).json({ success: false, message: 'Digite a mensagem (até 4000 caracteres).' });
        }
        try {
            const s = await withCentral(async (conn) => {
                const [r] = await conn.execute("SELECT id, status FROM solicitacoes_cadastro WHERE id = ?", [req.params.id]);
                return r[0];
            });
            if (!s) return res.status(404).json({ success: false, message: 'Solicitação não encontrada.' });
            if (s.status !== 'APROVADA') return res.status(409).json({ success: false, message: 'O e-mail só pode ser enviado para pedidos aprovados.' });

            const html = mensagem.split(/\r?\n/).map(l => (l.trim() ? `<p style="margin:0 0 8px">${esc(l)}</p>` : '<br>')).join('');
            const mail = await enviarEmail(para, assunto, html);
            if (!mail.enviado) {
                return res.status(502).json({ success: false, message: `Não foi possível enviar o e-mail: ${mail.erro}` });
            }
            await withCentral(async (conn) => {
                await conn.execute('UPDATE solicitacoes_cadastro SET email_credenciais_enviado = 1, observacao = NULL WHERE id = ?', [s.id]);
            });
            res.json({ success: true, message: `E-mail enviado para ${para}.` });
        } catch (err) {
            console.error('[Cadastro] Erro ao enviar e-mail manual:', err);
            res.status(500).json({ success: false, message: 'Erro ao enviar e-mail: ' + err.message });
        }
    });

    // ---------------------------------------------------------------
    // ADMIN: excluir pedido de inclusão (remove apenas o registro da solicitação;
    // nunca apaga o banco do cliente nem o login já criado)
    // ---------------------------------------------------------------
    app.delete('/api/admin/solicitacoes/:id', authenticateAdmin, async (req, res) => {
        try {
            const resultado = await withCentral(async (conn) => {
                const [r] = await conn.execute("DELETE FROM solicitacoes_cadastro WHERE id = ? AND status <> 'APROVADA'", [req.params.id]);
                if (r.affectedRows) return 'OK';
                const [ex] = await conn.execute('SELECT status FROM solicitacoes_cadastro WHERE id = ?', [req.params.id]);
                return ex.length ? 'APROVADA' : 'NAO_ENCONTRADA';
            });
            if (resultado === 'APROVADA') {
                return res.status(409).json({ success: false, message: 'Pedido já aprovado: não pode ser excluído.' });
            }
            if (resultado === 'NAO_ENCONTRADA') return res.status(404).json({ success: false, message: 'Solicitação não encontrada.' });
            res.json({ success: true, message: 'Pedido de inclusão excluído.' });
        } catch (err) {
            console.error('[Cadastro] Erro ao excluir solicitação:', err);
            res.status(500).json({ success: false, message: 'Erro ao excluir: ' + err.message });
        }
    });

    // ---------------------------------------------------------------
    // ADMIN: rejeitar solicitação
    // ---------------------------------------------------------------
    app.post('/api/admin/solicitacoes/:id/rejeitar', authenticateAdmin, async (req, res) => {
        try {
            const motivo = String(req.body?.motivo || '').substring(0, 255) || null;
            const afetadas = await withCentral(async (conn) => {
                const [r] = await conn.execute(
                    "UPDATE solicitacoes_cadastro SET status = 'REJEITADA', observacao = ?, concluido_em = NOW() WHERE id = ? AND status IN ('PENDENTE','AGUARDANDO_BANCO')",
                    [motivo, req.params.id]
                );
                return r.affectedRows;
            });
            if (!afetadas) return res.status(404).json({ success: false, message: 'Solicitação pendente não encontrada.' });
            res.json({ success: true, message: 'Solicitação rejeitada.' });
        } catch (err) {
            res.status(500).json({ success: false, message: 'Erro ao rejeitar: ' + err.message });
        }
    });

    // ---------------------------------------------------------------
    // AUTENTICADO: troca de senha (usada no 1º acesso obrigatório)
    // ---------------------------------------------------------------
    app.post('/api/usuario/trocar-senha', async (req, res) => {
        const authHeader = req.headers['authorization'];
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ success: false, message: 'Não autorizado' });
        }
        let decoded;
        try {
            decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
        } catch (_) {
            return res.status(401).json({ success: false, message: 'Sessão inválida ou expirada' });
        }

        const { senhaAtual, novaSenha } = req.body || {};
        if (!senhaAtual || !novaSenha) {
            return res.status(400).json({ success: false, message: 'Informe a senha atual e a nova senha.' });
        }
        if (String(novaSenha).length < 8) {
            return res.status(400).json({ success: false, message: 'A nova senha deve ter pelo menos 8 caracteres.' });
        }
        if (String(novaSenha).toLowerCase() === SENHA_PROVISORIA.toLowerCase() || String(novaSenha) === String(senhaAtual)) {
            return res.status(400).json({ success: false, message: 'Escolha uma senha diferente da atual/provisória.' });
        }
        if (String(novaSenha).toLowerCase() === String(decoded.login || '').toLowerCase()) {
            return res.status(400).json({ success: false, message: 'A senha não pode ser igual ao login.' });
        }

        try {
            const tenantPool = pool.getPoolByName(decoded.dbName);
            if (!tenantPool) return res.status(400).json({ success: false, message: 'Banco do usuário não encontrado.' });

            const [rows] = await tenantPool.execute(
                'SELECT idUsuario FROM usuario WHERE Login = ? AND Senha = ? LIMIT 1', [decoded.login, senhaAtual]
            );
            if (rows.length === 0) return res.status(401).json({ success: false, message: 'Senha atual incorreta.' });

            await tenantPool.execute('UPDATE usuario SET Senha = ? WHERE Login = ?', [novaSenha, decoded.login]);
            try {
                await tenantPool.execute("UPDATE usuario SET TrocarSenha = 'N' WHERE Login = ?", [decoded.login]);
            } catch (_) { /* coluna inexistente: nada a limpar */ }

            // Mantém o cadastro central de logins em sincronia
            const conn = await mysql.createConnection(CENTRAL_DB_CONFIG);
            try {
                await conn.execute(
                    `UPDATE usuarios_central uc JOIN conexoes_bancos c ON uc.id_conexao_banco = c.id
                     SET uc.senha = ? WHERE uc.login = ? AND c.db_name = ?`,
                    [novaSenha, decoded.login, decoded.dbName]
                );
            } finally {
                await conn.end();
            }

            // Novo token sem a restrição de "trocar senha"
            // eslint-disable-next-line no-unused-vars
            const { iat, exp, mustChangePassword, ...claims } = decoded;
            const novoToken = jwt.sign(claims, JWT_SECRET, { expiresIn: '12h' });

            res.json({ success: true, message: 'Senha alterada com sucesso.', token: novoToken });
        } catch (err) {
            console.error('[Cadastro] Erro ao trocar senha:', err);
            res.status(500).json({ success: false, message: 'Erro ao trocar a senha: ' + err.message });
        }
    });
};
