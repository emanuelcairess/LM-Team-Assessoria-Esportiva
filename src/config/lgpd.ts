export const LGPD_CURRENT_VERSION = '2026-01';
export const LGPD_TERMS_VERSION = '1.0';
export const LGPD_PRIVACY_VERSION = '1.0';

export interface LgpdSummarySection {
  id: 'terms' | 'privacy' | 'health_data';
  title: string;
  legalBasis: string;
  summary: string;
  highlights: string[];
}

export const LGPD_SUMMARY_SECTIONS: LgpdSummarySection[] = [
  {
    id: 'terms',
    title: 'Termos de Uso da Plataforma LM Team',
    legalBasis: 'Execução de Contrato e Prestação de Assessoria Esportiva',
    summary:
      'Regula o acesso individual e intransferível ao portal de treinos, protocolos nutricionais, suplementação e acompanhamento clínico da LM Team Assessoria Esportiva.',
    highlights: [
      'Credenciais pessoais são exclusivas do titular autenticado via Firebase Authentication.',
      'Prescrições de treino, dieta e suplementação possuem caráter técnico individual e não devem ser redistribuídas.',
      'O acesso é restrito estritamente ao atleta titular e aos profissionais formalmente vinculados.'
    ]
  },
  {
    id: 'privacy',
    title: 'Política de Privacidade e Direitos do Titular',
    legalBasis: 'Art. 7º e Art. 18 da Lei nº 13.709/2018 (LGPD)',
    summary:
      'Seus dados cadastrais, avaliações e check-ins são armazenados com isolamento por usuário no Google Cloud Firestore e Firebase Storage, sem comercialização ou compartilhamento com terceiros externos.',
    highlights: [
      'Portabilidade (Art. 18, V): você pode exportar todos os seus dados em JSON a qualquer momento no menu Privacidade & Meus Dados.',
      'Eliminação e Anonimização (Art. 18, VI): solicitações de exclusão removem identificadores pessoais, subcoleções e arquivos vinculados.',
      'Trilha de Auditoria: alterações críticas e eventos de consentimento são registrados para segurança e governança clínica.'
    ]
  },
  {
    id: 'health_data',
    title: 'Consentimento para Dados Sensíveis de Saúde',
    legalBasis: 'Art. 11, I da LGPD (Dados Pessoais Sensíveis)',
    summary:
      'Autorização específica e destacada para tratamento de medidas antropométricas, percentual de gordura, massa magra, histórico de cargas, registros fotográficos evolutivos e orientações clínicas.',
    highlights: [
      'Uso exclusivo pela equipe técnica vinculada (treinador, nutricionista e médico) dentro do escopo de cada modalidade.',
      'Proteção em trânsito (HTTPS/TLS) e em repouso no Google Cloud com controle granular por regras de segurança.'
    ]
  }
];
