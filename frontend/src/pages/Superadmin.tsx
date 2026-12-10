import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Database, Save, AlertTriangle, ShieldCheck, RefreshCcw, Server, Users, Plus, GitCompare, ArrowRight, CheckCircle, Code, LogOut, XCircle, Search, X, Trash2, Monitor } from 'lucide-react';
import { useToast } from '../contexts/ToastContext';

interface SuperadminPageProps {
 defaultTab?: 'config' | 'tenants' | 'schema' | 'users' | 'solicitacoes';
}

export default function SuperadminPage({ defaultTab = 'users' }: SuperadminPageProps) {
 const { addToast } = useToast();
 const [isAuthenticated, setIsAuthenticated] = useState(false);
 const [loading, setLoading] = useState(false);
 const [activeTab, setActiveTab] = useState<'config' | 'tenants' | 'schema' | 'users' | 'audit' | 'solicitacoes'>(defaultTab);

 // Auth State
 const [username, setUsername] = useState('');
 const [password, setPassword] = useState('');

 // DB Config State (Single Tenant / Local Fallback)
 const [dbConfig, setDbConfig] = useState({
 host: '', user: '', password: '', database: '', port: 3306
 });

 // Tenant Management State
 const [tenants, setTenants] = useState<Record<string, unknown>[]>([]);
 const [newTenant, setNewTenant] = useState({
 nome_cliente: '', db_host: '', db_user: '', db_pass: '', db_name: '', db_port: 3306, copia_banco_dados: '',
 auto_clonar: true
 });
 const [testingConn, setTestingConn] = useState(false);
 const [creatingStatus, setCreatingStatus] = useState('');

 // Schema Compare State
 const [sourceDbId, setSourceDbId] = useState<number | ''>('');
 const [destDbId, setDestDbId] = useState<number | ''>('');
 const [schemaActions, setSchemaActions] = useState<Record<string, unknown>[]>([]);
 const [comparing, setComparing] = useState(false);
 const [hasCompared, setHasCompared] = useState(false);
 const [selectedActions, setSelectedActions] = useState<Set<number>>(new Set());
 const [syncResults, setSyncResults] = useState<Record<string, unknown>[]>([]);
 const [syncing, setSyncing] = useState(false);
 const [syncProgress, setSyncProgress] = useState(0);
 const [showHistory, setShowHistory] = useState(false);
 const [history, setHistory] = useState<Record<string, unknown>[]>([]);

 // Tenant Search
 const [tenantSearch, setTenantSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);

 // Users State
 const [users, setUsers] = useState<Record<string, unknown>[]>([]);
 const [userSearchLogin, setUserSearchLogin] = useState('');
 const [userSearchTenant, setUserSearchTenant] = useState('');

 // Login Audit State
 const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([]);
 const [loadingAudit, setLoadingAudit] = useState(false);
 const [auditHoras, setAuditHoras] = useState(24);

 // Solicitações de cadastro (clientes que pediram acesso pela tela de login)
 interface Solicitacao {
 id: number; nome_empresa: string; responsavel?: string; email: string; telefone?: string; cnpj?: string;
 status: 'PENDENTE' | 'APROVADA' | 'REJEITADA' | 'AGUARDANDO_BANCO' | 'DUPLICADA' | 'PROCESSANDO'; email_confirmado: number; login_criado?: string;
 email_credenciais_enviado: number; observacao?: string; criado_em: string;
 tentativa_conexao?: { host: string; banco: string; usuario: string; senha: string };
 }
 const [solicitacoes, setSolicitacoes] = useState<Solicitacao[]>([]);
 const [smtpOk, setSmtpOk] = useState(true);
 const [loadingSolic, setLoadingSolic] = useState(false);
 const [showSmtpAviso, setShowSmtpAviso] = useState(true);
 const [showTenantForm, setShowTenantForm] = useState(true);
 const [emailModal, setEmailModal] = useState<{ s: Solicitacao; para: string; assunto: string; mensagem: string } | null>(null);
 const [enviandoEmail, setEnviandoEmail] = useState(false);
 const [emailSucesso, setEmailSucesso] = useState<string | null>(null);
 const emailCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
 const [solicitacaoAtiva, setSolicitacaoAtiva] = useState<Solicitacao | null>(null);

 useEffect(() => {
 const sincoUserRaw = localStorage.getItem('sinco_user');
 const sincoToken = localStorage.getItem('sinco_token');

 if (sincoUserRaw && sincoToken) {
 try {
 const sincoUser = JSON.parse(sincoUserRaw);
 const hasSuperCreds =
 sincoUser.isSuperadmin === true ||
 sincoUser.superadmin === 'S' ||
 sincoUser.login?.toLowerCase() === 'superadmin';

 if (hasSuperCreds) {
 // Sempre sincronizar superadmin_token com o sinco_token atual
 localStorage.setItem('superadmin_token', sincoToken);
 setIsAuthenticated(true);
 fetchTenants(sincoToken);
 fetchUsers(sincoToken);
 return;
 }
 } catch {
 console.error('Erro ao verificar sessão principal', e);
 }
 }

 // Fallback: token de login manual do painel admin
 const superToken = localStorage.getItem('superadmin_token');
 if (superToken) {
 checkAuth(superToken);
 }
 }, []);

 const fetchAuditLogs = async (horas = auditHoras) => {
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 setLoadingAudit(true);
 try {
 const res = await fetch(`/api/admin/login-audit?horas=${horas}`, {
 headers: { 'Authorization': `Bearer ${token}` }
 });
 const data = await res.json();
 if (data.success) setAuditLogs(data.data);
 } catch { addToast({ type: 'error', message: 'Erro ao buscar registros de acesso' }); }
 finally { setLoadingAudit(false); }
 };

 const handleCleanAudit = async () => {
 if (!confirm('Remover todos os registros com mais de 24 horas?')) return;
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 try {
 const res = await fetch('/api/admin/login-audit', {
 method: 'DELETE',
 headers: { 'Authorization': `Bearer ${token}` }
 });
 const data = await res.json();
 if (data.success) {
 addToast({ type: 'success', message: data.message });
 fetchAuditLogs();
 }
 } catch { addToast({ type: 'error', message: 'Erro ao limpar registros' }); }
 };


 const checkAuth = async (token: string) => {
 try {
 const res = await fetch('/api/admin/check-auth', {
 headers: { 'Authorization': `Bearer ${token}` }
 });
 const data = await res.json();
 if (data.success) {
 setIsAuthenticated(true);
 fetchTenants(token);
 fetchUsers(token);
 } else {
 localStorage.removeItem('superadmin_token');
 setIsAuthenticated(false);
 }
 } catch {
 console.error(error);
 localStorage.removeItem('superadmin_token');
 setIsAuthenticated(false);
 }
 };

 const fetchTenants = async (token: string) => {
 try {
 const res = await fetch('/api/admin/databases', {
 headers: { 'Authorization': `Bearer ${token}` }
 });
 const data = await res.json();
 if (data.success) {
 setTenants(data.data);
 sincronizarBancosRemotos(token);
 }
 } catch (error) {
 console.error('Error fetching tenants:', error);
 }
 };
  // Remove cards cujo banco foi excluído na UOL (verifica no máx. 1x por minuto)
  const ultimaSyncRef = useRef(0);
  const sincronizarBancosRemotos = async (token: string) => {
  if (Date.now() - ultimaSyncRef.current < 60000) return;
  ultimaSyncRef.current = Date.now();
  try {
  const res = await fetch('/api/admin/databases/sync-remote', { method: 'POST', headers: { 'Authorization': `Bearer ${token}` } });
  const data = await res.json();
  if (data.success && data.removidos?.length) {
  addToast({ type: 'info', message: `Banco excluído na UOL - card removido: ${data.removidos.join(', ')}` });
  const r2 = await fetch('/api/admin/databases', { headers: { 'Authorization': `Bearer ${token}` } });
  const d2 = await r2.json();
  if (d2.success) setTenants(d2.data);
  }
  } catch { /* verificação silenciosa */ }
  };

 const fetchUsers = async (token: string) => {
 try {
 const res = await fetch('/api/admin/users', {
 headers: { 'Authorization': `Bearer ${token}` }
 });
 const data = await res.json();
 if (data.success) setUsers(data.data);
 } catch {
 console.error(error);
 }
 };

 const handleToggleSuperadmin = async (userId: number, currentStatus: string) => {
 const newStatus = currentStatus === 'S' ? 'N' : 'S';
 try {
 const token = localStorage.getItem('superadmin_token');
 const res = await fetch(`/api/admin/users/${userId}`, {
 method: 'PUT',
 headers: {
 'Content-Type': 'application/json',
 'Authorization': `Bearer ${token}`
 },
 body: JSON.stringify({ superadmin: newStatus })
 });
 const data = await res.json();
 if (data.success) {
 addToast({ type: 'success', message: 'Status atualizado com sucesso' });
 if (token) fetchUsers(token);
 } else {
 addToast({ type: 'error', message: data.message });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao atualizar usuário' });
 }
 };

 const handleLogin = async (e: React.FormEvent) => {
 e.preventDefault();

 // Client-side check removed to allow backend authentication
 console.log('Tentando login com:', username);

 setLoading(true);
 try {
 // Authenticate against Central DB (using the same credentials for verification against the DB record)
 const res = await fetch('/api/admin/login', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ username, password })
 });
 const data = await res.json();

 if (data.success) {
 localStorage.setItem('superadmin_token', data.token);

 // Store Superadmin status in memory/storage as requested
 localStorage.setItem('superadmin_active_session', 'true');

 setIsAuthenticated(true);
 addToast({ type: 'success', message: 'Login realizado com sucesso' });
 fetchTenants(data.token);
 fetchUsers(data.token);
 } else {
 addToast({ type: 'error', message: data.message || 'Credenciais inválidas no banco de dados' });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao realizar login' });
 } finally {
 setLoading(false);
 }
 };

 // --- TENANT MANAGEMENT HANDLERS ---
 const handleTestTenantConnection = async () => {
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 if (!newTenant.db_host || !newTenant.db_user || !newTenant.db_name) {
 addToast({ type: 'error', message: 'Preencha Host, Banco e Usuário para testar a conexão.' });
 return;
 }
 setTestingConn(true);
 try {
 const res = await fetch('/api/admin/databases/test-connection', {
 method: 'POST',
 headers: {
 'Content-Type': 'application/json',
 'Authorization': `Bearer ${token}`
 },
 body: JSON.stringify(newTenant)
 });
 const data = await res.json();
 if (data.success) {
 addToast({ type: 'success', message: data.message });
 } else {
 addToast({ type: 'error', message: data.message });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao testar conexão.' });
 } finally {
 setTestingConn(false);
 }
 };

 const fetchSolicitacoes = async () => {
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 setLoadingSolic(true);
 try {
 const res = await fetch('/api/admin/solicitacoes', { headers: { 'Authorization': `Bearer ${token}` } });
 const data = await res.json();
 if (data.success) {
 setSolicitacoes(data.data || []);
 setSmtpOk(!!data.smtpConfigurado);
 } else {
 addToast({ type: 'error', message: data.message || 'Erro ao carregar solicitações' });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao carregar solicitações' });
 } finally {
 setLoadingSolic(false);
 }
 };

 useEffect(() => {
 if (isAuthenticated && activeTab === 'solicitacoes') fetchSolicitacoes();
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [isAuthenticated, activeTab]);

 // Carrega os pedidos ao autenticar e atualiza a cada 60s (para manter a aba colorida enquanto houver pendências)
 useEffect(() => {
 if (!isAuthenticated) return;
 fetchSolicitacoes();
 const t = setInterval(() => fetchSolicitacoes(), 60000);
 return () => clearInterval(t);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [isAuthenticated]);

 // Aviso de SMTP: exibido por 15 segundos ao abrir a aba e some sozinho
 useEffect(() => {
 if (activeTab !== 'solicitacoes') return;
 setShowSmtpAviso(true);
 const t = setTimeout(() => setShowSmtpAviso(false), 15000);
 return () => clearTimeout(t);
 }, [activeTab]);

 // Pedidos ainda não incluídos/prontos para uso: a aba fica colorida até todos serem concluídos
 const pendentes = solicitacoes.filter(x => ['PENDENTE', 'AGUARDANDO_BANCO', 'PROCESSANDO'].includes(x.status));
 const temPendentes = pendentes.length > 0;

 const excluirSolicitacao = async (s: Solicitacao) => {
 const aviso = s.status === 'APROVADA'
 ? `Excluir o registro do pedido de "${s.nome_empresa}"?\n\nAtenção: o banco e o login já criados para este cliente NÃO serão apagados, apenas o registro do pedido.`
 : `Excluir o pedido de inclusão de "${s.nome_empresa}" (${s.email})?`;
 if (!confirm(aviso)) return;
 const token = localStorage.getItem('superadmin_token');
 try {
 const res = await fetch(`/api/admin/solicitacoes/${s.id}`, {
 method: 'DELETE',
 headers: { 'Authorization': `Bearer ${token}` }
 });
 const data = await res.json();
 addToast({ type: data.success ? 'success' : 'error', message: data.message });
 if (data.success) {
 if (solicitacaoAtiva?.id === s.id) setSolicitacaoAtiva(null);
 fetchSolicitacoes();
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao excluir pedido' });
 }
 };

 const abrirEmailModal = (s: Solicitacao) => {
 const mensagem =
 `Olá${s.responsavel ? ', ' + s.responsavel : ''}!\n\n` +
 `O cadastro da empresa ${s.nome_empresa} foi concluído no SincoWeb.\n\n` +
 `Endereço: ${window.location.origin}\n` +
 `Login: ${s.login_criado || ''}\n` +
 `Senha provisória: Admin\n\n` +
 `No primeiro acesso será solicitada a troca da senha.\n\n` +
 `Atenciosamente,`;
 setEmailModal({ s, para: s.email, assunto: 'Seu acesso ao SincoWeb', mensagem });
 if (emailCloseTimer.current) clearTimeout(emailCloseTimer.current);
 setEmailSucesso(null);
 };

 const enviarEmailManual = async () => {
 if (!emailModal) return;
 const token = localStorage.getItem('superadmin_token');
 setEnviandoEmail(true);
 try {
 const res = await fetch(`/api/admin/solicitacoes/${emailModal.s.id}/enviar-email`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
 body: JSON.stringify({ para: emailModal.para, assunto: emailModal.assunto, mensagem: emailModal.mensagem })
 });
 const data = await res.json();
 if (data.success) {
 // Exibe o êxito por 3 segundos e fecha a tela de envio automaticamente
 setEmailSucesso(data.message || 'E-mail enviado com sucesso!');
 fetchSolicitacoes();
 if (emailCloseTimer.current) clearTimeout(emailCloseTimer.current);
 emailCloseTimer.current = setTimeout(() => {
 setEmailModal(null);
 setEmailSucesso(null);
 }, 3000);
 } else {
 addToast({ type: 'error', message: data.message });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao enviar e-mail' });
 } finally {
 setEnviandoEmail(false);
 }
 };

 const abrirNoMeuEmail = () => {
 if (!emailModal) return;
 window.location.href = `mailto:${encodeURIComponent(emailModal.para)}?subject=${encodeURIComponent(emailModal.assunto)}&body=${encodeURIComponent(emailModal.mensagem)}`;
 };

   const [hdrH, setHdrH] = useState(0);
  const [filtH, setFiltH] = useState(0);
  const hdrRef = useRef<HTMLDivElement | null>(null);
  const filtRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
  const ro = new ResizeObserver(() => {
  setHdrH(hdrRef.current?.offsetHeight || 0);
  setFiltH(filtRef.current?.offsetHeight || 0);
  });
  if (hdrRef.current) ro.observe(hdrRef.current);
  if (filtRef.current) ro.observe(filtRef.current);
  return () => ro.disconnect();
  });
  const [credEdit, setCredEdit] = useState<Record<number, { user?: string; pass?: string }>>({});
  const reprocessarSolicitacao = async (s: Solicitacao) => {
 const token = localStorage.getItem('superadmin_token');
 setLoadingSolic(true);
 try {
 const res = await fetch(`/api/admin/solicitacoes/${s.id}/reprocessar`, {
 method: 'POST',
 headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ db_user: (credEdit[s.id]||{}).user || undefined, db_pass: (credEdit[s.id]||{}).pass || undefined })
 });
 const data = await res.json();
 addToast({ type: data.success ? (data.emailEnviado ? 'success' : 'warning') : 'error', message: data.message, duration: data.success ? 3000 : 0 });
 if (data.success && data.emailEnviado) { alert(`✅ E-mail de confirmação enviado com sucesso!\n\nLogin: ${data.login}`); }
  if (data.success && !data.emailEnviado) {
 alert(`E-mail NÃO enviado. Informe manualmente ao cliente:\n\nLogin: ${data.login}\nSenha provisória: ${data.senhaProvisoria}\n\n(O cliente será obrigado a trocar a senha no primeiro acesso.)`);
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao reprocessar solicitação' });
 } finally {
 setLoadingSolic(false);
 fetchSolicitacoes();
 }
 };

 const iniciarAprovacao = (s: Solicitacao) => {
 setSolicitacaoAtiva(s);
 setNewTenant(prev => ({ ...prev, nome_cliente: s.nome_empresa }));
 setShowTenantForm(true);
 setActiveTab('tenants');
 addToast({ type: 'info', message: `Informe os dados do banco (UOL) de "${s.nome_empresa}" e clique em Cadastrar e Inicializar.` });
 };

 const rejeitarSolicitacao = async (s: Solicitacao) => {
 const motivo = prompt(`Rejeitar a solicitação de "${s.nome_empresa}"? Informe o motivo (opcional):`);
 if (motivo === null) return;
 const token = localStorage.getItem('superadmin_token');
 try {
 const res = await fetch(`/api/admin/solicitacoes/${s.id}/rejeitar`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
 body: JSON.stringify({ motivo })
 });
 const data = await res.json();
 addToast({ type: data.success ? 'success' : 'error', message: data.message });
 if (data.success) fetchSolicitacoes();
 } catch {
 addToast({ type: 'error', message: 'Erro ao rejeitar solicitação' });
 }
 };

 const concluirSolicitacao = async (s: Solicitacao, idConexao: number) => {
 const token = localStorage.getItem('superadmin_token');
 try {
 const res = await fetch(`/api/admin/solicitacoes/${s.id}/concluir`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
 body: JSON.stringify({ id_conexao: idConexao })
 });
 const data = await res.json();
 if (data.success) {
 addToast({ type: data.emailEnviado ? 'success' : 'warning', message: data.message });
 if (data.emailEnviado) { alert(`✅ E-mail de confirmação enviado com sucesso para ${data.email}!\n\nLogin: ${data.login}`); }
  if (!data.emailEnviado) {
 alert(`E-mail NÃO enviado. Informe manualmente ao cliente:\n\nLogin: ${data.login}\nSenha provisória: ${data.senhaProvisoria}\nE-mail: ${data.email}\n\n(O cliente será obrigado a trocar a senha no primeiro acesso.)`);
 }
 setSolicitacaoAtiva(null);
 fetchSolicitacoes();
 } else {
 addToast({ type: 'error', message: data.message || 'Banco cadastrado, mas falhou ao concluir a solicitação.' });
 }
 } catch {
 addToast({ type: 'error', message: 'Banco cadastrado, mas falhou ao concluir a solicitação.' });
 }
 };

 const handleAddTenant = async () => {
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 if (!newTenant.nome_cliente || !newTenant.db_host || !newTenant.db_user || !newTenant.db_name) {
 addToast({ type: 'error', message: 'Preencha Nome do Cliente, Host, Banco e Usuário.' });
 return;
 }
 setLoading(true);
 setCreatingStatus(newTenant.auto_clonar ? 'Conectando ao banco UOL e clonando toda a estrutura... Aguarde alguns instantes.' : 'Cadastrando banco de dados...');
 try {
 const res = await fetch('/api/admin/databases', {
 method: 'POST',
 headers: {
 'Content-Type': 'application/json',
 'Authorization': `Bearer ${token}`
 },
 body: JSON.stringify(newTenant)
 });
 const data = await res.json();
 if (data.success) {
 addToast({ type: 'success', message: data.message || 'Banco cadastrado com sucesso' });
 const solAtiva = solicitacaoAtiva;
 setNewTenant({
 nome_cliente: '', db_host: '', db_user: '', db_pass: '', db_name: '', db_port: 3306, copia_banco_dados: '',
 auto_clonar: true
 });
 fetchTenants(token);
 if (solAtiva && data.id) {
 await concluirSolicitacao(solAtiva, data.id);
 }
 } else {
 addToast({ type: 'error', message: data.message });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao criar banco' });
 } finally {
 setLoading(false);
 setCreatingStatus('');
 }
 };

 const handleSyncUsers = async (dbId: number) => {
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 setLoading(true);
 try {
 const res = await fetch(`/api/admin/sync-users/${dbId}`, {
 method: 'POST',
 headers: { 'Authorization': `Bearer ${token}` }
 });
 const data = await res.json();
 if (data.success) {
 addToast({ type: 'success', message: data.message });
 fetchUsers(token);
 } else {
 addToast({ type: 'error', message: data.message });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao sincronizar usuários' });
 } finally {
 setLoading(false);
 }
 };

 const handleSyncAllUsers = async () => {
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 if (!confirm('Deseja iniciar a sincronização global de todos os clientes? Isso pode levar alguns segundos.')) return;
 
 setLoading(true);
 try {
 const res = await fetch(`/api/admin/sync-all`, {
 method: 'POST',
 headers: { 'Authorization': `Bearer ${token}` }
 });
 const data = await res.json();
 if (data.success) {
 addToast({ type: 'success', message: data.message });
 fetchUsers(token);
 } else {
 addToast({ type: 'error', message: data.message });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao sincronizar todos os usuários' });
 } finally {
 setLoading(false);
 }
 };

 const handleDeleteTenant = async (tenant: any) => {
 if (!confirm(`EXCLUIR o cliente '${tenant.nome_cliente || tenant.db_name}'?\n\nSerá feito:\n1) Exclusão de todas as tabelas do banco MySQL '${tenant.db_name}' (IRREVERSÍVEL)\n2) Exclusão do registro em conexoes_bancos\n\nO banco no painel da UOL Host deve ser excluído manualmente depois.`)) return;
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 setLoading(true);
 try {
 const res = await fetch(`/api/admin/databases/${tenant.id}`, {
 method: 'DELETE',
 headers: { 'Authorization': `Bearer ${token}` }
 });
 const data = await res.json();
 if (data.success) {
 addToast({ type: 'warning', message: data.message, duration: 0 });
 fetchTenants(token);
 } else {
 addToast({ type: 'error', message: data.message, duration: 0 });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao excluir banco de dados' });
 } finally {
 setLoading(false);
 }
 };

  const handleToggleTenantStatus = async (tenant: any) => {
  const token = localStorage.getItem('superadmin_token');
  if (!token) return;
  setLoading(true);
  try {
  const res = await fetch(`/api/admin/databases/${tenant.id}/toggle`, { method: 'PUT', headers: { 'Authorization': `Bearer ${token}` } });
  const data = await res.json();
  addToast({ type: data.success ? 'success' : 'error', message: data.message });
  if (data.success) fetchTenants(token);
  } catch {
  addToast({ type: 'error', message: 'Erro ao alterar status do banco' });
  } finally {
  setLoading(false);
  }
  };
 // Access Tenant Handler
 const handleAccessTenant = async (tenant: Record<string, unknown>) => {
 if (!confirm(`Deseja acessar o sistema no ambiente: ${tenant.nome_cliente}?`)) return;

 // sinco_token tem isSuperadmin=true — /api/superadmin/switch-db aceita diretamente
 const activeToken = localStorage.getItem('sinco_token') || localStorage.getItem('superadmin_token');
 if (!activeToken) {
 addToast({ type: 'error', message: 'Sessão não encontrada. Faça login novamente.' });
 return;
 }

 setLoading(true);
 try {
 const res = await fetch('/api/superadmin/switch-db', {
 method: 'POST',
 headers: {
 'Content-Type': 'application/json',
 'Authorization': `Bearer ${activeToken}`
 },
 body: JSON.stringify({ dbName: tenant.db_name })
 });

 const data = await res.json();
 console.log('[SuperAdmin] switch-db response:', data.success, data.message || '');

 if (data.success && data.token) {
 const userData = {
 id: data.user?.id || 1,
 nome: data.user?.nome || 'Superadmin',
 login: data.user?.login || 'superadmin',
 role: 'admin',
 isSuperadmin: true,
 superadmin: 'S',
 clientName: tenant.nome_cliente,
 dbName: tenant.db_name,
 };

 // Preservar token original para retorno ao painel
 localStorage.setItem('superadmin_token', activeToken);
 localStorage.setItem('sinco_token', data.token);
 localStorage.setItem('sinco_user', JSON.stringify(userData));

 addToast({ type: 'success', message: `Conectando ao ambiente ${tenant.nome_cliente}...` });
 setTimeout(() => { window.location.href = '/dashboard'; }, 800);
 } else {
 addToast({ type: 'error', message: data.message || 'Erro ao trocar banco.' });
 }
 } catch {
 console.error('[SuperAdmin] Error switching tenant:', error);
 addToast({ type: 'error', message: 'Erro de conexão ao trocar banco.' });
 } finally {
 setLoading(false);
 }
 };


 // --- SCHEMA COMPARE HANDLERS ---
 const handleCompareSchema = async () => {
 const token = localStorage.getItem('superadmin_token');
 if (!token || !sourceDbId || !destDbId) return;

 setComparing(true);
 setHasCompared(false);
 setSchemaActions([]);

 try {
 const res = await fetch('/api/admin/schema/compare', {
 method: 'POST',
 headers: {
 'Content-Type': 'application/json',
 'Authorization': `Bearer ${token}`
 },
 body: JSON.stringify({ sourceDbId, destDbId })
 });
 const data = await res.json();
 if (data.success) {
 setSchemaActions(data.actions);
 setHasCompared(true);
 if (data.actions.length === 0) {
 addToast({ type: 'success', message: 'Estruturas idênticas! Nenhuma ação necessária.' });
 }
 } else {
 addToast({ type: 'error', message: data.message });
 }
 } catch {
 addToast({ type: 'error', message: 'Erro ao comparar schemas' });
 } finally {
 setComparing(false);
 }
 };

 const handleSyncSchema = async (onlySelected = true) => {
    const token = localStorage.getItem('superadmin_token');
    if (!token || !destDbId) return;
    
    const toRun = onlySelected && selectedActions.size > 0
      ? schemaActions.filter((_: Record<string, unknown>, i: number) => selectedActions.has(i))
      : [...schemaActions];
      
    if (!toRun.length) { addToast({ type: 'error', message: 'Nenhuma divergência selecionada' }); return; }
    if (!confirm('Executar ' + toRun.length + ' alteração(ões)? Erros SQL serão ignorados e listados.')) return;
    
    setSyncing(true); 
    setSyncResults([]);
    setSyncProgress(0);
    
    try {
      const srcTenant = tenants.find((t: Record<string, unknown>) => t.id === sourceDbId);
      
      const batchSize = 10;
      let allResults: Record<string, unknown>[] = [];
      let okCount = 0;
      let errCount = 0;
      let executedSql = new Set<string>();
      
      for (let i = 0; i < toRun.length; i += batchSize) {
        const batch = toRun.slice(i, i + batchSize);
        
        const res = await fetch('/api/admin/schema/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
          body: JSON.stringify({ destDbId, actions: batch, sourceDbName: srcTenant?.db_name || 'origem' })
        });
        
        const data = await res.json();
        
        if (data.success && data.results) {
          allResults = [...allResults, ...data.results];
          okCount += data.results.filter((r: Record<string, unknown>) => r.status === 'ok').length;
          errCount += data.results.filter((r: Record<string, unknown>) => r.status === 'erro').length;
          
          batch.forEach((a) => executedSql.add(a.sql as string));
        } else if (!data.success) {
           addToast({ type: 'error', message: data.message });
           break; // Stop on critical API error
        }
        
        setSyncProgress(Math.min(100, Math.round(((i + batch.length) / toRun.length) * 100)));
      }
      
      setSyncResults(allResults);
      addToast({ type: errCount > 0 ? 'error' : 'success', message: okCount + ' executado(s) · ' + errCount + ' com erro(s)' });
      
      setSchemaActions((prev: Record<string, unknown>[]) => prev.filter((a: Record<string, unknown>) => !executedSql.has(a.sql as string)));
      setSelectedActions(new Set());
      
    } catch { 
      addToast({ type: 'error', message: 'Erro ao sincronizar schema' }); 
    } finally { 
      setSyncing(false); 
      setTimeout(() => setSyncProgress(0), 2000);
    }
  };

 const fetchHistory = async () => {
 const token = localStorage.getItem('superadmin_token');
 const dest = tenants.find((t: Record<string, unknown>) => t.id === destDbId);
 try {
 const res = await fetch('/api/admin/schema/history?banco=' + (dest?.db_name || '') + '&limit=100',
 { headers: { 'Authorization': 'Bearer ' + token } });
 const data = await res.json();
 if (data.success) { setHistory(data.data); setShowHistory(true); }
 } catch { addToast({ type: 'error', message: 'Erro ao buscar histórico' }); }
 };

 const toggleSelectAll = () => {
 if (selectedActions.size === schemaActions.length) setSelectedActions(new Set());
 else setSelectedActions(new Set(schemaActions.map((_: Record<string, unknown>, i: number) => i)));
 };

 // --- DB CONFIG HANDLERS ---
 const handleTestConnection = async () => {
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 setLoading(true);
 try {
 const res = await fetch('/api/admin/db/test', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
 body: JSON.stringify(dbConfig)
 });
 const data = await res.json();
 if (data.success) addToast({ type: 'success', message: data.message });
 else addToast({ type: 'error', message: data.message });
 } catch { addToast({ type: 'error', message: 'Erro ao testar conexão' }); } finally { setLoading(false); }
 };

 const handleSaveConfig = async () => {
 const token = localStorage.getItem('superadmin_token');
 if (!token) return;
 if (!confirm('Tem certeza? Isso irá alterar a conexão do banco de dados e aplicar as novas configurações.')) return;
 setLoading(true);
 try {
 const res = await fetch('/api/admin/db/save', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
 body: JSON.stringify(dbConfig)
 });
 const data = await res.json();
 if (data.success) addToast({ type: 'success', message: data.message });
 else addToast({ type: 'error', message: data.message });
 } catch { addToast({ type: 'error', message: 'Erro ao salvar configuração' }); } finally { setLoading(false); }
 };

 if (!isAuthenticated) {
 return (
 <div className="flex items-center justify-center min-h-[60vh] h-full flex flex-col min-h-0">
 <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-md p-8 bg-white rounded-md shadow-xl border border-gray-100">
 <div className="flex flex-col items-center mb-6">
 <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mb-4 text-red-600"><ShieldCheck size={32} /></div>
 
 <p className="text-gray-500 text-xs">Área restrita para gerenciamento do sistema</p>
 </div>
 <form onSubmit={handleLogin} className="space-y-4">
 <div><label className="block text-xs font-medium text-gray-700 mb-1">Usuário</label><input type="text" value={username} onChange={(e) => setUsername(e.target.value)} className="w-full px-2 py-1 border rounded-lg" /></div>
 <div><label className="block text-xs font-medium text-gray-700 mb-1">Senha</label><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full px-2 py-1 border rounded-lg" /></div>
 <button type="submit" disabled={loading} className="w-full py-3 bg-red-600 text-white rounded-lg font-semibold flex justify-center items-center gap-2">{loading ? <RefreshCcw className="animate-spin" size={20} /> : 'Entrar no Painel'}</button>

 <button
 type="button"
 onClick={() => window.location.href = '/dashboard'}
 className="w-full py-3 mt-2 bg-gray-100 text-gray-700 rounded-lg font-semibold flex justify-center items-center gap-2 hover:bg-gray-200 transition-colors"
 >
 <ArrowRight className="rotate-180" size={20} /> Voltar para o Sistema
 </button>

 <button
 type="button"
 onClick={async () => {
 if (confirm('Deseja realmente fechar a aplicação e encerrar os servidores?')) {
 try {
 await fetch('/api/admin/shutdown', { method: 'POST' });
 } catch {
 console.error('Erro ao encerrar servidor:', e);
 }
 window.close();
 // Fallback if window.close() is blocked
 setTimeout(() => window.location.href = 'about:blank', 500);
 }
 }}
 className="w-full py-3 mt-2 border border-red-200 text-red-600 rounded-lg font-semibold flex justify-center items-center gap-2 hover:bg-red-50 transition-colors"
 >
 <XCircle size={20} /> Sair / Fechar App
 </button>
 </form>
 </motion.div>
 </div>
 );
 }

 return (
 <div className="space-y-4 w-full h-full overflow-y-auto max-w-[1920px] mx-auto pb-20 px-2 md:px-4">
 <div ref={hdrRef} className="space-y-4">
  <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} className="bg-gradient-to-r from-gray-900 to-gray-800 rounded-md p-5 text-white shadow-xl relative overflow-hidden shrink-0 mt-2">
 <div className="absolute top-0 right-0 p-32 bg-white/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2"></div>
 <div className="relative z-10 flex justify-between items-center">
 <div>
 
 <p className="text-gray-400 mt-2">Gerenciamento Multi-Tenant e Configurações</p>
 </div>
 <button
 onClick={() => {
 if (confirm('Deseja sair do Painel Superadmin?')) {
 setIsAuthenticated(false);
 localStorage.removeItem('superadmin_token');
 localStorage.removeItem('superadmin_active_session');
 window.location.href = '/';
 }
 }}
 className="px-2 py-1 bg-red-600/20 hover:bg-red-600/30 text-red-400 rounded-lg flex items-center gap-2 transition-colors border border-red-600/30"
 >
 <LogOut size={15} /> Sair do Painel
 </button>
 </div>
 </motion.div>

 {/* Tabs */}
 <div className="flex space-x-1 bg-gray-100 p-1 rounded-md overflow-x-auto">
 <button onClick={() => setActiveTab('tenants')} className={`flex-1 min-w-[150px] py-2.5 text-xs font-medium rounded-lg transition-all ${activeTab === 'tenants' ? 'bg-white text-[#32423D] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
 <div className="flex items-center justify-center gap-2"><Server size={14} /> Gestão de Bancos</div>
 </button>
 <button onClick={() => { setActiveTab('solicitacoes'); fetchSolicitacoes(); }} className={`flex-1 min-w-[150px] py-2.5 text-xs font-medium rounded-lg transition-all ${temPendentes ? (activeTab === 'solicitacoes' ? 'bg-amber-200 text-amber-900 shadow-sm ring-2 ring-amber-400 font-bold' : 'bg-amber-100 text-amber-900 ring-1 ring-amber-300 font-bold animate-pulse hover:bg-amber-200') : (activeTab === 'solicitacoes' ? 'bg-white text-emerald-700 shadow-sm' : 'text-gray-500 hover:text-gray-700')}`}>
 <div className="flex items-center justify-center gap-2"><Plus size={14} /> Solicitações de Cadastro{temPendentes ? ` (${pendentes.length})` : ''}</div>
 </button>
 <button onClick={() => setActiveTab('users')} className={`flex-1 min-w-[150px] py-2.5 text-xs font-medium rounded-lg transition-all ${activeTab === 'users' ? 'bg-white text-[#32423D] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
 <div className="flex items-center justify-center gap-2"><Users size={14} /> Usuários Globais</div>
 </button>
 <button onClick={() => setActiveTab('schema')} className={`flex-1 py-2.5 text-xs font-medium rounded-lg transition-all ${activeTab === 'schema' ? 'bg-white text-purple-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
 <div className="flex items-center justify-center gap-2"><GitCompare size={14} /> Comparação de Estrutura</div>
 </button>
 <button onClick={() => setActiveTab('config')} className={`flex-1 py-2.5 text-xs font-medium rounded-lg transition-all ${activeTab === 'config' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
 <div className="flex items-center justify-center gap-2"><Database size={14} /> ConfigLocal (Fallback)</div>
 </button>
 <button onClick={() => { setActiveTab('audit'); fetchAuditLogs(); }} className={`flex-1 min-w-[130px] py-2.5 text-xs font-medium rounded-lg transition-all ${activeTab === 'audit' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
 <div className="flex items-center justify-center gap-2"><Monitor size={14} /> Acessos ao Sistema</div>
 </button>
 </div>

 </div>
  {emailModal && (
 <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !enviandoEmail && !emailSucesso && setEmailModal(null)}>
 <div className="relative bg-white rounded-lg shadow-xl w-full max-w-xl p-5" onClick={e => e.stopPropagation()}>
 {(enviandoEmail || emailSucesso) && (
 <div className="absolute inset-0 z-10 bg-white/95 rounded-lg flex flex-col items-center justify-center gap-3 text-center px-6">
 {enviandoEmail ? (
 <>
 <RefreshCcw className="animate-spin text-[#32423D]" size={40} />
 <p className="text-sm font-semibold text-gray-700">Enviando e-mail, aguarde...</p>
 </>
 ) : (
 <>
 <CheckCircle className="text-emerald-600" size={44} />
 <p className="text-sm font-semibold text-emerald-700">{emailSucesso}</p>
 <p className="text-xs text-gray-400">Esta janela fecha automaticamente em 3 segundos.</p>
 </>
 )}
 </div>
 )}
 <div className="flex items-center justify-between mb-3">
 <h3 className="text-base font-semibold text-gray-800">E-mail ao cliente — {emailModal.s.nome_empresa}</h3>
 <button type="button" onClick={() => setEmailModal(null)} title="Fechar" className="p-1.5 rounded hover:bg-gray-100 text-gray-500"><X size={16} /></button>
 </div>
 <div className="space-y-3 text-xs">
 <div>
 <label className="block font-semibold text-gray-600 mb-1">Para (e-mail)</label>
 <input type="email" value={emailModal.para} onChange={e => setEmailModal({ ...emailModal, para: e.target.value })} className="w-full border p-2 rounded" />
 </div>
 <div>
 <label className="block font-semibold text-gray-600 mb-1">Assunto</label>
 <input type="text" value={emailModal.assunto} onChange={e => setEmailModal({ ...emailModal, assunto: e.target.value })} className="w-full border p-2 rounded" maxLength={150} />
 </div>
 <div>
 <label className="block font-semibold text-gray-600 mb-1">Mensagem</label>
 <textarea value={emailModal.mensagem} onChange={e => setEmailModal({ ...emailModal, mensagem: e.target.value })} rows={10} className="w-full border p-2 rounded font-mono" maxLength={4000} />
 <p className="mt-1 text-amber-700">Se o cliente já trocou a senha provisória, remova da mensagem a linha da senha.</p>
 </div>
 {!smtpOk && (
 <p className="p-2 rounded bg-amber-50 border border-amber-200 text-amber-900">Envio pelo sistema indisponível (SMTP não configurado). Use <strong>Abrir no meu e-mail</strong> para enviar pelo seu programa de e-mail.</p>
 )}
 </div>
 <div className="flex flex-wrap justify-end gap-2 mt-4">
 <button type="button" onClick={() => setEmailModal(null)} className="px-3.5 py-2 text-xs font-semibold rounded border border-gray-300 hover:bg-gray-50">Fechar</button>
 <button type="button" onClick={abrirNoMeuEmail} disabled={!emailModal.para} className="px-3.5 py-2 text-xs font-semibold rounded border border-[#32423D] text-[#32423D] hover:bg-gray-50 disabled:opacity-50">Abrir no meu e-mail</button>
 <button type="button" onClick={enviarEmailManual} disabled={!smtpOk || enviandoEmail} title={smtpOk ? '' : 'SMTP não configurado'} className="px-3.5 py-2 text-xs font-semibold rounded bg-[#32423D] text-white hover:bg-[#32423D]/90 disabled:opacity-50 flex items-center gap-1.5">
 {enviandoEmail ? <RefreshCcw className="animate-spin" size={13} /> : null} Enviar pelo sistema
 </button>
 </div>
 </div>
 </div>
 )}

 {activeTab === 'solicitacoes' && (
 <div className="space-y-4 animate-fade-in">
 <div className="bg-white p-4 rounded-md shadow-sm border border-gray-200">
 <div className="flex items-center justify-between mb-3">
 <h3 className="text-base font-semibold text-gray-800">Solicitações de Cadastro de Clientes</h3>
 <button onClick={fetchSolicitacoes} disabled={loadingSolic} className="px-3 py-1.5 text-xs font-semibold rounded border border-gray-300 bg-gray-50 hover:bg-gray-100 flex items-center gap-1.5">
 <RefreshCcw size={13} className={loadingSolic ? 'animate-spin' : ''} /> Atualizar
 </button>
 </div>
 {!smtpOk && showSmtpAviso && (
 <div className="mb-3 p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900 flex items-start justify-between gap-3">
 <span>
 <strong>Envio de e-mail não configurado</strong> (variáveis SMTP_HOST, SMTP_USER, SMTP_PASS e SMTP_FROM no servidor). Ao concluir um cadastro, o login e a senha serão exibidos aqui para você enviar manualmente ao cliente.
 <span className="block mt-1 text-amber-700/70">Este aviso some sozinho em 15 segundos.</span>
 </span>
 <button type="button" onClick={() => setShowSmtpAviso(false)} title="Fechar aviso" className="text-amber-700 hover:text-amber-900"><X size={14} /></button>
 </div>
 )}
 <div className="overflow-x-auto">
 <table className="w-full text-xs text-left">
 <thead className="bg-gray-50 text-gray-500 uppercase">
 <tr>
 <th className="p-2">Data</th><th className="p-2">Empresa</th><th className="p-2">E-mail</th><th className="p-2">Contato</th>
 <th className="p-2">Status</th><th className="p-2">Login criado</th><th className="p-2 text-right">Ações</th>
 </tr>
 </thead>
 <tbody>
 {solicitacoes.length === 0 && (
 <tr><td colSpan={7} className="p-6 text-center text-gray-400">Nenhuma solicitação encontrada.</td></tr>
 )}
 {solicitacoes.map(s => (
 <tr key={s.id} className="border-t border-gray-100">
 <td className="p-2 whitespace-nowrap">{s.criado_em ? s.criado_em.replace(/^(\d{4})-(\d{2})-(\d{2}) (.*)$/, '$3/$2/$1, $4') : ''}</td>
 <td className="p-2 font-semibold text-gray-800">{s.nome_empresa}{s.cnpj ? <div className="font-normal text-gray-400">{s.cnpj}</div> : null}</td>
 <td className="p-2">{s.email}<div className={s.email_confirmado ? 'text-emerald-600' : 'text-amber-600'}>{s.email_confirmado ? '✔ e-mail confirmado' : 'e-mail não confirmado'}</div></td>
 <td className="p-2">{s.responsavel || '-'}{s.telefone ? <div className="text-gray-400">{s.telefone}</div> : null}</td>
 <td className="p-2">
 <span className={`px-2 py-0.5 rounded-full font-semibold ${s.status === 'APROVADA' ? 'bg-emerald-100 text-emerald-800' : s.status === 'REJEITADA' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>{s.status === 'AGUARDANDO_BANCO' ? 'AGUARDANDO BANCO' : s.status}</span>
 {(s.status === 'AGUARDANDO_BANCO' || s.status === 'DUPLICADA') && s.observacao && <div className="text-gray-500 mt-1 max-w-[260px] whitespace-normal">{s.observacao}</div>}
 {s.tentativa_conexao && (
 <div className="mt-1.5 p-1.5 rounded bg-gray-50 border border-gray-200 text-[11px] text-gray-600 max-w-[260px] whitespace-normal font-mono leading-snug">
 <div className="font-sans font-semibold text-gray-700 mb-0.5">Dados usados na conexão:</div>
 <div>host: {s.tentativa_conexao.host}</div>
 <div>banco: {s.tentativa_conexao.banco}</div>
 <div className="flex items-center gap-1">usuário: <input className="border rounded px-1 w-28 text-[11px]" placeholder={s.tentativa_conexao.usuario} value={credEdit[s.id]?.user ?? ''} onChange={e => setCredEdit(p => ({ ...p, [s.id]: { ...p[s.id], user: e.target.value } }))} /></div>
  <div className="flex items-center gap-1">senha: <input className="border rounded px-1 w-28 text-[11px]" placeholder="(padrão)" value={credEdit[s.id]?.pass ?? ''} onChange={e => setCredEdit(p => ({ ...p, [s.id]: { ...p[s.id], pass: e.target.value } }))} /></div>
  <div className="font-sans text-[10px] text-amber-700 mt-0.5">Na UOL, o usuário deve ser igual ao nome do banco (<button type="button" className="underline" onClick={() => navigator.clipboard?.writeText(s.tentativa_conexao!.banco)}>{s.tentativa_conexao.banco}</button>, clique para copiar). Se foi criado com outro usuário, informe acima e clique em Tentar novamente.</div>
 </div>
 )}
 {s.status === 'APROVADA' && !s.email_credenciais_enviado && <div className="text-amber-600 mt-1">e-mail não enviado</div>}
 </td>
 <td className="p-2">{s.login_criado || '-'}</td>
 <td className="p-2 text-right">
 <div className="flex flex-wrap justify-end gap-1.5 min-w-[200px]">
 {(s.status === 'PENDENTE' || s.status === 'AGUARDANDO_BANCO') && (
 <>
 <button onClick={() => reprocessarSolicitacao(s)} className="px-2.5 py-1.5 rounded bg-[#32423D] text-white font-semibold hover:bg-[#32423D]/90">Tentar novamente</button>
 <button onClick={() => iniciarAprovacao(s)} className="px-2.5 py-1.5 rounded border border-gray-300 font-semibold hover:bg-gray-50">Banco manual</button>
 <button onClick={() => rejeitarSolicitacao(s)} className="px-2.5 py-1.5 rounded border border-amber-300 text-amber-700 font-semibold hover:bg-amber-50">Rejeitar</button>
 </>
 )}
 <button onClick={() => excluirSolicitacao(s)} disabled={s.status === 'APROVADA'} title={s.status === 'APROVADA' ? 'Pedido aprovado: não pode ser excluído' : 'Excluir este pedido de inclusão'} className="px-2.5 py-1.5 rounded border border-red-300 text-red-600 font-semibold hover:bg-red-50 flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"><Trash2 size={12} /> Excluir</button>
 </div>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 </div>
 </div>
 )}

 {activeTab === 'tenants' && (
 <div className="space-y-4 animate-fade-in">
 {solicitacaoAtiva && (
 <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex items-center justify-between gap-3">
 <span>
 Cadastrando banco para a solicitação de <strong>{solicitacaoAtiva.nome_empresa}</strong> ({solicitacaoAtiva.email}).
 Ao concluir, será criado o login <strong>admin.{'<empresa>'}</strong> com senha provisória e enviado ao e-mail do cliente.
 </span>
 <button onClick={() => setSolicitacaoAtiva(null)} className="px-2 py-1 rounded border border-emerald-300 hover:bg-emerald-100 font-semibold">Cancelar vínculo</button>
 </div>
 )}
 {/* Add Tenant Form */}
 {!showTenantForm && (
 <button onClick={() => setShowTenantForm(true)} className="px-3.5 py-2 text-xs font-semibold rounded border border-[#32423D] text-[#32423D] bg-white hover:bg-gray-50 flex items-center gap-1.5">
 <Plus size={14} /> Cadastrar novo banco de cliente
 </button>
 )}
 {showTenantForm && (
 <div className="bg-white p-4 rounded-md shadow-sm border border-gray-200">
 <div className="flex items-center justify-between mb-3">
 <h3 className="text-base font-semibold flex items-center gap-2 text-gray-800"><Plus size={15} className="text-[#32423D]" /> Cadastrar Novo Banco de Cliente</h3>
 <button type="button" onClick={() => setShowTenantForm(false)} title="Fechar" aria-label="Fechar" className="p-1.5 rounded hover:bg-gray-100 text-gray-500 hover:text-gray-800"><X size={16} /></button>
 </div>
 <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
 <input placeholder="Nome do Cliente *" className="border p-2 rounded text-xs" value={newTenant.nome_cliente} onChange={e => setNewTenant({ ...newTenant, nome_cliente: e.target.value })} />
 <input placeholder="Host (ex: cliente.mysql.uhserver.com) *" className="border p-2 rounded text-xs" value={newTenant.db_host} onChange={e => setNewTenant({ ...newTenant, db_host: e.target.value })} />
 <input placeholder="Banco *" className="border p-2 rounded text-xs" value={newTenant.db_name} onChange={e => setNewTenant({ ...newTenant, db_name: e.target.value })} />
 <input placeholder="Usuário *" className="border p-2 rounded text-xs" value={newTenant.db_user} onChange={e => setNewTenant({ ...newTenant, db_user: e.target.value })} />
 <input placeholder="Senha *" type="password" className="border p-2 rounded text-xs" value={newTenant.db_pass} onChange={e => setNewTenant({ ...newTenant, db_pass: e.target.value })} />
 <input placeholder="Cópia Banco Dados (Backup opcional)" className="border p-2 rounded text-xs" value={newTenant.copia_banco_dados} onChange={e => setNewTenant({ ...newTenant, copia_banco_dados: e.target.value })} />
 
 <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-gray-100">
 <label className="flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer select-none">
 <input
 type="checkbox"
 checked={newTenant.auto_clonar}
 onChange={e => setNewTenant({ ...newTenant, auto_clonar: e.target.checked })}
 className="w-4 h-4 text-[#32423D] rounded border-gray-300 focus:ring-[#32423D]"
 />
 <span>Inicializar estrutura automaticamente (Clonar tabelas, views, setores e administradores do banco modelo <strong className="text-purple-700">lynxlocal</strong>)</span>
 </label>

 <div className="flex items-center gap-2 ml-auto">
 <button type="button" onClick={() => { setShowTenantForm(false); setSolicitacaoAtiva(null); }} disabled={loading} className="px-3.5 py-2 text-xs font-semibold rounded border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 flex items-center gap-1.5 transition-colors disabled:opacity-50"><X size={13} /> Sair</button>
 <button
 type="button"
 onClick={handleTestTenantConnection}
 disabled={testingConn || loading}
 className="px-3.5 py-2 text-xs font-semibold rounded border border-gray-300 bg-gray-50 text-gray-700 hover:bg-gray-100 flex items-center gap-1.5 transition-colors disabled:opacity-50"
 >
 {testingConn ? <RefreshCcw className="animate-spin" size={13} /> : <Server size={13} />}
 {testingConn ? 'Testando Conexão...' : 'Testar Conexão UOL'}
 </button>

 <button
 type="button"
 onClick={handleAddTenant}
 disabled={loading || testingConn}
 className="bg-[#32423D] text-white px-5 py-2 rounded font-semibold hover:bg-[#32423D]/90 flex items-center justify-center gap-2 text-xs transition-colors shadow-sm disabled:opacity-50"
 >
 {loading ? <RefreshCcw className="animate-spin" size={14} /> : <Save size={14} />}
 {loading ? 'Processando...' : 'Cadastrar e Inicializar'}
 </button>
 </div>
 </div>

 {creatingStatus && (
 <div className="md:col-span-3 p-3 bg-purple-50 border border-purple-200 rounded-lg text-xs text-purple-900 flex items-center gap-2.5 animate-pulse">
 <RefreshCcw className="animate-spin text-purple-600" size={14} />
 <span className="font-medium">{creatingStatus}</span>
 </div>
 )}
 </div>
 </div>
 )}
 
 {/* Search + Bulk Actions */}
 <div className="flex items-center gap-3 mb-4">
 <div className="relative flex-1 max-w-sm">
 <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={15} />
 <input
 type="search"
 placeholder="Pesquisar banco de dados..."
 value={tenantSearch}
 onChange={(e) => setTenantSearch(e.target.value)}
 className="w-full pl-9 pr-8 py-2 rounded-lg border border-gray-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#32423D]/20 focus:border-[#32423D] transition-all"
 />
 {tenantSearch && (
 <button onClick={() => setTenantSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-red-500 hover:text-red-700">
 <X size={14} />
 </button>
 )}
 </div>
 <label className="flex items-center gap-2 text-xs text-gray-600 font-medium cursor-pointer select-none">
  <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
  Mostrar inativos ({tenants.filter(t => !t.ativo).length})
  </label>
  {tenantSearch && (
  <span className="text-xs text-gray-500 font-medium">
  {tenants.filter(t => (showInactive || t.ativo) && (t.nome_cliente.toLowerCase().includes(tenantSearch.toLowerCase()) || t.db_name.toLowerCase().includes(tenantSearch.toLowerCase()))
 ).length} resultado(s)
 </span>
 )}
 <div className="ml-auto">
 <button
 onClick={handleSyncAllUsers}
 disabled={loading}
 className="bg-purple-600 text-white px-5 py-2 rounded-lg font-semibold hover:bg-purple-700 flex items-center gap-2 shadow-sm transition-colors text-xs"
 >
 {loading ? <RefreshCcw className="animate-spin" size={14} /> : <RefreshCcw size={14} />}
 {loading ? 'Sincronizando...' : 'Sincronizar Todos'}
 </button>
 </div>
 </div>

 {/* Tenant List */}
 <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
 {tenants
  .filter(t => showInactive || t.ativo)
  .filter(t =>
  !tenantSearch ||
 t.nome_cliente.toLowerCase().includes(tenantSearch.toLowerCase()) ||
 t.db_name.toLowerCase().includes(tenantSearch.toLowerCase())
 )
 .map(tenant => (
 <motion.div key={tenant.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-white p-4 rounded-md shadow-sm border border-gray-200 hover:border-blue-300 transition-colors flex flex-col">
 <div className="flex justify-between items-start mb-2">
 <div className="p-1.5 bg-[#E0E800]/20 rounded-md"><Server className="text-[#32423D]" size={20} /></div>
 <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${tenant.ativo ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{tenant.ativo ? 'ATIVO' : 'INATIVO'}</span>
 </div>
 <h4 className="font-bold text-base text-gray-800 truncate">{tenant.nome_cliente}</h4>
 <p className="text-gray-500 text-[10px] mb-1 font-mono truncate">{tenant.db_host} / {tenant.db_name}</p>
 {tenant.copia_banco_dados && (
 <p className="text-[#32423D] text-[10px] italic truncate mb-2" title={tenant.copia_banco_dados}>
 Backup: {tenant.copia_banco_dados}
 </p>
 )}
 <div className="mt-auto pt-3 space-y-1.5">
 <button onClick={() => handleAccessTenant(tenant)} className="w-full py-1.5 text-xs bg-[#32423D] hover:bg-[#32423D]/80 text-white rounded-md flex items-center justify-center gap-1.5 transition-colors font-medium shadow-sm"><ArrowRight size={14} /> Acessar</button>
 <button onClick={() => handleToggleTenantStatus(tenant)} disabled={loading} className={`w-full py-1.5 text-xs ${tenant.ativo ? 'bg-red-50 hover:bg-red-100 text-red-600 border border-red-100' : 'bg-green-50 hover:bg-green-100 text-green-700 border border-green-100'} rounded-md flex items-center justify-center gap-1.5 transition-colors font-medium`}><ShieldCheck size={14} /> {tenant.ativo ? 'Desativar' : 'Ativar'}</button>
 <button onClick={() => handleSyncUsers(tenant.id)} disabled={loading} className="w-full py-1.5 text-xs bg-white hover:bg-gray-50 text-gray-700 rounded-md border border-gray-200 flex items-center justify-center gap-1.5 transition-colors"><Users size={14} /> {loading ? 'Sincronizando...' : 'Usuários'}</button>
 {tenant.id !== 1 && (
 <button onClick={() => handleDeleteTenant(tenant)} disabled={loading} className="w-full py-1.5 text-xs text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-md border border-dashed border-gray-200 hover:border-red-200 flex items-center justify-center gap-1.5 transition-colors"><Trash2 size={13} /> Excluir</button>
 )}
 </div>
 </motion.div>
 ))}
 </div>
 </div>
 )
 }

 {
 activeTab === 'users' && (
 <div className="space-y-6 animate-fade-in bg-white p-6 rounded-md shadow-sm border border-gray-200">
 <h3 className="text-lg font-semibold mb-4 text-gray-800">Usuários Globais (Centralizados)</h3>
 
 <div ref={filtRef} className="py-2 flex flex-col sm:flex-row gap-4">
 <div className="relative flex-1">
 <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={15} />
 <input type="text" placeholder="Filtrar por Login..." value={userSearchLogin} onChange={(e) => setUserSearchLogin(e.target.value)} className="w-full pl-9 pr-8 py-2 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-[#32423D]/20 focus:border-[#32423D]" />
 {userSearchLogin && (
 <button onClick={() => setUserSearchLogin('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-red-500 hover:text-red-700">
 <X size={14} />
 </button>
 )}
 </div>
 <div className="relative flex-1">
 <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={15} />
 <input type="text" placeholder="Filtrar por Tenant (Banco)..." value={userSearchTenant} onChange={(e) => setUserSearchTenant(e.target.value)} className="w-full pl-9 pr-8 py-2 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-[#32423D]/20 focus:border-[#32423D]" />
 {userSearchTenant && (
 <button onClick={() => setUserSearchTenant('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-red-500 hover:text-red-700">
 <X size={14} />
 </button>
 )}
 </div>
 </div>

  <div className="overflow-auto" style={{ maxHeight: 'calc(100vh - 140px)' }}>
 <table className="w-full text-xs text-left text-gray-500">
 <thead className="bg-[#567469] text-white bg-[#567469] text-white text-xs text-white uppercase bg-[#567469]">
 <tr>
 
 <th style={{ top: 0 }} className="sticky z-10 bg-[#567469] px-4 py-1.5">Login</th>
 <th style={{ top: 0 }} className="sticky z-10 bg-[#567469] px-4 py-1.5">Superadmin</th>
  {users.some((u: any) => 'senha' in u) && <th style={{ top: 0 }} className="sticky z-10 bg-[#567469] px-4 py-1.5">Senha</th>}
 <th style={{ top: 0 }} className="sticky z-10 bg-[#567469] px-4 py-1.5">Tenant (Vínculo)</th>
 <th style={{ top: 0 }} className="sticky z-10 bg-[#567469] px-4 py-1.5">Ações</th>
 </tr>
 </thead>
 <tbody>
 {users.filter(user => {
 const loginStr = String(user.login || '').toLowerCase();
 const tenantStr = user.id_conexao_banco ? `${user.nome_cliente} ${user.db_name}`.toLowerCase() : 'global';
 const matchesLogin = !userSearchLogin || loginStr.includes(userSearchLogin.toLowerCase());
 const matchesTenant = !userSearchTenant || tenantStr.includes(userSearchTenant.toLowerCase());
 return matchesLogin && matchesTenant;
 }).map(user => (
 <tr key={user.id} className="bg-white border-b hover:bg-gray-50">
 
 <td className="px-2 py-1 font-medium text-gray-900">{user.login}</td>
 <td className="px-2 py-1">
 <span className={`px-2 py-1 rounded-full text-xs font-bold ${user.superadmin === 'S' ? 'bg-purple-100 text-purple-700' : 'bg-gray-100 text-gray-600'}`}>
 {user.superadmin === 'S' ? 'SIM' : 'NÃO'}
 </span>
 </td>
  {'senha' in (user as any) && <td className="px-2 py-1 font-mono text-gray-700">{(user as any).senha || '-'}</td>}
 <td className="px-2 py-1">
 {user.id_conexao_banco ? (
 <span className="text-[#32423D]">{user.nome_cliente} ({user.db_name})</span>
 ) : (
 <span className="text-gray-400 italic">Global (Sem Vínculo)</span>
 )}
 </td>
 <td className="px-2 py-1">
 <button
 onClick={() => handleToggleSuperadmin(user.id, user.superadmin)}
 className={`font-medium hover:underline ${user.superadmin === 'S' ? 'text-red-600' : 'text-[#32423D]'}`}
 >
 {user.superadmin === 'S' ? 'Remover Superadmin' : 'Tornar Superadmin'}
 </button>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 </div>
 )
 }

 {
 activeTab === 'schema' && (
 <div className="space-y-6 animate-fade-in">
 <div className="bg-white p-6 rounded-md shadow-sm border border-gray-200">
 <div className="flex flex-col md:flex-row items-center gap-4">
 <div className="flex-1 w-full">
 <label className="block text-xs font-medium text-gray-700 mb-1">Banco de Origem (Referência)</label>
 <select
 className="w-full p-2.5 border rounded-lg bg-gray-50"
 value={sourceDbId}
 onChange={(e) => setSourceDbId(Number(e.target.value))}
 >
 <option value="">Selecione a Origem...</option>
 {tenants.map(t => (
 <option key={t.id} value={t.id} disabled={t.id === destDbId}>{t.nome_cliente} ({t.db_name})</option>
 ))}
 </select>
 </div>
 <div className="text-gray-400 hidden md:block pt-6"><ArrowRight /></div>
 <div className="flex-1 w-full">
 <label className="block text-xs font-medium text-gray-700 mb-1">Banco de Destino (Cliente)</label>
 <select
 className="w-full p-2.5 border rounded-lg bg-purple-50 border-purple-100"
 value={destDbId}
 onChange={(e) => setDestDbId(Number(e.target.value))}
 >
 <option value="">Selecione o Destino...</option>
 {tenants.map(t => (
 <option key={t.id} value={t.id} disabled={t.id === sourceDbId}>{t.nome_cliente} ({t.db_name})</option>
 ))}
 </select>
 </div>
 <div className="pt-6">
 <button
 onClick={handleCompareSchema}
 disabled={!sourceDbId || !destDbId || sourceDbId === destDbId || comparing}
 className="px-6 py-2.5 bg-purple-600 text-white rounded-lg font-bold hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 transition-colors shadow-md shadow-purple-200"
 >
 {comparing ? <RefreshCcw className="animate-spin" size={15} /> : <GitCompare size={15} />}
 Comparar
 </button>
 </div>
 </div>
 </div>

 {hasCompared && (
 <div className="bg-white rounded-md shadow-sm border border-gray-200 overflow-hidden">
 <div className="p-4 border-b border-gray-100 bg-gray-50 flex flex-wrap justify-between items-center gap-2">
 <h3 className="font-bold text-gray-800 flex items-center gap-2">
 {schemaActions.length > 0
 ? <span className="text-amber-600 flex items-center gap-2"><AlertTriangle size={15}/> Divergências ({schemaActions.length}) · Sel.: {selectedActions.size}</span>
 : <span className="text-green-600 flex items-center gap-2"><CheckCircle size={15}/> Idênticos</span>}
 </h3>
 {schemaActions.length > 0 && (
 <div className="flex items-center gap-2 flex-wrap">
 <button onClick={fetchHistory} className="px-2 py-0.5 text-xs border border-gray-300 text-gray-600 rounded-lg hover:bg-gray-50 flex items-center gap-1"><Database size={13}/> Histórico</button>
 <button onClick={toggleSelectAll} className="px-2 py-0.5 text-xs border border-gray-300 rounded-lg hover:bg-gray-50">
 {selectedActions.size === schemaActions.length ? 'Desmarcar Todos' : 'Selecionar Todos'}
 </button>
 <button onClick={() => handleSyncSchema(true)} disabled={syncing || selectedActions.size === 0}
 className="relative overflow-hidden px-3 py-1 bg-green-600 text-white rounded-lg font-bold hover:bg-green-700 disabled:opacity-50 flex items-center gap-2">
 {syncing && (
   <div className="absolute left-0 top-0 bottom-0 bg-black/20" style={{ width: `${syncProgress}%`, transition: 'width 0.2s' }} />
 )}
 <RefreshCcw size={15} className={syncing ? 'animate-spin relative z-10' : 'relative z-10'}/>
 <span className="relative z-10">
   {syncing ? `Executando... ${syncProgress}%` : `Executar Sel. (${selectedActions.size})`}
 </span>
 </button>
 <button onClick={() => handleSyncSchema(false)} disabled={syncing}
 className="relative overflow-hidden px-3 py-1 bg-blue-600 text-white rounded-lg font-bold hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2">
 {syncing && (
   <div className="absolute left-0 top-0 bottom-0 bg-black/20" style={{ width: `${syncProgress}%`, transition: 'width 0.2s' }} />
 )}
 <span className="relative z-10">
   Todos ({schemaActions.length})
 </span>
 </button>
 </div>
 )}
 </div>

 {schemaActions.length > 0 && (
 <div className="divide-y divide-gray-100 max-h-[45vh] overflow-y-auto">
 {schemaActions.map((action: Record<string, unknown>, idx: number) => (
 <div key={idx} className={'p-3 hover:bg-gray-50 ' + (selectedActions.has(idx) ? 'bg-blue-50/40' : '')}>
 <div className="flex items-start gap-3">
 <input type="checkbox" className="mt-1 w-4 h-4 accent-blue-600 cursor-pointer shrink-0"
 checked={selectedActions.has(idx)}
 onChange={() => { const s = new Set(selectedActions); if (s.has(idx)) { s.delete(idx); } else { s.add(idx); } setSelectedActions(s); }}
 />
 <div className={'p-1.5 rounded-lg shrink-0 ' + (action.type === 'create_table' ? 'bg-[#E0E800]/40 text-[#32423D]' : 'bg-amber-100 text-amber-700')}>
 {action.type === 'create_table' ? <Database size={15}/> : <Code size={15}/>}
 </div>
 <div className="flex-1 min-w-0">
 <h4 className="font-semibold text-gray-800 flex items-center gap-2 text-xs">
 {action.description}
 <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 font-mono shrink-0">{action.type}</span>
 </h4>
 <div className="mt-1 bg-gray-900 rounded p-2 text-xs text-gray-300 font-mono overflow-x-auto whitespace-pre">{action.sql}</div>
 </div>
 </div>
 </div>
 ))}
 </div>
 )}

 {syncResults.length > 0 && (
 <div className="border-t border-gray-200 p-4 bg-gray-50">
 <h4 className="font-bold text-gray-700 mb-2 text-xs flex items-center gap-2"><CheckCircle size={15}/> Relatório de Execução</h4>
 <div className="space-y-1 max-h-48 overflow-y-auto">
 {syncResults.map((r: Record<string, unknown>, i: number) => (
 <div key={i} className={'flex items-start gap-2 text-xs rounded px-2 py-0.5 ' + (r.status === 'ok' ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800')}>
 {r.status === 'ok' ? <CheckCircle size={12} className="shrink-0 mt-0.5"/> : <XCircle size={12} className="shrink-0 mt-0.5"/>}
 <div className="min-w-0">
 <div className="font-semibold truncate">{r.description}</div>
 {r.error && <div className="text-red-600 text-[10px] mt-0.5">{r.error}</div>}
 </div>
 </div>
 ))}
 </div>
 </div>
 )}

 {schemaActions.length === 0 && syncResults.length === 0 && (
 <div className="p-10 text-center text-gray-400 flex flex-col items-center">
 <CheckCircle size={40} className="text-green-100 mb-3"/>
 <p>Banco de destino já está sincronizado com a origem.</p>
 </div>
 )}
 </div>
 )}

 {showHistory && (
 <div className="bg-white rounded-md shadow-sm border border-gray-200 overflow-hidden">
 <div className="p-4 border-b flex justify-between items-center bg-gray-50">
 <h3 className="font-bold text-gray-800 flex items-center gap-2 text-xs"><Database size={14}/> Histórico de Sincronizações</h3>
 <button onClick={() => setShowHistory(false)} className="text-gray-400 hover:text-gray-700"><XCircle size={15}/></button>
 </div>
 <div className="overflow-x-auto max-h-64">
 <table className="w-full text-xs">
 <thead className="bg-[#567469] text-white bg-[#567469] text-white bg-[#567469] text-white uppercase text-[10px]">
 <tr>
 <th className="px-2 py-1 text-left">Data</th>
 <th className="px-2 py-1 text-left">Usuário</th>
 <th className="px-2 py-1 text-left">Destino</th>
 <th className="px-2 py-1 text-left">Tipo</th>
 <th className="px-2 py-1 text-left">Status</th>
 <th className="px-2 py-1 text-left">Descrição</th>
 </tr>
 </thead>
 <tbody className="divide-y divide-gray-100">
 {history.map((h: Record<string, unknown>) => (
 <tr key={h.id} className="hover:bg-gray-50">
 <td className="px-2 py-1 text-gray-500 whitespace-nowrap">{new Date(h.data_execucao).toLocaleString('pt-BR')}</td>
 <td className="px-2 py-1 font-medium">{h.usuario}</td>
 <td className="px-2 py-1 font-mono">{h.banco_destino}</td>
 <td className="px-2 py-1 text-gray-500">{h.tipo_acao}</td>
 <td className="px-2 py-1">
 <span className={'px-1.5 py-0.5 rounded text-[10px] font-bold ' + (h.status === 'ok' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700')}>{h.status.toUpperCase()}</span>
 </td>
 <td className="px-2 py-1 max-w-xs truncate text-gray-600" title={h.descricao}>{h.descricao}</td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 </div>
 )}
 </div>
 )
 }

 {
 activeTab === 'config' && (
 <div className="bg-white rounded-md shadow-sm border border-gray-200 p-6 animate-fade-in">
 <p className="text-gray-500 mb-4">Configuração local usada apenas se a autenticação central falhar.</p>
 <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
 <div className="space-y-4">
 <div><label>Host</label><input className="border w-full p-2 rounded" value={dbConfig.host} onChange={e => setDbConfig({ ...dbConfig, host: e.target.value })} /></div>
 <div><label>User</label><input className="border w-full p-2 rounded" value={dbConfig.user} onChange={e => setDbConfig({ ...dbConfig, user: e.target.value })} /></div>
 </div>
 <div className="space-y-4">
 <div><label>Database</label><input className="border w-full p-2 rounded" value={dbConfig.database} onChange={e => setDbConfig({ ...dbConfig, database: e.target.value })} /></div>
 <div><label>Password</label><input type="password" className="border w-full p-2 rounded" value={dbConfig.password} onChange={e => setDbConfig({ ...dbConfig, password: e.target.value })} /></div>
 </div>
 </div>
 <div className="mt-6 flex justify-end gap-3">
 <button onClick={handleTestConnection} disabled={loading} className="px-6 py-2 border rounded hover:bg-gray-50">Testar</button>
 <button onClick={handleSaveConfig} disabled={loading} className="px-6 py-2 bg-[#32423D] text-white rounded hover:bg-[#32423D]/80">Salvar</button>
 </div>
 </div>
 )
 }
 {
 activeTab === 'audit' && (
 <div className="space-y-4 animate-fade-in">
 {/* Header */}
 <div className="bg-white rounded-md shadow-sm border border-gray-200 p-4">
 <div className="flex flex-wrap items-center justify-between gap-3">
 <div className="flex items-center gap-2">
 <Monitor size={15} className="text-blue-600" />
 <h3 className="font-semibold text-gray-800">Acessos ao Sistema</h3>
 <span className="text-xs text-gray-400 ml-1">— apenas informativo, registros &gt;24h podem ser excluídos</span>
 </div>
 <div className="flex items-center gap-2 flex-wrap">
 <select
 value={auditHoras}
 onChange={e => { const h = Number(e.target.value); setAuditHoras(h); fetchAuditLogs(h); }}
 className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-200"
 >
 <option value={1}>Última 1h</option>
 <option value={6}>Últimas 6h</option>
 <option value={12}>Últimas 12h</option>
 <option value={24}>Últimas 24h</option>
 <option value={48}>Últimas 48h</option>
 <option value={168}>Últimos 7 dias</option>
 </select>
 <button
 onClick={() => fetchAuditLogs()}
 disabled={loadingAudit}
 className="flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium border border-gray-200 text-gray-600 rounded-lg hover:bg-gray-50 transition-colors"
 >
 <RefreshCcw size={13} className={loadingAudit ? 'animate-spin' : ''} /> Atualizar
 </button>
 <button
 onClick={handleCleanAudit}
 className="flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium border border-red-200 text-red-600 rounded-lg hover:bg-red-50 transition-colors"
 >
 <Trash2 size={13} /> Limpar &gt;24h
 </button>
 </div>
 </div>
 </div>

 {/* Tabela */}
 <div className="bg-white rounded-md shadow-sm border border-gray-200 overflow-hidden">
 {loadingAudit ? (
 <div className="p-12 flex items-center justify-center gap-3 text-gray-400">
 <RefreshCcw size={20} className="animate-spin" />
 <span className="text-xs">Carregando registros...</span>
 </div>
 ) : auditLogs.length === 0 ? (
 <div className="p-12 flex flex-col items-center gap-3 text-gray-400">
 <Monitor size={36} strokeWidth={1.5} />
 <p className="text-xs">Nenhum acesso registrado no período</p>
 </div>
 ) : (
 <div className="overflow-auto">
 <div className="px-2 py-1 bg-gray-50 border-b border-gray-100 text-xs text-gray-500 font-medium">
 {auditLogs.length} registro(s) encontrado(s)
 </div>
 <table className="w-full">
 <thead className="bg-[#567469] text-white">
 <tr>
 <th className="px-2 py-1 text-left text-[9px] font-semibold uppercase tracking-wider">Data / Hora</th>
 <th className="px-2 py-1 text-left text-[9px] font-semibold uppercase tracking-wider">Usuário</th>
 <th className="px-2 py-1 text-left text-[9px] font-semibold uppercase tracking-wider">Empresa</th>
 <th className="px-2 py-1 text-left text-[9px] font-semibold uppercase tracking-wider">Banco</th>
 <th className="px-2 py-1 text-left text-[9px] font-semibold uppercase tracking-wider">IP</th>
 </tr>
 </thead>
 <tbody className="divide-y divide-gray-100">
 {auditLogs.map((log: Record<string, unknown>) => (
 <motion.tr
 key={log.id}
 initial={{ opacity: 0 }}
 animate={{ opacity: 1 }}
 className="hover:bg-blue-50/30 transition-colors"
 >
 <td className="px-2 py-0.5">
 <span className="text-[11px] text-gray-700 font-mono whitespace-nowrap">
 {String(log.data_formatada || (log.data_acesso ? new Date(log.data_acesso as string).toLocaleString('pt-BR') : '—'))}
 </span>
 </td>
 <td className="px-2 py-0.5">
 <span className="text-[11px] font-semibold text-[#32423D]">{log.login}</span>
 </td>
 <td className="px-2 py-0.5">
 <span className="text-[11px] text-gray-600">{log.client_name || '—'}</span>
 </td>
 <td className="px-2 py-0.5">
 <span className="text-[10px] font-mono bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded">{log.db_name || '—'}</span>
 </td>
 <td className="px-2 py-0.5">
 <span className="text-[10px] text-gray-400 font-mono">{log.ip_address || '—'}</span>
 </td>
 </motion.tr>
 ))}
 </tbody>
 </table>
 </div>
 )}
 </div>
 </div>
 )
 }
 </div >
 );
}
