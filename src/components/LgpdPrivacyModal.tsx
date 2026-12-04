import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileJson,
  Info,
  Loader2,
  Lock,
  Scale,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
  X
} from 'lucide-react';
import { LGPD_CURRENT_VERSION, LGPD_PRIVACY_VERSION } from '../config/lgpd';
import { useAccessibleModal } from '../hooks/useAccessibleModal';
import type { AthleteProfile, PrescriberProfile } from '../types';
import { soundFx } from '../utils/audio';

export interface LgpdPrivacyModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUserUid: string;
  currentUserName: string;
  isAdmin: boolean;
  athletesList: AthleteProfile[];
  prescribersList: PrescriberProfile[];
  onExportData: (subjectUid?: string) => Promise<{ success: boolean; error?: string }>;
  onAnonymizeUser?: (targetUid: string, reason: string) => Promise<{ success: boolean; error?: string }>;
}

interface FeedbackMessage {
  type: 'success' | 'error';
  text: string;
}

interface SelectableSubject {
  key: string;
  uid: string;
  name: string;
  email: string;
  categoryLabel: string;
  group: 'athlete' | 'prescriber';
}

type PrivacyTab = 'portability' | 'anonymize';

const ANONYMIZE_CONFIRM_KEYWORD = 'ANONIMIZAR';
const MIN_REASON_LENGTH = 5;

export const LgpdPrivacyModal: React.FC<LgpdPrivacyModalProps> = ({
  isOpen,
  onClose,
  currentUserUid,
  currentUserName,
  isAdmin,
  athletesList,
  prescribersList,
  onExportData,
  onAnonymizeUser
}) => {
  const [activeTab, setActiveTab] = useState<PrivacyTab>('portability');

  // Portability state
  const [isExportingSelf, setIsExportingSelf] = useState<boolean>(false);
  const [selfFeedback, setSelfFeedback] = useState<FeedbackMessage | null>(null);
  const [exportSubjectUid, setExportSubjectUid] = useState<string>('');
  const [isExportingSubject, setIsExportingSubject] = useState<boolean>(false);
  const [subjectFeedback, setSubjectFeedback] = useState<FeedbackMessage | null>(null);

  // Anonymization state (Admin only)
  const [anonymizeTargetUid, setAnonymizeTargetUid] = useState<string>('');
  const [anonymizeReason, setAnonymizeReason] = useState<string>('');
  const [anonymizeConfirmText, setAnonymizeConfirmText] = useState<string>('');
  const [isAnonymizing, setIsAnonymizing] = useState<boolean>(false);
  const [anonymizeFeedback, setAnonymizeFeedback] = useState<FeedbackMessage | null>(null);

  const handleClose = useCallback(() => {
    soundFx.playClick();
    onClose();
  }, [onClose]);

  const { modalRef } = useAccessibleModal({ isOpen, onClose: handleClose });

  // Reset transient state when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setActiveTab('portability');
    setIsExportingSelf(false);
    setSelfFeedback(null);
    setExportSubjectUid('');
    setIsExportingSubject(false);
    setSubjectFeedback(null);
    setAnonymizeTargetUid('');
    setAnonymizeReason('');
    setAnonymizeConfirmText('');
    setIsAnonymizing(false);
    setAnonymizeFeedback(null);
  }, [isOpen]);

  // Ensure non-admins cannot remain on admin-only tab
  useEffect(() => {
    if (!isAdmin && activeTab === 'anonymize') {
      setActiveTab('portability');
    }
  }, [isAdmin, activeTab]);

  const athletesWithUid = useMemo<SelectableSubject[]>(() => {
    return athletesList
      .filter((athlete): athlete is AthleteProfile & { firebaseUid: string } =>
        Boolean(athlete.firebaseUid && athlete.firebaseUid.trim().length > 0)
      )
      .map((athlete) => ({
        key: `athlete-${athlete.id}-${athlete.firebaseUid.trim()}`,
        uid: athlete.firebaseUid.trim(),
        name: athlete.name || 'Atleta sem nome',
        email: athlete.email || '',
        categoryLabel: athlete.category || 'Atleta',
        group: 'athlete' as const
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [athletesList]);

  const prescribersWithUid = useMemo<SelectableSubject[]>(() => {
    return prescribersList
      .filter((prescriber): prescriber is PrescriberProfile & { firebaseUid: string } =>
        Boolean(prescriber.firebaseUid && prescriber.firebaseUid.trim().length > 0)
      )
      .map((prescriber) => ({
        key: `prescriber-${prescriber.id}-${prescriber.firebaseUid.trim()}`,
        uid: prescriber.firebaseUid.trim(),
        name: prescriber.name || 'Profissional sem nome',
        email: prescriber.email || '',
        categoryLabel: prescriber.roleType || 'Equipe Técnica',
        group: 'prescriber' as const
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [prescribersList]);

  const allSubjectsByUid = useMemo(() => {
    const map = new Map<string, SelectableSubject>();
    for (const item of [...athletesWithUid, ...prescribersWithUid]) {
      if (!map.has(item.uid)) {
        map.set(item.uid, item);
      }
    }
    return map;
  }, [athletesWithUid, prescribersWithUid]);

  if (!isOpen) return null;

  const normalizedCurrentUid = currentUserUid.trim();
  const normalizedExportSubjectUid = exportSubjectUid.trim();
  const normalizedAnonymizeUid = anonymizeTargetUid.trim();
  const trimmedReason = anonymizeReason.trim();

  const isSelfTarget =
    normalizedAnonymizeUid.length > 0 && normalizedAnonymizeUid === normalizedCurrentUid;
  const isReasonValid = trimmedReason.length >= MIN_REASON_LENGTH;
  const isConfirmValid = anonymizeConfirmText === ANONYMIZE_CONFIRM_KEYWORD;

  const matchedExportSubject = normalizedExportSubjectUid
    ? allSubjectsByUid.get(normalizedExportSubjectUid)
    : undefined;
  const matchedAnonymizeSubject = normalizedAnonymizeUid
    ? allSubjectsByUid.get(normalizedAnonymizeUid)
    : undefined;

  const canSubmitAnonymize =
    isAdmin &&
    Boolean(onAnonymizeUser) &&
    normalizedAnonymizeUid.length > 0 &&
    !isSelfTarget &&
    isReasonValid &&
    isConfirmValid &&
    !isAnonymizing;

  const handleExportSelf = async () => {
    if (isExportingSelf || isExportingSubject || isAnonymizing) return;
    soundFx.playClick();
    setSelfFeedback(null);
    setIsExportingSelf(true);

    try {
      const result = await onExportData();
      if (result.success) {
        soundFx.playSuccess();
        setSelfFeedback({
          type: 'success',
          text: 'Arquivo JSON dos seus dados pessoais e clínicos gerado com sucesso.'
        });
      } else {
        soundFx.playAlert();
        setSelfFeedback({
          type: 'error',
          text: result.error || 'Não foi possível exportar seus dados no momento.'
        });
      }
    } catch (err: unknown) {
      soundFx.playAlert();
      setSelfFeedback({
        type: 'error',
        text:
          err instanceof Error && err.message
            ? err.message
            : 'Erro inesperado ao exportar seus dados.'
      });
    } finally {
      setIsExportingSelf(false);
    }
  };

  const handleExportSubject = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAdmin || !normalizedExportSubjectUid || isExportingSelf || isExportingSubject || isAnonymizing) {
      return;
    }

    soundFx.playClick();
    setSubjectFeedback(null);
    setIsExportingSubject(true);

    try {
      const result = await onExportData(normalizedExportSubjectUid);
      if (result.success) {
        soundFx.playSuccess();
        setSubjectFeedback({
          type: 'success',
          text: `Portabilidade JSON do titular (${matchedExportSubject?.name || normalizedExportSubjectUid}) exportada com sucesso.`
        });
      } else {
        soundFx.playAlert();
        setSubjectFeedback({
          type: 'error',
          text: result.error || 'Falha ao exportar dados do titular selecionado.'
        });
      }
    } catch (err: unknown) {
      soundFx.playAlert();
      setSubjectFeedback({
        type: 'error',
        text:
          err instanceof Error && err.message
            ? err.message
            : 'Erro inesperado ao exportar dados do titular.'
      });
    } finally {
      setIsExportingSubject(false);
    }
  };

  const handleAnonymizeSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAdmin || !onAnonymizeUser) return;

    if (!normalizedAnonymizeUid) {
      soundFx.playAlert();
      setAnonymizeFeedback({
        type: 'error',
        text: 'Selecione ou informe o Firebase UID do titular a ser anonimizado.'
      });
      return;
    }

    if (isSelfTarget) {
      soundFx.playAlert();
      setAnonymizeFeedback({
        type: 'error',
        text: 'Operação bloqueada: você não pode anonimizar sua própria conta administrativa.'
      });
      return;
    }

    if (!isReasonValid) {
      soundFx.playAlert();
      setAnonymizeFeedback({
        type: 'error',
        text: `Informe um motivo legal ou administrativo com pelo menos ${MIN_REASON_LENGTH} caracteres.`
      });
      return;
    }

    if (!isConfirmValid) {
      soundFx.playAlert();
      setAnonymizeFeedback({
        type: 'error',
        text: `Digite exatamente "${ANONYMIZE_CONFIRM_KEYWORD}" para confirmar a eliminação permanente.`
      });
      return;
    }

    soundFx.playClick();
    setAnonymizeFeedback(null);
    setIsAnonymizing(true);

    try {
      const result = await onAnonymizeUser(normalizedAnonymizeUid, trimmedReason);
      if (result.success) {
        soundFx.playSuccess();
        setAnonymizeFeedback({
          type: 'success',
          text: `Titular ${matchedAnonymizeSubject?.name || normalizedAnonymizeUid} anonimizado e removido do Auth/Storage com sucesso.`
        });
        setAnonymizeTargetUid('');
        setAnonymizeReason('');
        setAnonymizeConfirmText('');
      } else {
        soundFx.playAlert();
        setAnonymizeFeedback({
          type: 'error',
          text: result.error || 'Não foi possível concluir a anonimização do titular.'
        });
      }
    } catch (err: unknown) {
      soundFx.playAlert();
      setAnonymizeFeedback({
        type: 'error',
        text:
          err instanceof Error && err.message
            ? err.message
            : 'Erro inesperado ao executar anonimização administrativa.'
      });
    } finally {
      setIsAnonymizing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="presentation"
    >
      {/* Backdrop */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={handleClose}
        className="fixed inset-0 bg-slate-950/80 backdrop-blur-md"
      />

      {/* Modal Container */}
      <motion.div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lgpd-privacy-title"
        tabIndex={-1}
        initial={{ opacity: 0, scale: 0.96, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 16 }}
        className="relative w-full max-w-3xl max-h-[92vh] rounded-3xl modal-liquid-glass liquid-glass bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 border border-white/15 shadow-2xl flex flex-col overflow-hidden z-10 focus:outline-none"
      >
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-white/10 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              data-keep-white="true"
              className="keep-white w-11 h-11 rounded-2xl bg-gradient-to-tr from-cyan-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-cyan-500/20 shrink-0"
            >
              <Shield className="w-6 h-6 text-white" aria-hidden="true" />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  <Scale className="w-3 h-3" aria-hidden="true" />
                  <span>LGPD • Central de Privacidade</span>
                </span>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-white/5 text-slate-300 border border-white/10">
                  Política {LGPD_CURRENT_VERSION} • v{LGPD_PRIVACY_VERSION}
                </span>
              </div>
              <h2 id="lgpd-privacy-title" className="text-lg sm:text-xl font-black text-white leading-tight">
                Privacidade &amp; Meus Dados (LGPD)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Titular conectado: <strong className="text-slate-200">{currentUserName || 'Usuário'}</strong> •{' '}
                <span className="font-mono text-[11px]">{normalizedCurrentUid || 'UID não informado'}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Fechar janela de privacidade LGPD"
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Admin Tabs */}
        {isAdmin && (
          <div
            role="tablist"
            aria-label="Seções de Privacidade LGPD"
            className="px-5 sm:px-6 pt-3 pb-0 border-b border-white/10 flex flex-wrap gap-2 shrink-0 bg-slate-900/60"
          >
            <button
              type="button"
              role="tab"
              id="lgpd-tab-portability"
              aria-selected={activeTab === 'portability'}
              aria-controls="lgpd-panel-portability"
              onClick={() => {
                soundFx.playClick();
                setActiveTab('portability');
              }}
              className={`px-4 py-2.5 rounded-t-2xl text-xs font-bold flex items-center gap-2 border-b-2 transition cursor-pointer ${
                activeTab === 'portability'
                  ? 'border-cyan-400 text-cyan-300 bg-cyan-500/10'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <FileJson className="w-4 h-4" aria-hidden="true" />
              <span>Portabilidade (Art. 18, V)</span>
            </button>

            <button
              type="button"
              role="tab"
              id="lgpd-tab-anonymize"
              aria-selected={activeTab === 'anonymize'}
              aria-controls="lgpd-panel-anonymize"
              onClick={() => {
                soundFx.playClick();
                setActiveTab('anonymize');
              }}
              className={`px-4 py-2.5 rounded-t-2xl text-xs font-bold flex items-center gap-2 border-b-2 transition cursor-pointer ${
                activeTab === 'anonymize'
                  ? 'border-rose-400 text-rose-300 bg-rose-500/10'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <UserX className="w-4 h-4" aria-hidden="true" />
              <span>Anonimização / Eliminação (Art. 18, VI)</span>
            </button>
          </div>
        )}

        {/* Body Content */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {activeTab === 'portability' && (
            <div
              role="tabpanel"
              id="lgpd-panel-portability"
              aria-labelledby={isAdmin ? 'lgpd-tab-portability' : undefined}
              className="space-y-5"
            >
              {/* Self Portability Card */}
              <section className="p-4 sm:p-5 rounded-2xl liquid-glass-subtle bg-white/[0.03] border border-cyan-500/25 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Download className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                      <h3 className="text-sm font-black text-white">
                        Portabilidade dos Meus Dados (Art. 18, V)
                      </h3>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Exporte uma cópia estruturada em JSON contendo seu perfil cadastral, histórico de avaliações,
                      check-ins e prescrições vinculadas à sua conta.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleExportSelf}
                    disabled={isExportingSelf || isExportingSubject || isAnonymizing}
                    className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-600 hover:to-blue-700 text-white text-xs font-bold transition shadow-lg shadow-cyan-500/25 flex items-center justify-center gap-2 shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {isExportingSelf ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Gerando JSON...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" aria-hidden="true" />
                        <span>Baixar Meus Dados (JSON)</span>
                      </>
                    )}
                  </button>
                </div>

                {selfFeedback && (
                  <div
                    role={selfFeedback.type === 'error' ? 'alert' : 'status'}
                    className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                      selfFeedback.type === 'success'
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                    }`}
                  >
                    {selfFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
                    )}
                    <span>{selfFeedback.text}</span>
                  </div>
                )}
              </section>

              {/* Admin Export Subject Card */}
              {isAdmin && (
                <section className="p-4 sm:p-5 rounded-2xl liquid-glass-subtle bg-white/[0.03] border border-indigo-500/25 space-y-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-indigo-400" aria-hidden="true" />
                      <h3 className="text-sm font-black text-white">
                        Exportar Dados de Outro Titular (Administrador)
                      </h3>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Selecione um atleta ou membro da equipe técnica com <span className="font-mono">firebaseUid</span>{' '}
                      ativo ou informe manualmente o Firebase UID para gerar o pacote de portabilidade JSON auditado.
                    </p>
                  </div>

                  <form onSubmit={handleExportSubject} className="space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label htmlFor="lgpd-export-subject-select" className="block text-xs font-bold text-slate-200">
                          Selecionar Titular (Lista)
                        </label>
                        <select
                          id="lgpd-export-subject-select"
                          value={allSubjectsByUid.has(normalizedExportSubjectUid) ? normalizedExportSubjectUid : ''}
                          onChange={(e) => {
                            setExportSubjectUid(e.target.value);
                            if (subjectFeedback) setSubjectFeedback(null);
                          }}
                          disabled={isExportingSubject || isAnonymizing}
                          className="w-full px-3 py-2.5 rounded-xl bg-black/40 border border-white/15 focus:border-cyan-400 text-white text-xs outline-none transition"
                        >
                          <option value="">-- Selecionar titular ou informar UID --</option>
                          {athletesWithUid.length > 0 && (
                            <optgroup label="Atletas">
                              {athletesWithUid.map((item) => (
                                <option key={item.key} value={item.uid}>
                                  {item.name} ({item.email || item.uid})
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {prescribersWithUid.length > 0 && (
                            <optgroup label="Equipe Técnica / Prescritores">
                              {prescribersWithUid.map((item) => (
                                <option key={item.key} value={item.uid}>
                                  {item.name} — {item.categoryLabel} ({item.email || item.uid})
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="lgpd-export-subject-uid" className="block text-xs font-bold text-slate-200">
                          Firebase UID do Titular
                        </label>
                        <input
                          id="lgpd-export-subject-uid"
                          type="text"
                          value={exportSubjectUid}
                          onChange={(e) => {
                            setExportSubjectUid(e.target.value);
                            if (subjectFeedback) setSubjectFeedback(null);
                          }}
                          disabled={isExportingSubject || isAnonymizing}
                          placeholder="Ex.: uid_firebase_do_titular"
                          className="w-full px-3 py-2.5 rounded-xl bg-black/40 border border-white/15 focus:border-cyan-400 text-white font-mono text-xs outline-none transition"
                        />
                      </div>
                    </div>

                    {matchedExportSubject && (
                      <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/25 text-[11px] text-indigo-200 flex flex-wrap items-center gap-2">
                        <span className="font-bold">{matchedExportSubject.name}</span>
                        <span className="text-slate-400">•</span>
                        <span>{matchedExportSubject.categoryLabel}</span>
                        {matchedExportSubject.email && (
                          <>
                            <span className="text-slate-400">•</span>
                            <span className="font-mono">{matchedExportSubject.email}</span>
                          </>
                        )}
                      </div>
                    )}

                    {subjectFeedback && (
                      <div
                        role={subjectFeedback.type === 'error' ? 'alert' : 'status'}
                        className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                          subjectFeedback.type === 'success'
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                            : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                        }`}
                      >
                        {subjectFeedback.type === 'success' ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" aria-hidden="true" />
                        ) : (
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
                        )}
                        <span>{subjectFeedback.text}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-end">
                      <button
                        type="submit"
                        disabled={!normalizedExportSubjectUid || isExportingSelf || isExportingSubject || isAnonymizing}
                        className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-600 hover:to-violet-700 text-white text-xs font-bold transition shadow-lg shadow-indigo-500/25 flex items-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {isExportingSubject ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            <span>Exportando titular...</span>
                          </>
                        ) : (
                          <>
                            <FileJson className="w-4 h-4" aria-hidden="true" />
                            <span>Exportar Dados do Titular Selecionado</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </section>
              )}

              {/* LGPD Rights Information */}
              <section className="p-4 sm:p-5 rounded-2xl liquid-glass-subtle bg-white/[0.02] border border-white/10 space-y-3">
                <div className="flex items-center gap-2">
                  <Info className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  <h3 className="text-sm font-black text-white">Direitos do Titular na Plataforma (Art. 18 da LGPD)</h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-black/25 border border-white/10 space-y-1">
                    <p className="font-bold text-slate-100 flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      <span>Confirmação e Acesso (Art. 18, I e II)</span>
                    </p>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Acesso contínuo aos dados cadastrais, avaliações antropométricas, check-ins e protocolos clínicos.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-black/25 border border-white/10 space-y-1">
                    <p className="font-bold text-slate-100 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                      <span>Segurança e Isolamento (Art. 46)</span>
                    </p>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Acesso segmentado por perfil (RBAC/ABAC) e modalidade clínica, com trilha de auditoria imutável.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-black/25 border border-white/10 space-y-1">
                    <p className="font-bold text-slate-100 flex items-center gap-1.5">
                      <FileJson className="w-3.5 h-3.5 text-indigo-400" aria-hidden="true" />
                      <span>Portabilidade Estruturada (Art. 18, V)</span>
                    </p>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Disponibilização imediata do conjunto completo de dados em formato JSON interoperável nesta janela.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-black/25 border border-white/10 space-y-1">
                    <p className="font-bold text-slate-100 flex items-center gap-1.5">
                      <UserX className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                      <span>Eliminação / Anonimização (Art. 18, VI)</span>
                    </p>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      {isAdmin
                        ? 'Administradores podem executar a eliminação definitiva de PII na aba "Anonimização / Eliminação".'
                        : 'Para solicitar eliminação definitiva da sua conta e dados pessoais, contate o Administrador Geral da assessoria.'}
                    </p>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* Admin-only Anonymization Tab */}
          {isAdmin && activeTab === 'anonymize' && (
            <div
              role="tabpanel"
              id="lgpd-panel-anonymize"
              aria-labelledby="lgpd-tab-anonymize"
              className="space-y-4"
            >
              {/* Irreversible Warning Banner */}
              <div
                role="alert"
                className="p-4 rounded-2xl bg-rose-500/15 border border-rose-500/35 space-y-2"
              >
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1 text-xs">
                    <p className="font-black text-rose-200 uppercase tracking-wide">
                      Ação Destrutiva e Irreversível — Limpeza Permanente de PII (Art. 18, VI)
                    </p>
                    <p className="text-rose-200/90 leading-relaxed">
                      Este procedimento executa a anonimização e eliminação definitiva dos dados pessoais identificáveis
                      (PII) do titular em todas as camadas da plataforma:
                    </p>
                    <ul className="list-disc list-inside space-y-0.5 text-[11px] text-rose-100/90">
                      <li>
                        Coleções <span className="font-mono">users</span>, <span className="font-mono">athletes</span> (e
                        vínculo em <span className="font-mono">prescribers</span>) no Firestore;
                      </li>
                      <li>
                        Subcoleções clínicas (<span className="font-mono">checkins</span>,{' '}
                        <span className="font-mono">exercise_set_checkins</span>,{' '}
                        <span className="font-mono">meal_checkins</span>,{' '}
                        <span className="font-mono">supplement_checkins</span>,{' '}
                        <span className="font-mono">anthropometric_evaluations</span>);
                      </li>
                      <li>Arquivos armazenados no Cloud Storage (avatares e fotos antropométricas);</li>
                      <li>Exclusão definitiva da conta no Firebase Authentication (com registro em trilha de auditoria).</li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Anonymization Form */}
              <form
                onSubmit={handleAnonymizeSubmit}
                className="p-4 sm:p-5 rounded-2xl liquid-glass-subtle bg-white/[0.03] border border-white/10 space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <label htmlFor="lgpd-anonymize-select" className="block text-xs font-bold text-slate-200">
                      Selecionar Titular com Firebase UID
                    </label>
                    <select
                      id="lgpd-anonymize-select"
                      value={allSubjectsByUid.has(normalizedAnonymizeUid) ? normalizedAnonymizeUid : ''}
                      onChange={(e) => {
                        setAnonymizeTargetUid(e.target.value);
                        if (anonymizeFeedback) setAnonymizeFeedback(null);
                      }}
                      disabled={isAnonymizing}
                      className="w-full px-3 py-2.5 rounded-xl bg-black/40 border border-white/15 focus:border-rose-400 text-white text-xs outline-none transition"
                    >
                      <option value="">-- Selecionar titular ou digitar UID --</option>
                      {athletesWithUid.length > 0 && (
                        <optgroup label="Atletas">
                          {athletesWithUid.map((item) => {
                            const isOwn = item.uid === normalizedCurrentUid;
                            return (
                              <option key={item.key} value={item.uid} disabled={isOwn}>
                                {item.name} ({item.email || item.uid})
                                {isOwn ? ' — [Sua conta atual — bloqueado]' : ''}
                              </option>
                            );
                          })}
                        </optgroup>
                      )}
                      {prescribersWithUid.length > 0 && (
                        <optgroup label="Equipe Técnica / Prescritores">
                          {prescribersWithUid.map((item) => {
                            const isOwn = item.uid === normalizedCurrentUid;
                            return (
                              <option key={item.key} value={item.uid} disabled={isOwn}>
                                {item.name} — {item.categoryLabel} ({item.email || item.uid})
                                {isOwn ? ' — [Sua conta atual — bloqueado]' : ''}
                              </option>
                            );
                          })}
                        </optgroup>
                      )}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="lgpd-anonymize-uid" className="block text-xs font-bold text-slate-200">
                      Firebase UID Alvo <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="lgpd-anonymize-uid"
                      type="text"
                      value={anonymizeTargetUid}
                      onChange={(e) => {
                        setAnonymizeTargetUid(e.target.value);
                        if (anonymizeFeedback) setAnonymizeFeedback(null);
                      }}
                      disabled={isAnonymizing}
                      placeholder="Informe ou selecione o UID Firebase"
                      className={`w-full px-3 py-2.5 rounded-xl bg-black/40 border text-white font-mono text-xs outline-none transition ${
                        isSelfTarget ? 'border-rose-500' : 'border-white/15 focus:border-rose-400'
                      }`}
                    />
                  </div>
                </div>

                {isSelfTarget && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Bloqueado por segurança: você não pode anonimizar sua própria conta administrativa (
                      <span className="font-mono">{normalizedCurrentUid}</span>).
                    </span>
                  </div>
                )}

                {!isSelfTarget && matchedAnonymizeSubject && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex flex-wrap items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                    <span>
                      Alvo selecionado: <strong>{matchedAnonymizeSubject.name}</strong> ({matchedAnonymizeSubject.categoryLabel}
                      {matchedAnonymizeSubject.email ? ` • ${matchedAnonymizeSubject.email}` : ''})
                    </span>
                  </div>
                )}

                {/* Legal / Administrative Reason */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="lgpd-anonymize-reason" className="block text-xs font-bold text-slate-200">
                      Motivo Legal / Administrativo <span className="text-rose-400">*</span>
                    </label>
                    <span
                      className={`text-[10px] font-mono ${
                        isReasonValid ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {trimmedReason.length}/{MIN_REASON_LENGTH}+ caracteres
                    </span>
                  </div>
                  <textarea
                    id="lgpd-anonymize-reason"
                    rows={3}
                    value={anonymizeReason}
                    onChange={(e) => {
                      setAnonymizeReason(e.target.value);
                      if (anonymizeFeedback) setAnonymizeFeedback(null);
                    }}
                    disabled={isAnonymizing}
                    placeholder="Ex.: Solicitação formal de eliminação de dados pelo titular conforme Art. 18, VI da LGPD (Protocolo #2026-001)."
                    className="w-full px-3 py-2.5 rounded-xl bg-black/40 border border-white/15 focus:border-rose-400 text-white text-xs outline-none transition resize-y"
                  />
                </div>

                {/* Exact Confirmation Keyword */}
                <div className="space-y-1.5">
                  <label htmlFor="lgpd-anonymize-confirm" className="block text-xs font-bold text-slate-200">
                    Confirmação de Segurança: digite <span className="font-mono text-rose-300">{ANONYMIZE_CONFIRM_KEYWORD}</span>{' '}
                    para liberar <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="lgpd-anonymize-confirm"
                    type="text"
                    value={anonymizeConfirmText}
                    onChange={(e) => {
                      setAnonymizeConfirmText(e.target.value);
                      if (anonymizeFeedback) setAnonymizeFeedback(null);
                    }}
                    disabled={isAnonymizing}
                    autoComplete="off"
                    placeholder={`Digite ${ANONYMIZE_CONFIRM_KEYWORD}`}
                    className={`w-full px-3 py-2.5 rounded-xl bg-black/40 border font-mono text-xs outline-none transition ${
                      anonymizeConfirmText.length > 0 && !isConfirmValid
                        ? 'border-rose-500 text-rose-200'
                        : isConfirmValid
                        ? 'border-emerald-500 text-emerald-300'
                        : 'border-white/15 text-white focus:border-rose-400'
                    }`}
                  />
                </div>

                {anonymizeFeedback && (
                  <div
                    role={anonymizeFeedback.type === 'error' ? 'alert' : 'status'}
                    className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                      anonymizeFeedback.type === 'success'
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                    }`}
                  >
                    {anonymizeFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
                    )}
                    <span>{anonymizeFeedback.text}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-white/10 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5">
                  <p className="text-[11px] text-slate-400">
                    Requer UID diferente do operador, justificativa (mín. {MIN_REASON_LENGTH} caracteres) e confirmação exata.
                  </p>
                  <button
                    type="submit"
                    disabled={!canSubmitAnonymize}
                    className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-lg shadow-rose-950/50 transition flex items-center justify-center gap-2 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {isAnonymizing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Anonimizando titular...</span>
                      </>
                    ) : (
                      <>
                        <UserX className="w-4 h-4" aria-hidden="true" />
                        <span>Anonimizar e Eliminar Titular</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-white/10 flex items-center justify-between gap-3 bg-slate-900/80 shrink-0">
          <span className="text-[11px] text-slate-400">
            LM Team Assessoria Esportiva • Governança &amp; Conformidade LGPD
          </span>
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 hover:text-white text-xs font-bold transition cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </motion.div>
    </div>
  );
};
