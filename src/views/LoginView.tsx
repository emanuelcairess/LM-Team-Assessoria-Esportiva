import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Mail,
  Phone,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Smartphone,
  User,
  ShieldAlert,
  KeyRound,
  Sun,
  Moon,
  Send,
  HelpCircle,
  X,
  Sparkles,
  Copy,
  Check,
  ExternalLink,
  MessageSquare
} from 'lucide-react';
import { AthleteProfile, PrescriberProfile } from '../types';
import { soundFx } from '../utils/audio';
import {
  auth,
  signInWithEmailAndPassword,
  sendPasswordResetEmail
} from '../lib/firebase';
import { adminService } from '../services/adminService';

interface LoginViewProps {
  athletesList: AthleteProfile[];
  prescribersList: PrescriberProfile[];
  onLoginSuccess: (athlete: AthleteProfile, firebaseUid?: string) => void;
  onPrescriberLoginSuccess: (prescriber: PrescriberProfile, firebaseUid?: string) => void;
  onUpdatePrescriberPassword?: (prescriberId: string, newPassword: string) => void;
  onEnterAsCoach?: () => void;
  onOpenInstallApp?: () => void;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
}

type PortalArea = 'athlete' | 'prescriber';
type PrescriberAuthMode = 'login' | 'forgot_password';

export const LoginView: React.FC<LoginViewProps> = ({
  athletesList,
  prescribersList,
  onLoginSuccess,
  onPrescriberLoginSuccess,
  onOpenInstallApp,
  theme = 'dark',
  onToggleTheme
}) => {
  // Primary portal area: Aluno vs Prescritor & Admin
  const [portalArea, setPortalArea] = useState<PortalArea>('athlete');

  // Prescriber submode
  const [prescriberAuthMode, setPrescriberAuthMode] = useState<PrescriberAuthMode>('login');

  // Prescriber form fields (Email + Senha)
  const [prescriberEmail, setPrescriberEmail] = useState<string>('');
  const [prescriberPassword, setPrescriberPassword] = useState<string>('');
  const [showPrescriberPassword, setShowPrescriberPassword] = useState<boolean>(false);

  // Athlete form fields (Telefone + Senha do Prescritor)
  const [athletePhone, setAthletePhone] = useState<string>('');
  const [athletePassword, setAthletePassword] = useState<string>('');
  const [showAthletePassword, setShowAthletePassword] = useState<boolean>(false);

  // Status & Feedback
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState<boolean>(false);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState<boolean>(false);

  // Phone number mask: (99) 99999-9999
  const formatPhoneNumber = (value: string): string => {
    const cleanDigits = value.replace(/\D/g, '').slice(0, 11);
    if (cleanDigits.length === 0) return '';
    if (cleanDigits.length <= 2) return `(${cleanDigits}`;
    if (cleanDigits.length <= 7) return `(${cleanDigits.slice(0, 2)}) ${cleanDigits.slice(2)}`;
    return `(${cleanDigits.slice(0, 2)}) ${cleanDigits.slice(2, 7)}-${cleanDigits.slice(7, 11)}`;
  };

  // ============================================================================
  // 1. ATLETA: LOGIN EXCLUSIVO VIA FIREBASE AUTHENTICATION
  // ============================================================================
  const handleAthleteLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    soundFx.playClick();
    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanInputPhone = athletePhone.replace(/\D/g, '');
    if (cleanInputPhone.length < 8) {
      soundFx.playAlert();
      setErrorMessage('Informe um número de telefone com DDD válido no formato (99) 99999-9999.');
      return;
    }

    if (!athletePassword.trim()) {
      soundFx.playAlert();
      setErrorMessage('Informe sua senha de acesso.');
      return;
    }

    setIsAuthenticating(true);

    try {
      // Unified login strictly via Firebase Auth & Authoritative Backend Validation
      const res = await adminService.athleteLogin(cleanInputPhone, athletePassword.trim());
      if (res.success && res.athlete) {
        soundFx.playSuccess();
        onLoginSuccess(res.athlete, res.uid);
        return;
      }

      soundFx.playAlert();
      setErrorMessage(res.error || 'Telefone ou senha incorretos.');
    } catch (err: any) {
      soundFx.playAlert();
      setErrorMessage('Erro ao autenticar. Verifique seus dados ou contate seu prescritor.');
    } finally {
      setIsAuthenticating(false);
    }
  };

  // ============================================================================
  // 2. PRESCRITOR / ADMIN: LOGIN UNIFICADO EM FIREBASE AUTHENTICATION
  // ============================================================================
  const handlePrescriberLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    soundFx.playClick();
    setErrorMessage(null);
    setSuccessMessage(null);

    const email = prescriberEmail.toLowerCase().trim();
    const password = prescriberPassword;

    if (!email || !email.includes('@')) {
      soundFx.playAlert();
      setErrorMessage('Informe um endereço de e-mail corporativo válido.');
      return;
    }

    if (!password) {
      soundFx.playAlert();
      setErrorMessage('Informe a senha de acesso da sua conta.');
      return;
    }

    setIsAuthenticating(true);

    try {
      // Unified login strictly via Firebase Auth & Authoritative Backend Validation
      const res = await adminService.prescriberLogin(email, password);
      if (res.success && res.profile) {
        soundFx.playSuccess();
        onPrescriberLoginSuccess(res.profile, res.uid);
        return;
      }

      soundFx.playAlert();
      setErrorMessage(res.error || 'E-mail ou senha incorretos.');
    } catch (err: any) {
      soundFx.playAlert();
      setErrorMessage('Erro ao autenticar. Verifique seus dados ou utilize a recuperação de senha.');
    } finally {
      setIsAuthenticating(false);
    }
  };

  // ============================================================================
  // 3. PRESCRITOR: RECUPERAÇÃO DE SENHA OFICIAL (APENAS E-MAIL VERIFICADO)
  // ============================================================================
  const handlePrescriberPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    soundFx.playClick();
    setErrorMessage(null);
    setSuccessMessage(null);

    const email = prescriberEmail.trim();
    if (!email || !email.includes('@')) {
      soundFx.playAlert();
      setErrorMessage('Informe o e-mail cadastrado para envio do link de recuperação.');
      return;
    }

    setIsAuthenticating(true);
    try {
      const res = await adminService.requestPasswordReset(email);
      soundFx.playSuccess();
      setSuccessMessage(
        res.message || 'Se o e-mail estiver cadastrado no sistema, o link para redefinição foi enviado. Verifique a caixa de entrada e a pasta de Spam/Lixo Eletrônico.'
      );
    } catch (err) {
      soundFx.playSuccess();
      setSuccessMessage('Solicitação de recuperação processada. Verifique sua caixa de entrada e pasta de Spam.');
    } finally {
      setIsAuthenticating(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden">
      {/* Main Glass Card */}
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="w-full max-w-md rounded-3xl liquid-glass border border-slate-200 dark:border-white/10 p-6 sm:p-8 shadow-xl dark:shadow-2xl relative z-10 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 space-y-6"
      >
        {/* Top Bar: Brand, Theme Toggle & Help */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 to-cyan-500 flex items-center justify-center shadow-sm">
              <span className="keep-white text-white font-black text-xs tracking-wider">LM</span>
            </div>
            <div>
              <span className="text-xs font-extrabold tracking-tight text-slate-900 dark:text-white block">LM TEAM</span>
              <span className="text-[9px] text-blue-600 dark:text-cyan-400 font-bold uppercase tracking-widest block -mt-0.5">
                Consultoria de Alta Performance
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white flex items-center justify-center transition shrink-0"
                title={theme === 'dark' ? 'Mudar para modo claro' : 'Mudar para modo escuro'}
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-amber-400 shrink-0" />
                ) : (
                  <Moon className="w-4 h-4 text-slate-700 shrink-0" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundFx.playClick();
                setIsHelpModalOpen(true);
              }}
              className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white flex items-center justify-center transition shrink-0"
              title="Informações de Acesso"
            >
              <HelpCircle className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
            </button>
          </div>
        </div>

        {/* Header / Subtitle */}
        <div className="text-center space-y-1">
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            {portalArea === 'prescriber' ? 'Acesso da Equipe Técnica' : 'Portal do Aluno'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {portalArea === 'prescriber'
              ? 'Painel restrito para Head Coach, Nutricionistas, Médicos e Administradores.'
              : 'Entre com seu telefone e a senha gerada pelo seu treinador/prescritor.'}
          </p>
        </div>

        {/* Portal Area Switcher (Aluno vs Prescritor/Admin) */}
        <div className="flex items-center p-1 rounded-2xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10">
          <button
            type="button"
            onClick={() => {
              soundFx.playClick();
              setPortalArea('athlete');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 ${
              portalArea === 'athlete'
                ? 'keep-white bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <User className="w-4 h-4" />
            <span>Sou Aluno</span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundFx.playClick();
              setPortalArea('prescriber');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 ${
              portalArea === 'prescriber'
                ? 'keep-white bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <ShieldAlert
              className={`w-4 h-4 ${
                portalArea === 'prescriber' ? 'text-white' : 'text-slate-500 dark:text-slate-400'
              }`}
            />
            <span>Prescritor & Admin</span>
          </button>
        </div>

        {/* Feedback Banners */}
        <AnimatePresence>
          {errorMessage && (
            <motion.div
              initial={{ opacity: 0, height: 0, marginBottom: 0 }}
              animate={{ opacity: 1, height: 'auto', marginBottom: 12 }}
              exit={{ opacity: 0, height: 0, marginBottom: 0 }}
              className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="leading-tight">{errorMessage}</span>
            </motion.div>
          )}

          {successMessage && (
            <motion.div
              initial={{ opacity: 0, height: 0, marginBottom: 0 }}
              animate={{ opacity: 1, height: 'auto', marginBottom: 12 }}
              exit={{ opacity: 0, height: 0, marginBottom: 0 }}
              className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-start gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
              <span className="leading-tight">{successMessage}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ======================================================== */}
        {/* ATHLETE AUTHENTICATION: TELEFONE + SENHA DO PRESCRITOR   */}
        {/* ======================================================== */}
        {portalArea === 'athlete' && (
          <form onSubmit={handleAthleteLogin} className="space-y-4">
            {/* Telefone / WhatsApp */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                  <span>Telefone Celular (WhatsApp)</span>
                </span>
                <span className="text-[10px] text-blue-600 dark:text-cyan-400 font-mono">ID de Acesso</span>
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <Phone className="w-4 h-4 text-blue-600/80 dark:text-cyan-400/80" />
                </div>
                <input
                  type="tel"
                  value={athletePhone}
                  onChange={(e) => {
                    setAthletePhone(formatPhoneNumber(e.target.value));
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="(11) 98765-4321"
                  maxLength={15}
                  required
                  autoFocus
                  className="w-full pl-10 pr-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900/90 border border-slate-300 dark:border-white/15 focus:border-blue-500 dark:focus:border-cyan-400 focus:ring-2 focus:ring-blue-500/20 text-slate-900 dark:text-white font-mono text-sm tracking-wide transition placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
                />
              </div>
            </div>

            {/* Senha de Acesso Gerada pelo Prescritor */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                  <span>Senha de Acesso</span>
                </label>
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  Fornecida pelo Prescritor
                </span>
              </div>

              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <KeyRound className="w-4 h-4 text-blue-600/80 dark:text-cyan-400/80" />
                </div>
                <input
                  type={showAthletePassword ? 'text' : 'password'}
                  value={athletePassword}
                  onChange={(e) => {
                    setAthletePassword(e.target.value);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="Senha fornecida pelo treinador"
                  required
                  className="w-full pl-10 pr-11 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900/90 border border-slate-300 dark:border-white/15 focus:border-blue-500 dark:focus:border-cyan-400 focus:ring-2 focus:ring-blue-500/20 text-slate-900 dark:text-white text-sm transition placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    soundFx.playClick();
                    setShowAthletePassword(!showAthletePassword);
                  }}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-700 dark:hover:text-white transition"
                  title={showAthletePassword ? 'Ocultar senha' : 'Ver senha'}
                >
                  {showAthletePassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Explanatory security callout */}
            <div className="p-3 rounded-2xl bg-blue-50 dark:bg-cyan-500/10 border border-blue-200 dark:border-cyan-500/20 text-blue-800 dark:text-cyan-300 text-[11px] flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-blue-600 dark:text-cyan-400" />
              <span>
                O cadastro e senha de acesso são gerados exclusivamente pelo seu treinador ou nutricionista.
              </span>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isAuthenticating}
              className="keep-white w-full py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm tracking-wide shadow-md shadow-blue-600/20 active:scale-[0.99] transition flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {isAuthenticating ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Validando Acesso do Aluno...</span>
                </>
              ) : (
                <>
                  <span>Entrar na Consultoria</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        {/* ======================================================== */}
        {/* PRESCRIBER & ADMIN AUTHENTICATION (EMAIL + FIREBASE AUTH) */}
        {/* ======================================================== */}
        {portalArea === 'prescriber' && (
          <div className="space-y-4">
            {prescriberAuthMode === 'login' ? (
              <form onSubmit={handlePrescriberLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                    <span>E-mail Corporativo</span>
                  </label>

                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <Mail className="w-4 h-4 text-blue-600/80 dark:text-cyan-400/80" />
                    </div>
                    <input
                      type="email"
                      value={prescriberEmail}
                      onChange={(e) => {
                        setPrescriberEmail(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder="seu.email@lmteam.com.br"
                      required
                      autoFocus
                      className="w-full pl-10 pr-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900/90 border border-slate-300 dark:border-white/15 focus:border-blue-500 dark:focus:border-cyan-400 focus:ring-2 focus:ring-blue-500/20 text-slate-900 dark:text-white text-sm transition placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                      <span>Senha de Acesso Profissional</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        soundFx.playClick();
                        setErrorMessage(null);
                        setSuccessMessage(null);
                        setPrescriberAuthMode('forgot_password');
                      }}
                      className="text-[10px] text-blue-600 hover:text-blue-500 dark:text-cyan-400 dark:hover:text-cyan-300 font-semibold transition"
                    >
                      Redefinir senha
                    </button>
                  </div>

                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <KeyRound className="w-4 h-4 text-blue-600/80 dark:text-cyan-400/80" />
                    </div>
                    <input
                      type={showPrescriberPassword ? 'text' : 'password'}
                      value={prescriberPassword}
                      onChange={(e) => {
                        setPrescriberPassword(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder="Senha do Firebase Authentication"
                      required
                      className="w-full pl-10 pr-11 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900/90 border border-slate-300 dark:border-white/15 focus:border-blue-500 dark:focus:border-cyan-400 focus:ring-2 focus:ring-blue-500/20 text-slate-900 dark:text-white text-sm transition placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        soundFx.playClick();
                        setShowPrescriberPassword(!showPrescriberPassword);
                      }}
                      className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-700 dark:hover:text-white transition"
                      title={showPrescriberPassword ? 'Ocultar senha' : 'Ver senha'}
                    >
                      {showPrescriberPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isAuthenticating}
                  className="keep-white w-full py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm tracking-wide shadow-md shadow-blue-600/20 active:scale-[0.99] transition flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {isAuthenticating ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Autenticando Prescritor...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Entrar no Painel Profissional</span>
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handlePrescriberPasswordReset} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    E-mail do Prescritor / Administrador
                  </label>
                  <input
                    type="email"
                    value={prescriberEmail}
                    onChange={(e) => {
                      setPrescriberEmail(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder="seu.email@lmteam.com.br"
                    required
                    autoFocus
                    className="w-full px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900/90 border border-slate-300 dark:border-white/15 focus:border-blue-500 dark:focus:border-cyan-400 text-slate-900 dark:text-white text-sm outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMessage(null);
                      setSuccessMessage(null);
                      setPrescriberAuthMode('login');
                    }}
                    className="px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-300 text-xs font-bold transition"
                  >
                    Voltar
                  </button>

                  <button
                    type="submit"
                    disabled={isAuthenticating || !prescriberEmail.trim()}
                    className="keep-white flex-1 py-3 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-md shadow-blue-600/20 flex items-center justify-center gap-2 disabled:opacity-50 transition"
                  >
                    {isAuthenticating ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        <span>Enviando...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>Enviar Link por E-mail</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="text-[11px] text-slate-600 dark:text-slate-400 text-center leading-relaxed">
                  O e-mail oficial de redefinição é enviado pelo Firebase Auth. Caso não localize na caixa principal, consulte a pasta de <strong className="text-slate-800 dark:text-slate-300 font-semibold">Spam ou Lixo Eletrônico</strong>.
                </p>
              </form>
            )}
          </div>
        )}

        {/* PWA Install Button */}
        {onOpenInstallApp && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => {
                soundFx.playClick();
                onOpenInstallApp();
              }}
              className="px-4 py-2 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-800 dark:text-cyan-300 border border-slate-200 dark:border-white/15 text-xs font-bold transition shadow-sm flex items-center gap-2"
            >
              <Smartphone className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
              <span>Instalar Aplicativo no Celular (PWA)</span>
            </button>
          </div>
        )}

        {/* Security Badge */}
        <div className="flex items-center justify-center gap-2 text-center text-xs text-slate-500 dark:text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-teal-400" />
          <span>LM Team Consultoria • Acesso Seguro Zero-Trust</span>
        </div>
      </motion.div>

      {/* Help Modal */}
      <AnimatePresence>
        {isHelpModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsHelpModalOpen(false)}
              className="fixed inset-0 bg-slate-950/50 dark:bg-slate-950/80 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="relative w-full max-w-md rounded-3xl liquid-glass border border-slate-200 dark:border-white/15 p-6 shadow-2xl bg-white dark:bg-[#111827]/95 text-slate-900 dark:text-slate-100 z-10 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Como Funciona o Acesso?</h3>
                </div>
                <button
                  onClick={() => setIsHelpModalOpen(false)}
                  className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs text-slate-700 dark:text-slate-300">
                <div className="p-3 rounded-xl bg-blue-50 dark:bg-cyan-500/10 border border-blue-200 dark:border-cyan-500/20 space-y-1">
                  <p className="font-bold text-blue-800 dark:text-cyan-300">📱 Acesso do Aluno:</p>
                  <p>
                    O acesso do atleta é realizado unicamente com o <strong>Telefone/WhatsApp</strong> e a <strong>Senha gerada pelo seu prescritor</strong> no momento da sua matrícula ou avaliação.
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 space-y-1">
                  <p className="font-bold text-indigo-800 dark:text-indigo-300">🛡️ Acesso de Prescritores & Admins:</p>
                  <p>
                    Profissionais e Administradores autenticam-se com <strong>E-mail corporativo</strong> e <strong>Senha oficial</strong> via Firebase Authentication.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsHelpModalOpen(false)}
                className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/15 text-slate-800 dark:text-white text-xs font-bold transition"
              >
                Entendi
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
