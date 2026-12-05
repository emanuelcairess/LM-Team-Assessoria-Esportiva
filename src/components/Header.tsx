import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ShieldCheck,
  UserCheck,
  Flame,
  FileText,
  Bell,
  ChevronDown,
  User,
  Activity,
  Layers,
  Sparkles,
  Database,
  Cloud,
  CloudOff,
  RefreshCw,
  Wifi,
  WifiOff,
  LogOut,
  Smartphone,
  Download,
  Sun,
  Moon,
  MoreHorizontal,
  Search,
  Keyboard,
  KeyRound,
  Crown,
  ShieldAlert,
  Users,
  X
} from 'lucide-react';
import { AthleteProfile, UserRole, ModuleType, CloudSyncStatus } from '../types';
import { soundFx } from '../utils/audio';
import { TeamLmBrand } from './TeamLmBrand';

interface HeaderProps {
  currentRole: UserRole;
  onRoleToggle?: () => void;
  canSwitchRole?: boolean;
  canSwitchAthlete?: boolean;
  canAccessAdmin?: boolean;
  onSelectModule?: (module: ModuleType) => void;
  activeModule: ModuleType;
  currentAthlete: AthleteProfile;
  athletesList: AthleteProfile[];
  onSelectAthlete: (athlete: AthleteProfile) => void;
  onOpenReportModal: () => void;
  onOpenRoomSchemaModal?: () => void;
  onOpenInstallAppModal?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenKeyboardShortcuts?: () => void;
  unreadNotificationsCount: number;
  onOpenNotifications: () => void;
  syncStatus?: CloudSyncStatus;
  onTriggerSync?: () => void;
  onToggleOnlineMode?: () => void;
  onLogout?: () => void;
  onOpenChangePassword?: () => void;
  onOpenLgpdModal?: () => void;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
}

const MODULE_TITLES: Record<ModuleType, { title: string; subtitle: string; color: string }> = {
  dashboard: {
    title: 'Dashboard Executivo',
    subtitle: 'Visão Geral & Performance Diária',
    color: '#0D1B2A'
  },
  profile: {
    title: 'Perfil & Avaliação Física',
    subtitle: 'Ficha Antropométrica e Biometria',
    color: '#1565C0'
  },
  nutrition: {
    title: 'Nutrição & Macronutrientes',
    subtitle: 'Plano Alimentar e Trocas Inteligentes',
    color: '#2E7D32'
  },
  workout: {
    title: 'Treinamento & Cardio',
    subtitle: 'Divisões A/B/C/D/E e Cronômetro de Séries',
    color: '#BF360C'
  },
  supplements: {
    title: 'Suplementação & Fórmulas',
    subtitle: 'Manipulados, Intra-Treino e Fitoterapia',
    color: '#4A148C'
  },
  recipes: {
    title: 'Receitas Fit Proteicas',
    subtitle: 'Catálogo Culinário Anabólico',
    color: '#00695C'
  },
  progress: {
    title: 'Evolução & Progresso',
    subtitle: 'Gráficos Temporais e Comparativo Visual',
    color: '#E65100'
  },
  coach_admin: {
    title: 'Manutenção de Usuários',
    subtitle: 'Gestão de Alunos, Equipe Técnica & Auditoria',
    color: '#1e293b'
  }
};

export const Header: React.FC<HeaderProps> = ({
  currentRole,
  onRoleToggle,
  canSwitchRole = false,
  canSwitchAthlete = false,
  canAccessAdmin = false,
  onSelectModule,
  activeModule,
  currentAthlete,
  athletesList,
  onSelectAthlete,
  onOpenReportModal,
  onOpenRoomSchemaModal,
  onOpenInstallAppModal,
  onOpenCommandPalette,
  onOpenKeyboardShortcuts,
  unreadNotificationsCount,
  onOpenNotifications,
  syncStatus,
  onTriggerSync,
  onToggleOnlineMode,
  onLogout,
  onOpenChangePassword,
  onOpenLgpdModal,
  theme = 'dark',
  onToggleTheme
}) => {
  const [showAthleteDropdown, setShowAthleteDropdown] = useState(false);
  const [showQuickMenu, setShowQuickMenu] = useState(false);
  const moduleInfo = MODULE_TITLES[activeModule] || MODULE_TITLES.dashboard;

  return (
    <header className="sticky top-0 z-40 w-full backdrop-blur-xl bg-white/90 dark:bg-[#0b0f19]/85 border-b border-slate-200/80 dark:border-white/10 px-3 sm:px-6 py-2.5 sm:py-3 transition-colors">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Brand Identity & Current Screen Context */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div
            className="relative group cursor-pointer shrink-0 lg:hidden"
            onClick={() => soundFx.playClick()}
            title="Team LM Consultoria Esportiva"
          >
            <TeamLmBrand size="sm" showText={false} animated />
            <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white dark:border-[#0b0f19] shadow-sm" />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <h1 className="text-sm sm:text-base md:text-lg font-bold text-slate-900 dark:text-white tracking-tight leading-none truncate">
                {moduleInfo.title}
              </h1>
              <span className="hidden md:inline-flex px-1.5 py-0.5 rounded-md text-[9px] font-bold uppercase tracking-wider bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10 shrink-0">
                LM TEAM
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate max-w-[140px] sm:max-w-[240px] md:max-w-xs mt-0.5">
              {moduleInfo.subtitle}
            </p>
          </div>
        </div>

        {/* Tablet Quick Command Search Trigger (Desktop uses WebSidebar search) */}
        {onOpenCommandPalette && (
          <button
            onClick={() => {
              soundFx.playClick();
              onOpenCommandPalette();
            }}
            className="hidden md:flex lg:hidden items-center gap-2 px-3.5 py-1.5 rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white text-xs transition max-w-xs flex-1 mx-4"
            title="Abrir busca rápida (Ctrl + K)"
          >
            <Search className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400" />
            <span className="truncate flex-1 text-left">Buscar atletas, módulos, ações...</span>
            <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-white/10 text-[10px] font-mono text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-white/10">
              ⌘K
            </kbd>
          </button>
        )}

        {/* Right Controls: Theme Toggle, Sync Pill, Notifications, Role Pill, Athlete Chip, Quick Menu */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Day / Night Theme Switcher */}
          {onToggleTheme && (
            <button
              onClick={() => {
                soundFx.playClick();
                onToggleTheme();
              }}
              className="w-9 h-9 rounded-2xl border transition flex items-center justify-center shrink-0 bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/10 dark:text-slate-200 dark:border-white/10"
              title={theme === 'dark' ? 'Mudar para Modo Claro (Light)' : 'Mudar para Modo Escuro (Dark)'}
              aria-label={theme === 'dark' ? 'Mudar para Modo Claro' : 'Mudar para Modo Escuro'}
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400 shrink-0" />
              ) : (
                <Moon className="w-4 h-4 text-blue-600 shrink-0" />
              )}
            </button>
          )}

          {/* Cloud Sync Status Pill (Desktop) */}
          {syncStatus && onTriggerSync && (
            <button
              onClick={() => {
                soundFx.playClick();
                onTriggerSync();
              }}
              className={`hidden xl:flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl text-xs font-semibold border transition ${
                !syncStatus.isOnline
                  ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40 dark:hover:bg-amber-500/25'
                  : syncStatus.pendingCount > 0
                  ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/40 dark:hover:bg-blue-500/30'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30 dark:hover:bg-emerald-500/20'
              }`}
              title={
                !syncStatus.isOnline
                  ? 'Modo Offline: Alterações salvas localmente. Clique para sincronizar.'
                  : syncStatus.pendingCount > 0
                  ? `${syncStatus.pendingCount} alterações pendentes de envio. Clique para sincronizar.`
                  : 'Sincronizado com a nuvem.'
              }
            >
              {syncStatus.isSyncing ? (
                <RefreshCw className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400 animate-spin" />
              ) : !syncStatus.isOnline ? (
                <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              ) : (
                <Cloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              )}
              <span>
                {syncStatus.isSyncing
                  ? 'Sincronizando...'
                  : !syncStatus.isOnline
                  ? 'Offline'
                  : syncStatus.pendingCount > 0
                  ? `${syncStatus.pendingCount} na Fila`
                  : 'Sincronizado'}
              </span>
              {syncStatus.pendingCount > 0 && !syncStatus.isSyncing && (
                <span className="w-2 h-2 rounded-full bg-amber-500" />
              )}
            </button>
          )}

          {/* Notifications Simulator */}
          <button
            onClick={() => {
              soundFx.playClick();
              onOpenNotifications();
            }}
            className="relative w-9 h-9 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 border border-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/10 dark:text-slate-300 dark:hover:text-white dark:border-white/10 transition flex items-center justify-center shrink-0"
            title="Lembretes e Avisos"
            aria-label="Lembretes e Avisos"
          >
            <Bell className="w-4 h-4" />
            {unreadNotificationsCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-[9px] font-bold text-white flex items-center justify-center shadow-sm">
                {unreadNotificationsCount}
              </span>
            )}
          </button>

          {/* User Role Indicator Badge (Sober Unified Pill) */}
          {currentRole === 'admin' ? (
            <div
              className="hidden sm:flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-2xl text-xs font-semibold border shrink-0 bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/[0.06] dark:text-slate-200 dark:border-white/10"
              title="Sessão de Administrador Geral (Acesso Total ao Sistema)"
            >
              <Crown className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
              <span>Administrador Geral</span>
            </div>
          ) : currentRole === 'coach' ? (
            <div
              className="hidden sm:flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-2xl text-xs font-semibold border shrink-0 bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/[0.06] dark:text-slate-200 dark:border-white/10"
              title="Sessão Profissional (Treinador/Prescritor)"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>Painel Profissional</span>
            </div>
          ) : (
            <div
              className="hidden sm:flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-2xl text-xs font-semibold border shrink-0 bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/[0.06] dark:text-slate-200 dark:border-white/10"
              title="Sessão do Aluno"
            >
              <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Portal do Aluno</span>
            </div>
          )}

          {/* Direct User Maintenance Header Button for Tablets (< lg, since desktop has WebSidebar) */}
          {canAccessAdmin && onSelectModule && (
            <button
              id="header-nav-user-maintenance"
              onClick={() => {
                soundFx.playClick();
                onSelectModule('coach_admin');
              }}
              className={`hidden md:flex lg:hidden items-center gap-1.5 px-3 py-1.5 rounded-2xl text-xs font-bold transition border ${
                activeModule === 'coach_admin'
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 dark:text-indigo-300 dark:border-indigo-500/30'
              }`}
              title="Acessar painel de manutenção de usuários (alunos e equipe)"
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>Usuários</span>
            </button>
          )}

          {/* Athlete Profile / Selector Chip */}
          <div className="relative">
            <button
              onClick={() => {
                soundFx.playClick();
                setShowAthleteDropdown(!showAthleteDropdown);
                setShowQuickMenu(false);
              }}
              className="flex items-center gap-1.5 sm:gap-2 px-1.5 sm:px-2.5 py-1 rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/10 border border-slate-200 dark:border-white/10 transition group"
              title={canSwitchAthlete ? "Trocar atleta ou ver perfil" : "Ver perfil do aluno"}
            >
              <img
                src={currentAthlete.avatar}
                alt={currentAthlete.name}
                className="w-6 h-6 sm:w-7 sm:h-7 rounded-full object-cover ring-1 ring-blue-500/40 shrink-0"
              />
              <span className="hidden sm:inline text-xs font-bold text-slate-900 dark:text-white max-w-[80px] lg:max-w-[120px] truncate">
                {currentAthlete.name.split(' ')[0]}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 group-hover:text-slate-900 dark:group-hover:text-white transition shrink-0" />
            </button>

            {/* Athlete Dropdown */}
            {showAthleteDropdown && (
              <div className="absolute right-0 mt-2 w-72 rounded-2xl liquid-glass border border-slate-200 dark:border-white/15 shadow-xl p-2.5 z-50 animate-in fade-in zoom-in-95 duration-150 bg-white dark:bg-slate-900/95">
                {canSwitchAthlete ? (
                  <>
                    <div className="px-3 py-2 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
                      <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Atletas Cadastrados</p>
                      <span className="text-[10px] font-mono text-cyan-700 dark:text-cyan-400">ID = WhatsApp</span>
                    </div>
                    <div className="py-1 space-y-1 max-h-60 overflow-y-auto">
                      {athletesList.map((ath) => (
                        <button
                          key={ath.id}
                          onClick={() => {
                            soundFx.playClick();
                            onSelectAthlete(ath);
                            setShowAthleteDropdown(false);
                          }}
                          className={`w-full flex items-center gap-2.5 p-2 rounded-xl text-left transition ${
                            currentAthlete.id === ath.id
                              ? 'bg-blue-50 dark:bg-blue-600/25 text-blue-900 dark:text-white border border-blue-200 dark:border-blue-500/40 font-bold'
                              : 'hover:bg-slate-100 dark:hover:bg-white/5 text-slate-800 dark:text-slate-300'
                          }`}
                        >
                          <img src={ath.avatar} alt={ath.name} className="w-8 h-8 rounded-full object-cover shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-bold truncate text-slate-900 dark:text-white">{ath.name}</p>
                            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">{ath.phone || '(11) 98765-4321'}</p>
                          </div>
                          {currentAthlete.id === ath.id && (
                            <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400 shrink-0" />
                          )}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="p-2 space-y-3">
                    <div className="flex items-center gap-3 pb-2 border-b border-slate-200 dark:border-white/10">
                      <img
                        src={currentAthlete.avatar}
                        alt={currentAthlete.name}
                        className="w-10 h-10 rounded-full object-cover ring-2 ring-blue-500/30"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{currentAthlete.name}</p>
                        <p className="text-[10px] text-cyan-700 dark:text-cyan-400 font-mono truncate">{currentAthlete.phone || 'Aluno Team LM'}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{currentAthlete.category} • {currentAthlete.goal}</p>
                      </div>
                    </div>
                  </div>
                )}

                {canAccessAdmin && onSelectModule && (
                  <div className="pt-2 border-t border-slate-200 dark:border-white/10">
                    <button
                      id="dropdown-user-maintenance"
                      onClick={() => {
                        soundFx.playClick();
                        setShowAthleteDropdown(false);
                        onSelectModule('coach_admin');
                      }}
                      className="w-full flex items-center justify-center gap-2 p-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 dark:text-indigo-300 dark:border-indigo-500/30 text-xs font-bold transition mb-1"
                    >
                      <ShieldAlert className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>Manutenção de Usuários (Painel)</span>
                    </button>
                  </div>
                )}

                {onOpenChangePassword && (
                  <div className={`pt-2 ${canAccessAdmin ? '' : 'border-t border-slate-200 dark:border-white/10'}`}>
                    <button
                      onClick={() => {
                        soundFx.playClick();
                        setShowAthleteDropdown(false);
                        onOpenChangePassword();
                      }}
                      className="w-full flex items-center justify-center gap-2 p-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/20 text-xs font-bold transition mb-1"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Alterar Minha Senha</span>
                    </button>
                  </div>
                )}

                {onLogout && (
                  <div className={`pt-2 ${onOpenChangePassword || canAccessAdmin ? '' : 'mt-1 border-t border-slate-200 dark:border-white/10'}`}>
                    <button
                      onClick={() => {
                        soundFx.playClick();
                        setShowAthleteDropdown(false);
                        onLogout();
                      }}
                      className="w-full flex items-center justify-center gap-2 p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/20 text-xs font-bold transition"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sair da Conta</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Quick Overflow Menu ("...") for All Actions */}
          <div className="relative">
            <button
              onClick={() => {
                soundFx.playClick();
                setShowQuickMenu(!showQuickMenu);
                setShowAthleteDropdown(false);
              }}
              className="w-9 h-9 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 border border-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/10 dark:text-slate-300 dark:hover:text-white dark:border-white/10 transition flex items-center justify-center shrink-0"
              title="Mais opções"
              aria-label="Mais opções"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {/* Quick Actions Dropdown */}
            {showQuickMenu && (
              <div className="absolute right-0 mt-2 w-64 rounded-2xl liquid-glass border border-slate-200 dark:border-white/15 shadow-xl p-2.5 z-50 animate-in fade-in zoom-in-95 duration-150 bg-white dark:bg-slate-900/95 space-y-1">
                <div className="px-3 py-1.5 border-b border-slate-200 dark:border-white/10">
                  <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Ações Rápidas</p>
                </div>

                {canAccessAdmin && onSelectModule && (
                  <button
                    id="quick-menu-user-maintenance"
                    onClick={() => {
                      soundFx.playClick();
                      setShowQuickMenu(false);
                      onSelectModule('coach_admin');
                    }}
                    className="w-full flex items-center gap-2.5 p-2 rounded-xl text-left text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/10 dark:hover:bg-indigo-500/20 transition border border-indigo-200 dark:border-indigo-500/25"
                  >
                    <ShieldAlert className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>Manutenção de Usuários &amp; Equipe</span>
                  </button>
                )}

                {onOpenKeyboardShortcuts && (
                  <button
                    onClick={() => {
                      soundFx.playClick();
                      setShowQuickMenu(false);
                      onOpenKeyboardShortcuts();
                    }}
                    className="w-full flex items-center gap-2.5 p-2 rounded-xl text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition"
                  >
                    <Keyboard className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>Atalhos de Teclado (?)</span>
                  </button>
                )}

                {onOpenInstallAppModal && (
                  <button
                    onClick={() => {
                      soundFx.playClick();
                      setShowQuickMenu(false);
                      onOpenInstallAppModal();
                    }}
                    className="w-full flex items-center gap-2.5 p-2 rounded-xl text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition"
                  >
                    <Smartphone className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                    <span>Instalar no Celular (PWA)</span>
                  </button>
                )}

                <button
                  onClick={() => {
                    soundFx.playClick();
                    setShowQuickMenu(false);
                    onOpenReportModal();
                  }}
                  className="w-full flex items-center gap-2.5 p-2 rounded-xl text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition"
                >
                  <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>Visualizar Laudo PDF</span>
                </button>

                {onOpenRoomSchemaModal && (
                  <button
                    onClick={() => {
                      soundFx.playClick();
                      setShowQuickMenu(false);
                      onOpenRoomSchemaModal();
                    }}
                    className="w-full flex items-center gap-2.5 p-2 rounded-xl text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition"
                  >
                    <Database className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                    <span>Room &amp; Sync Database</span>
                  </button>
                )}

                {syncStatus && onTriggerSync && (
                  <button
                    onClick={() => {
                      soundFx.playClick();
                      setShowQuickMenu(false);
                      onTriggerSync();
                    }}
                    className="w-full flex items-center justify-between p-2 rounded-xl text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition"
                  >
                    <div className="flex items-center gap-2.5">
                      {syncStatus.isOnline ? (
                        <Cloud className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      )}
                      <span>{syncStatus.isOnline ? 'Sincronizar Nuvem' : 'Modo Offline'}</span>
                    </div>
                    {syncStatus.pendingCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full text-[9px] bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30">
                        {syncStatus.pendingCount}
                      </span>
                    )}
                  </button>
                )}

                {onOpenLgpdModal && (
                  <button
                    onClick={() => {
                      soundFx.playClick();
                      setShowQuickMenu(false);
                      onOpenLgpdModal();
                    }}
                    className="w-full flex items-center gap-2.5 p-2 rounded-xl text-left text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-slate-100 dark:hover:bg-white/5 transition"
                  >
                    <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                    <span>Privacidade &amp; Meus Dados (LGPD)</span>
                  </button>
                )}

                {onOpenChangePassword && (
                  <button
                    onClick={() => {
                      soundFx.playClick();
                      setShowQuickMenu(false);
                      onOpenChangePassword();
                    }}
                    className="w-full flex items-center gap-2.5 p-2 rounded-xl text-left text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/5 transition"
                  >
                    <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>Alterar Minha Senha</span>
                  </button>
                )}

                {onLogout && (
                  <div className="pt-1.5 mt-1 border-t border-slate-200 dark:border-white/10">
                    <button
                      onClick={() => {
                        soundFx.playClick();
                        setShowQuickMenu(false);
                        onLogout();
                      }}
                      className="w-full flex items-center gap-2.5 p-2 rounded-xl text-left text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition"
                    >
                      <LogOut className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                      <span>Sair da Conta</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
