import React, { Component } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { captureException } from '../services/telemetryService';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
  inline?: boolean;
  resetKey?: string | number;
  moduleLabel?: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Erro inesperado ao renderizar o módulo.'
    };
  }

  componentDidCatch(error: Error, info: { componentStack?: string }): void {
    console.error('[ErrorBoundary] Unhandled UI error:', error, info?.componentStack);
    captureException(error, {
      module: this.props.moduleLabel || 'root',
      componentStack: info?.componentStack,
      source: 'ErrorBoundary'
    });
  }

  componentDidUpdate(prevProps: Readonly<ErrorBoundaryProps>): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  private handleResetInline = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleReload = () => {
    this.setState({ hasError: false, errorMessage: '' });
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      if (this.props.inline) {
        return (
          <div
            role="alert"
            className="rounded-3xl border border-rose-500/30 bg-slate-900/90 p-6 shadow-xl space-y-4 text-center my-6"
          >
            <div className="w-11 h-11 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-black text-white">
                Erro ao carregar {this.props.moduleLabel ? `o módulo "${this.props.moduleLabel}"` : 'este módulo'}
              </h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                Ocorreu uma falha inesperada nesta seção. O restante do aplicativo continua funcionando normalmente.
              </p>
              {this.state.errorMessage && (
                <p className="text-[11px] font-mono text-rose-300/90 bg-black/40 border border-white/10 rounded-xl p-2.5 max-w-lg mx-auto break-words">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={this.handleResetInline}
                className="px-5 py-2.5 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold text-xs flex items-center gap-2 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Tentar novamente</span>
              </button>
            </div>
          </div>
        );
      }

      return (
        <div
          role="alert"
          className="min-h-screen bg-[#070a13] text-slate-100 flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full rounded-3xl border border-rose-500/30 bg-slate-900/90 p-7 shadow-2xl space-y-5 text-center">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-black text-white">Algo deu errado na interface</h1>
              <p className="text-xs text-slate-400 leading-relaxed">
                Ocorreu uma falha inesperada ao exibir esta tela. Seus dados sincronizados no servidor permanecem seguros.
              </p>
              {this.state.errorMessage && (
                <p className="text-[11px] font-mono text-rose-300/90 bg-black/40 border border-white/10 rounded-xl p-2.5 mt-3 break-words">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold text-xs flex items-center justify-center gap-2 transition"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Recarregar Aplicativo</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
