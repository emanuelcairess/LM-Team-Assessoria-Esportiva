import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  HeartPulse,
  Loader2,
  Lock,
  LogOut,
  Scale,
  ShieldCheck
} from 'lucide-react';
import {
  LGPD_CURRENT_VERSION,
  LGPD_PRIVACY_VERSION,
  LGPD_SUMMARY_SECTIONS,
  LGPD_TERMS_VERSION,
  type LgpdSummarySection
} from '../config/lgpd';
import { soundFx } from '../utils/audio';

export interface LgpdConsentModalProps {
  isOpen: boolean;
  userName?: string;
  onAccept: () => Promise<void> | void;
  onDeclineLogout: () => void;
}

const SECTION_ICON_MAP: Record<LgpdSummarySection['id'], React.ReactNode> = {
  terms: <FileText className="w-4 h-4 text-cyan-400" aria-hidden="true" />,
  privacy: <Lock className="w-4 h-4 text-indigo-400" aria-hidden="true" />,
  health_data: <HeartPulse className="w-4 h-4 text-emerald-400" aria-hidden="true" />
};

export const LgpdConsentModal: React.FC<LgpdConsentModalProps> = ({
  isOpen,
  userName,
  onAccept,
  onDeclineLogout
}) => {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);

  const [acceptedTerms, setAcceptedTerms] = useState<boolean>(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState<boolean>(false);
  const [acceptedHealthData, setAcceptedHealthData] = useState<boolean>(false);
  const [expandedSections, setExpandedSections] = useState<Record<LgpdSummarySection['id'], boolean>>({
    terms: true,
    privacy: true,
    health_data: true
  });
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const allAccepted = acceptedTerms && acceptedPrivacy && acceptedHealthData;

  const allExpanded =
    expandedSections.terms && expandedSections.privacy && expandedSections.health_data;

  // Reset transient state when modal opens
  useEffect(() => {
    if (isOpen) {
      setErrorMessage(null);
      setIsSubmitting(false);
    }
  }, [isOpen]);

  // Focus trap, scroll lock, and mandatory compliance gate (blocks Escape dismissal)
  useEffect(() => {
    if (!isOpen) return;

    previousActiveElement.current = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const timer = setTimeout(() => {
      if (modalRef.current) {
        const focusable = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length > 0) {
          focusable[0].focus();
        } else {
          modalRef.current.focus();
        }
      }
    }, 50);

    const handleKeyDown = (e: KeyboardEvent) => {
      // Mandatory LGPD gate: do not allow Escape key to dismiss
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (e.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el: HTMLElement) => el.offsetParent !== null);

        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first || document.activeElement === modalRef.current) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      clearTimeout(timer);
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown, true);
      if (
        previousActiveElement.current &&
        typeof previousActiveElement.current.focus === 'function'
      ) {
        previousActiveElement.current.focus();
      }
    };
  }, [isOpen]);

  const toggleSection = useCallback((sectionId: LgpdSummarySection['id']) => {
    soundFx.playClick();
    setExpandedSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId]
    }));
  }, []);

  const toggleAllSections = useCallback(() => {
    soundFx.playClick();
    const nextValue = !allExpanded;
    setExpandedSections({
      terms: nextValue,
      privacy: nextValue,
      health_data: nextValue
    });
  }, [allExpanded]);

  const handleAcceptSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!allAccepted || isSubmitting) return;

    soundFx.playClick();
    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      await Promise.resolve(onAccept());
      soundFx.playSuccess();
    } catch (err: unknown) {
      soundFx.playAlert();
      const message =
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'Não foi possível registrar seu consentimento LGPD. Tente novamente.';
      setErrorMessage(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogoutClick = () => {
    if (isSubmitting) return;
    soundFx.playClick();
    onDeclineLogout();
  };

  const cleanUserName = userName?.trim();

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          role="presentation"
        >
          {/* Non-dismissible backdrop (mandatory LGPD gate) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-950/85 backdrop-blur-md"
          />

          <motion.div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="lgpd-consent-title"
            aria-describedby="lgpd-consent-description"
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.96, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 16 }}
            className="relative w-full max-w-2xl rounded-3xl modal-liquid-glass liquid-glass bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 border border-emerald-500/30 shadow-2xl p-5 sm:p-7 z-10 my-4 overflow-hidden focus:outline-none space-y-5"
          >
            {/* Header */}
            <div className="flex items-start gap-3.5 pb-4 border-b border-white/10">
              <div
                data-keep-white="true"
                className="keep-white w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-500 to-cyan-600 flex items-center justify-center shadow-lg shadow-emerald-500/25 shrink-0"
              >
                <ShieldCheck className="w-6 h-6 text-white" aria-hidden="true" />
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    <Scale className="w-3 h-3" aria-hidden="true" />
                    <span>Compliance LGPD • Lei nº 13.709/2018</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-white/5 text-slate-300 border border-white/10">
                    LGPD {LGPD_CURRENT_VERSION}
                  </span>
                </div>

                <h2 id="lgpd-consent-title" className="text-lg sm:text-xl font-black text-white leading-tight">
                  Termos de Uso, Privacidade e Dados de Saúde
                </h2>

                <p id="lgpd-consent-description" className="text-xs text-slate-300 leading-relaxed">
                  {cleanUserName ? (
                    <>
                      Olá, <strong className="text-white">{cleanUserName}</strong>! Antes de acessar seu painel na{' '}
                      <span className="font-semibold text-emerald-300">LM Team Assessoria Esportiva</span>, revise e
                      confirme o consentimento abaixo.
                    </>
                  ) : (
                    <>
                      Antes de acessar a plataforma{' '}
                      <span className="font-semibold text-emerald-300">LM Team Assessoria Esportiva</span>, revise e
                      confirme o consentimento obrigatório abaixo.
                    </>
                  )}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-mono text-slate-400">
                  <span className="px-2 py-0.5 rounded-lg bg-black/30 border border-white/10">
                    Termos v{LGPD_TERMS_VERSION}
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-black/30 border border-white/10">
                    Privacidade v{LGPD_PRIVACY_VERSION}
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-black/30 border border-white/10">
                    Política {LGPD_CURRENT_VERSION}
                  </span>
                </div>
              </div>
            </div>

            {/* Expandable / Scrollable Summary Cards */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Resumo dos Documentos e Bases Legais
                </span>
                <button
                  type="button"
                  onClick={toggleAllSections}
                  className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 transition"
                >
                  {allExpanded ? 'Recolher seções' : 'Expandir seções'}
                </button>
              </div>

              <div className="max-h-56 sm:max-h-64 overflow-y-auto space-y-2.5 pr-1">
                {LGPD_SUMMARY_SECTIONS.map((section) => {
                  const isExpanded = expandedSections[section.id];
                  const bodyId = `lgpd-consent-section-${section.id}`;

                  return (
                    <div
                      key={section.id}
                      className="rounded-2xl liquid-glass-subtle bg-white/[0.03] border border-white/10 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleSection(section.id)}
                        aria-expanded={isExpanded}
                        aria-controls={bodyId}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.04] transition"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                            {SECTION_ICON_MAP[section.id]}
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-xs sm:text-sm font-bold text-white truncate">
                              {section.title}
                            </h3>
                            <p className="text-[11px] text-slate-400 truncate">{section.legalBasis}</p>
                          </div>
                        </div>

                        <span className="p-1 rounded-lg text-slate-400 shrink-0">
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-4 h-4" aria-hidden="true" />
                          )}
                        </span>
                      </button>

                      {isExpanded && (
                        <div
                          id={bodyId}
                          className="px-4 pb-3.5 pt-1 border-t border-white/10 space-y-2.5 text-xs text-slate-300"
                        >
                          <p className="leading-relaxed text-slate-300">{section.summary}</p>
                          <ul className="space-y-1.5">
                            {section.highlights.map((highlight, idx) => (
                              <li key={idx} className="flex items-start gap-2 text-[11px] text-slate-300 leading-relaxed">
                                <CheckCircle2
                                  className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5"
                                  aria-hidden="true"
                                />
                                <span>{highlight}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Error Banner */}
            {errorMessage && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-rose-300 text-xs flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
                <div className="space-y-0.5">
                  <p className="font-bold text-rose-200">Erro ao registrar consentimento</p>
                  <p>{errorMessage}</p>
                </div>
              </div>
            )}

            {/* Consent Form */}
            <form onSubmit={handleAcceptSubmit} className="space-y-4">
              <fieldset className="space-y-2.5" disabled={isSubmitting}>
                <legend className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Declarações Obrigatórias para Acesso
                </legend>

                <label
                  htmlFor="lgpd-accept-terms"
                  className={`flex items-start gap-3 p-3 rounded-2xl border transition cursor-pointer ${
                    acceptedTerms
                      ? 'bg-emerald-500/10 border-emerald-500/40'
                      : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06]'
                  }`}
                >
                  <input
                    id="lgpd-accept-terms"
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(e) => {
                      setAcceptedTerms(e.target.checked);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-white/25 bg-slate-950 text-emerald-500 accent-emerald-500 shrink-0 cursor-pointer"
                  />
                  <span className="text-xs text-slate-200 leading-relaxed">
                    Li e aceito os Termos de Uso da Plataforma LM Team.
                  </span>
                </label>

                <label
                  htmlFor="lgpd-accept-privacy"
                  className={`flex items-start gap-3 p-3 rounded-2xl border transition cursor-pointer ${
                    acceptedPrivacy
                      ? 'bg-emerald-500/10 border-emerald-500/40'
                      : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06]'
                  }`}
                >
                  <input
                    id="lgpd-accept-privacy"
                    type="checkbox"
                    checked={acceptedPrivacy}
                    onChange={(e) => {
                      setAcceptedPrivacy(e.target.checked);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-white/25 bg-slate-950 text-emerald-500 accent-emerald-500 shrink-0 cursor-pointer"
                  />
                  <span className="text-xs text-slate-200 leading-relaxed">
                    Li e aceito a Política de Privacidade e o tratamento de dados pessoais.
                  </span>
                </label>

                <label
                  htmlFor="lgpd-accept-health"
                  className={`flex items-start gap-3 p-3 rounded-2xl border transition cursor-pointer ${
                    acceptedHealthData
                      ? 'bg-emerald-500/10 border-emerald-500/40'
                      : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06]'
                  }`}
                >
                  <input
                    id="lgpd-accept-health"
                    type="checkbox"
                    checked={acceptedHealthData}
                    onChange={(e) => {
                      setAcceptedHealthData(e.target.checked);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-white/25 bg-slate-950 text-emerald-500 accent-emerald-500 shrink-0 cursor-pointer"
                  />
                  <span className="text-xs text-slate-200 leading-relaxed">
                    Autorizo expressamente o tratamento dos meus dados sensíveis de saúde (medidas, exames, fotos e
                    prescrições) conforme Art. 11 da LGPD.
                  </span>
                </label>
              </fieldset>

              {/* Footer Actions */}
              <div className="pt-3 border-t border-white/10 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <button
                  type="button"
                  onClick={handleLogoutClick}
                  disabled={isSubmitting}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white text-xs font-bold transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sair da Conta</span>
                </button>

                <button
                  type="submit"
                  disabled={!allAccepted || isSubmitting}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-600 hover:from-emerald-600 hover:to-cyan-700 text-white text-xs font-bold transition shadow-lg shadow-emerald-500/25 flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Registrando aceite...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>Aceitar e Continuar</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
