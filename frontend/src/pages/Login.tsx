import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { User, Lock, Loader2, ArrowRight, ShieldCheck, Mail, Building2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';

export default function LoginPage() {
 const { login } = useAuth();
 const { addToast } = useToast();
 const [username, setUsername] = useState('');
 const [password, setPassword] = useState('');
 const [loading, setLoading] = useState(false);
 const inputRef = useRef<HTMLInputElement>(null);
 const empresaRef = useRef<HTMLInputElement>(null);

 // Cliente já cadastrado x Ainda não sou cadastrado
 const [modo, setModo] = useState<'login' | 'cadastro'>('login');
 const [cadastro, setCadastro] = useState({ nome_empresa: '', responsavel: '', email: '', telefone: '', cnpj: '', website: '' });
 const [cadastroEnviado, setCadastroEnviado] = useState(false);
 const [cadastroMsg, setCadastroMsg] = useState('');
 useEffect(() => {
 const t = setTimeout(() => { (modo === 'cadastro' ? empresaRef.current : inputRef.current)?.focus(); }, 50);
 return () => clearTimeout(t);
 }, [modo]);

 // Troca obrigatória da senha provisória (1º acesso)
 const [pendente, setPendente] = useState<{ user: any; token: string } | null>(null);
 const [novaSenha, setNovaSenha] = useState('');
 const [confirmaSenha, setConfirmaSenha] = useState('');

 const handleCadastro = async (e: React.FormEvent) => {
 e.preventDefault();
 if (cadastro.nome_empresa.trim().length < 3) {
 addToast({ type: 'error', title: 'Atenção', message: 'Informe o nome da empresa' });
 return;
 }
 if (cadastro.responsavel.trim().length < 3) {
 addToast({ type: 'error', title: 'Atenção', message: 'Informe o nome do responsável' });
 return;
 }
 if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cadastro.email.trim())) {
 addToast({ type: 'error', title: 'Atenção', message: 'Informe um e-mail válido' });
 return;
 }
 setLoading(true);
 try {
 const res = await fetch('/api/cadastro/solicitar', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify(cadastro)
 });
 const data = await res.json();
 if (data.success && data.status === 'CRIADO' && data.token) {
 // Ambiente criado: o cliente já entra, mas antes define a nova senha (1º acesso obrigatório)
 setPassword(data.senhaProvisoria || 'Admin');
 setPendente({ user: data.user, token: data.token });
 addToast({ type: 'success', title: 'Ambiente criado', message: data.message });
 } else if (data.success) {
 setCadastroMsg(data.message || '');
 setCadastroEnviado(true);
 } else {
 addToast({ type: 'error', title: 'Não foi possível enviar', message: data.message || 'Tente novamente' });
 }
 } catch {
 addToast({ type: 'error', title: 'Erro de Conexão', message: 'Falha na comunicação com o servidor' });
 } finally {
 setLoading(false);
 }
 };

 const handleTrocarSenha = async (e: React.FormEvent) => {
 e.preventDefault();
 if (!pendente) return;
 if (novaSenha.length < 8) {
 addToast({ type: 'error', title: 'Atenção', message: 'A nova senha deve ter pelo menos 8 caracteres' });
 return;
 }
 if (novaSenha !== confirmaSenha) {
 addToast({ type: 'error', title: 'Atenção', message: 'A confirmação não confere com a nova senha' });
 return;
 }
 setLoading(true);
 try {
 const res = await fetch('/api/usuario/trocar-senha', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${pendente.token}` },
 body: JSON.stringify({ senhaAtual: password, novaSenha })
 });
 const data = await res.json();
 if (data.success && data.token) {
 login({ ...pendente.user, mustChangePassword: false }, data.token);
 addToast({ type: 'success', title: 'Senha alterada', message: `Bem-vindo, ${pendente.user.nome}!` });
 window.location.href = '/dashboard';
 } else {
 addToast({ type: 'error', title: 'Não foi possível alterar', message: data.message || 'Tente novamente' });
 }
 } catch {
 addToast({ type: 'error', title: 'Erro de Conexão', message: 'Falha na comunicação com o servidor' });
 } finally {
 setLoading(false);
 }
 };

 useEffect(() => {
   // Attempt focus after animations settle
   setTimeout(() => {
     inputRef.current?.focus();
   }, 500);
 }, []);

 const handleSubmit = async (e: React.FormEvent) => {
 e.preventDefault();

 if (!username || !password) {
 addToast({ type: 'error', title: 'Atenção', message: 'Preencha usuário e senha' });
 return;
 }

 setLoading(true);
 try {
 const res = await fetch('/api/login', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ login: username, senha: password })
 });

 const data = await res.json();

 if (data.success) {
 if (data.user?.mustChangePassword) {
 // Senha provisória: não efetiva o login até a troca da senha
 setPendente({ user: data.user, token: data.token });
 addToast({ type: 'info', title: 'Primeiro acesso', message: 'Defina uma nova senha para continuar' });
 return;
 }
 login(data.user, data.token);
 addToast({ type: 'success', title: 'Bem-vindo', message: `Olá, ${data.user.nome}!` });
 window.location.href = '/dashboard';
 } else {
 addToast({ type: 'error', title: 'Acesso Negado', message: data.message || 'Credenciais inválidas' });
 }
 } catch (error) {
 console.error('Login error:', error);
 addToast({ type: 'error', title: 'Erro de Conexão', message: 'Falha na comunicação com o servidor' });
 } finally {
 setLoading(false);
 }
 };

 return (
 <div className="min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-background font-sans overflow-hidden h-full flex flex-col min-h-0">
 {/* Esquerda: Hero / Branding */}
 <div className="relative hidden lg:flex flex-col justify-between p-12 bg-primary overflow-hidden">
 {/* Elementos Decorativos de Fundo */}
 <div className="absolute top-[-20%] left-[-10%] w-[70%] h-[70%] bg-accent/20 rounded-full blur-[120px] pointer-events-none" />
 <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] bg-[#425750]/30 rounded-full blur-[100px] pointer-events-none" />
 
 <div className="relative z-10">
 <motion.div 
 initial={{ opacity: 0, x: -20 }}
 animate={{ opacity: 1, x: 0 }}
 transition={{ duration: 0.5 }}
 className="flex items-center gap-4"
 >
 <div className="bg-white/10 p-3 rounded-md border border-white/10 shadow-lg">
 <img src="/lynx-logo.png" alt="Lynx" className="w-10 h-10 object-contain" />
 </div>
 <div>
 <h2 className="text-primary-foreground font-extrabold text-2xl tracking-tight">Lynx System</h2>
 <p className="text-primary-foreground/60 text-xs font-bold uppercase tracking-widest">Enterprise Solutions</p>
 </div>
 </motion.div>
 </div>

 <div className="relative z-10 max-w-lg mt-auto mb-20">
 <motion.h1 
 initial={{ opacity: 0, y: 20 }}
 animate={{ opacity: 1, y: 0 }}
 transition={{ delay: 0.2, duration: 0.5 }}
 className="text-5xl font-extrabold text-primary-foreground leading-[1.1] tracking-tight mb-6"
 >
 Gerencie tudo <br/>
 <span className="text-accent">com inteligência.</span>
 </motion.h1>
 <motion.p 
 initial={{ opacity: 0, y: 20 }}
 animate={{ opacity: 1, y: 0 }}
 transition={{ delay: 0.3, duration: 0.5 }}
 className="text-lg text-primary-foreground/70 font-medium leading-relaxed"
 >
 O Sistema Integrado de Controle definitivo para unificar seus dados de SST, SGQ e muito mais em um único dashboard robusto.
 </motion.p>
 </div>

 <div className="relative z-10 flex items-center gap-4 text-primary-foreground/50 text-xs font-medium">
 <ShieldCheck size={15} />
 <span>Conexão Segura e Criptografada</span>
 </div>
 </div>

 {/* Direita: Formulário de Login */}
 <div className="flex flex-col justify-center px-6 py-12 lg:px-24 xl:px-32 relative">
 {/* Mobile Header (só aparece se lg:hidden) */}
 <div className="lg:hidden flex flex-col items-center mb-10 mt-[-2rem]">
 <div className="bg-primary p-4 rounded-md shadow-md mb-4 relative overflow-hidden">
 <div className="absolute inset-0 bg-gradient-to-br from-accent/20 to-transparent opacity-50" />
 <img src="/lynx-logo.png" alt="Lynx" className="w-16 h-16 object-contain relative z-10" />
 </div>
 <h2 className="text-3xl font-extrabold text-foreground tracking-tight">SINCO Web</h2>
 <p className="text-muted-foreground font-medium mt-1">Acesse sua conta</p>
 </div>

 <motion.div 
 initial={{ opacity: 0, y: 20 }}
 animate={{ opacity: 1, y: 0 }}
 transition={{ delay: 0.1, duration: 0.4 }}
 className="w-full max-w-md mx-auto"
 >
 <div className="hidden lg:block mb-8">
 <h2 className="text-3xl font-extrabold text-foreground tracking-tight">Acesse sua conta</h2>
 <p className="text-muted-foreground font-medium mt-2">Insira suas credenciais corporativas abaixo</p>
 </div>

 {/* Mensagem de Aviso Adicionada */}
 <div className="mb-6 bg-blue-50/50 border border-blue-200 rounded-lg p-4 flex items-start gap-3 shadow-sm">
 <div className="mt-0.5 text-blue-600">
 <ShieldCheck size={20} />
 </div>
 <div>
 <h3 className="font-bold text-sm text-blue-800">Aviso do Sistema</h3>
 <p className="text-xs text-blue-700/90 mt-1 font-medium leading-relaxed">
 Bem-vindo ao ambiente de produção SincoWeb. O acesso é restrito a usuários autorizados e monitorado para a sua segurança.
 </p>
 </div>
 </div>

 {/* Seleção: cliente já cadastrado / ainda não sou cadastrado */}
 {!pendente && (
 <div className="mb-6 grid grid-cols-2 gap-1 bg-muted/60 border border-border rounded-md p-1" role="radiogroup" aria-label="Tipo de acesso">
 <label className={`cursor-pointer text-center text-xs font-bold py-2.5 rounded transition-all ${modo === 'login' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
 <input type="radio" name="modo" className="sr-only" checked={modo === 'login'} onChange={() => { setModo('login'); setCadastroEnviado(false); }} />
 Cliente já cadastrado
 </label>
 <label className={`cursor-pointer text-center text-xs font-bold py-2.5 rounded transition-all ${modo === 'cadastro' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
 <input type="radio" name="modo" className="sr-only" checked={modo === 'cadastro'} onChange={() => setModo('cadastro')} />
 Ainda não sou cadastrado
 </label>
 </div>
 )}

 {/* Troca obrigatória da senha provisória */}
 {pendente && (
 <form onSubmit={handleTrocarSenha} className="space-y-5">
 <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-xs text-amber-900 font-medium leading-relaxed">
 <strong>Primeiro acesso:</strong> por segurança, defina uma nova senha pessoal para continuar (mínimo de 8 caracteres, diferente da senha provisória).
 <div className="mt-2 p-2 bg-white/70 rounded border border-amber-300">
 Seu <strong>login</strong> para os próximos acessos é: <strong className="select-all text-sm">{pendente.user?.login}</strong>
 <div className="text-[11px] font-normal">Anote este login. Ele é diferente do nome da empresa.</div>
 </div>
 </div>
 <div className="space-y-2">
 <label className="text-xs font-bold text-foreground ml-1">Nova senha</label>
 <input type="password" autoComplete="new-password" value={novaSenha} onChange={e => setNovaSenha(e.target.value)}
 className="w-full px-4 py-3 bg-card border border-border rounded-md focus:border-primary focus:ring-1 focus:ring-primary outline-none font-medium text-foreground shadow-sm" />
 </div>
 <div className="space-y-2">
 <label className="text-xs font-bold text-foreground ml-1">Confirmar nova senha</label>
 <input type="password" autoComplete="new-password" value={confirmaSenha} onChange={e => setConfirmaSenha(e.target.value)}
 className="w-full px-4 py-3 bg-card border border-border rounded-md focus:border-primary focus:ring-1 focus:ring-primary outline-none font-medium text-foreground shadow-sm" />
 </div>
 <button type="submit" disabled={loading}
 className="w-full py-3.5 bg-primary hover:bg-primary/90 text-primary-foreground rounded-md font-bold text-lg shadow-md transition-all disabled:opacity-70 flex items-center justify-center gap-3">
 {loading ? <Loader2 className="animate-spin" size={24} /> : <>Salvar nova senha e entrar<ArrowRight size={20} strokeWidth={2.5} /></>}
 </button>
 </form>
 )}

 {/* Cadastro de novo cliente */}
 {!pendente && modo === 'cadastro' && (
 cadastroEnviado ? (
 <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-5 text-sm text-emerald-900 font-medium leading-relaxed">
 <h3 className="font-bold mb-1">Cadastro recebido!</h3>
 {cadastroMsg}
 <button type="button" onClick={() => { setModo('login'); setCadastroEnviado(false); }} className="mt-4 block text-xs font-bold underline">Voltar para o login</button>
 </div>
 ) : (
 <form onSubmit={handleCadastro} className="space-y-4">
 <p className="text-xs text-muted-foreground font-medium">Informe os dados da empresa. Seu ambiente será criado automaticamente e o login e a senha provisória serão enviados para o e-mail informado. Você entra no sistema em seguida, definindo uma nova senha.</p>
 <div className="space-y-1.5">
 <label className="text-xs font-bold text-foreground ml-1">Nome da empresa *</label>
 <div className="relative"><Building2 className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" size={15} />
 <input ref={empresaRef} type="text" value={cadastro.nome_empresa} onChange={e => setCadastro({ ...cadastro, nome_empresa: e.target.value, responsavel: e.target.value })} maxLength={150} required minLength={3}
 className="w-full pl-12 pr-4 py-3 bg-card border border-border rounded-md focus:border-primary focus:ring-1 focus:ring-primary outline-none font-medium text-foreground shadow-sm" /></div>
 </div>
 <div className="space-y-1.5">
 <label className="text-xs font-bold text-foreground ml-1">E-mail para receber o login e a senha *</label>
 <div className="relative"><Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" size={15} />
 <input type="email" value={cadastro.email} onChange={e => setCadastro({ ...cadastro, email: e.target.value })} maxLength={150} autoComplete="email" required
 className="w-full pl-12 pr-4 py-3 bg-card border border-border rounded-md focus:border-primary focus:ring-1 focus:ring-primary outline-none font-medium text-foreground shadow-sm" /></div>
 </div>
 <div className="grid grid-cols-2 gap-3">
 <div className="space-y-1.5">
 <label className="text-xs font-bold text-foreground ml-1">Responsável *</label>
 <input type="text" value={cadastro.responsavel} readOnly tabIndex={-1} title="Preenchido automaticamente com o nome da empresa" maxLength={150} required minLength={3}
 className="w-full px-4 py-3 bg-muted/50 cursor-not-allowed border border-border rounded-md focus:border-primary focus:ring-1 focus:ring-primary outline-none font-medium text-foreground shadow-sm" />
 </div>
 <div className="space-y-1.5">
 <label className="text-xs font-bold text-foreground ml-1">Telefone *</label>
 <input type="tel" value={cadastro.telefone} onChange={e => setCadastro({ ...cadastro, telefone: e.target.value })} maxLength={30} required
 className="w-full px-4 py-3 bg-card border border-border rounded-md focus:border-primary focus:ring-1 focus:ring-primary outline-none font-medium text-foreground shadow-sm" />
 </div>
 </div>
 <div className="space-y-1.5">
 <label className="text-xs font-bold text-foreground ml-1">CNPJ *</label>
 <input type="text" value={cadastro.cnpj} onChange={e => setCadastro({ ...cadastro, cnpj: e.target.value })} maxLength={20} required
 className="w-full px-4 py-3 bg-card border border-border rounded-md focus:border-primary focus:ring-1 focus:ring-primary outline-none font-medium text-foreground shadow-sm" />
 </div>
 {/* Campo isca anti-robô (invisível) */}
 <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={cadastro.website}
 onChange={e => setCadastro({ ...cadastro, website: e.target.value })} className="hidden" />
 <button type="submit" disabled={loading}
 className="w-full py-3.5 bg-primary hover:bg-primary/90 text-primary-foreground rounded-md font-bold text-lg shadow-md transition-all disabled:opacity-70 flex items-center justify-center gap-3">
 {loading ? <Loader2 className="animate-spin" size={24} /> : <>Solicitar cadastro<ArrowRight size={20} strokeWidth={2.5} /></>}
 </button>
 </form>
 )
 )}

 {!pendente && modo === 'login' && (
 <form onSubmit={handleSubmit} className="space-y-6">
 <div className="space-y-2">
 <label className="text-xs font-bold text-foreground ml-1">Usuário</label>
 <div className="relative group">
 <div className="absolute left-4 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md flex items-center justify-center transition-colors">
 <User className="text-muted-foreground group-focus-within:text-primary transition-colors" size={15} strokeWidth={2} />
 </div>
 <input
 type="text"
 className="w-full pl-14 pr-4 py-3 bg-card border border-border rounded-md focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all placeholder:text-muted-foreground/50 font-medium text-foreground shadow-sm"
 placeholder="ex: admin"
 value={username}
 onChange={e => setUsername(e.target.value)}
 autoComplete="username"
 ref={inputRef}
 />
 </div>
 </div>

 <div className="space-y-2">
 <div className="flex items-center justify-between ml-1">
 <label className="text-xs font-bold text-foreground">Senha</label>
 </div>
 <div className="relative group">
 <div className="absolute left-4 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md flex items-center justify-center transition-colors">
 <Lock className="text-muted-foreground group-focus-within:text-primary transition-colors" size={15} strokeWidth={2} />
 </div>
 <input
 type="password"
 className="w-full pl-14 pr-4 py-3 bg-card border border-border rounded-md focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-all placeholder:text-muted-foreground/50 font-medium text-foreground shadow-sm"
 placeholder="••••••••"
 value={password}
 onChange={e => setPassword(e.target.value)}
 autoComplete="current-password"
 />
 </div>
 </div>

 <div className="pt-2">
 <button
 type="submit"
 disabled={loading}
 className="w-full py-3.5 bg-primary hover:bg-primary/90 text-primary-foreground rounded-md font-bold text-lg shadow-md hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-70 disabled:scale-100 flex items-center justify-center gap-3 overflow-hidden relative group"
 >
 <span className="absolute inset-0 w-full h-full bg-gradient-to-r from-transparent via-white/5 to-transparent -translate-x-[100%] group-hover:translate-x-[100%] transition-transform duration-700" />
 {loading ? (
 <Loader2 className="animate-spin" size={24} />
 ) : (
 <>
 Entrar no Sistema
 <ArrowRight size={20} strokeWidth={2.5} />
 </>
 )}
 </button>
 </div>
 </form>
 )}

 <div className="mt-12 text-center">
 <p className="text-xs font-medium text-muted-foreground/60">
 &copy; {new Date().getFullYear()} Lynx System. Todos os direitos reservados.
 </p>
 </div>
 </motion.div>
 </div>
 </div>
 );
}
