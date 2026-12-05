export function extractLocalBrazilianDigits(phone?: string): string {
  const raw = (phone || '').replace(/\D/g, '');
  if (!raw) return '';
  if ((raw.length === 12 || raw.length === 13) && raw.startsWith('55')) {
    return raw.slice(2, 13);
  }
  return raw.slice(0, 11);
}

export function normalizeBrazilianWhatsAppPhone(phone?: string): string {
  const raw = (phone || '').replace(/\D/g, '');
  if (raw.length === 10 || raw.length === 11) {
    return `55${raw}`;
  }
  if (raw.length >= 12) {
    return raw;
  }
  return '';
}

export function formatBrazilianPhone(phoneOrDigits?: string): string {
  const digits = extractLocalBrazilianDigits(phoneOrDigits);
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return (phoneOrDigits || '').trim();
}

export function buildAthleteAuthEmail(phone?: string, fallbackEmail?: string): string {
  const localDigits = extractLocalBrazilianDigits(phone);
  if (localDigits.length >= 10) {
    return `${localDigits}@athlete.lmteam.com`;
  }
  return (fallbackEmail || '').trim().toLowerCase();
}

export function extractDisplayIdentifierFromAuthEmail(email: string): {
  display: string;
  isAthletePhone: boolean;
} {
  const trimmed = (email || '').trim();
  const match = trimmed.match(/^(\d{10,11})@athlete\.lmteam\.com$/i);
  if (match) {
    return {
      display: formatBrazilianPhone(match[1]),
      isAthletePhone: true
    };
  }
  return {
    display: trimmed,
    isAthletePhone: false
  };
}

export function buildInviteWhatsAppMessage(params: {
  name?: string;
  resetLink: string;
  userType: 'athlete' | 'prescriber';
  phone?: string;
  email?: string;
  isFirstAccess?: boolean;
}): string {
  const firstName =
    (params.name || '').trim().split(/\s+/)[0] ||
    (params.userType === 'athlete' ? 'Atleta' : 'Profissional');

  const intro =
    params.isFirstAccess === false
      ? 'Segue seu link oficial e seguro para redefinir sua senha de acesso na *LM Team Assessoria*:'
      : 'Seja bem-vindo(a) à *LM Team Assessoria*! Segue seu link oficial e seguro de *primeiro acesso* para criar sua senha privativa:';

  let loginInfo = '';
  if (params.userType === 'athlete') {
    const displayPhone =
      formatBrazilianPhone(params.phone) ||
      (params.email ? extractDisplayIdentifierFromAuthEmail(params.email).display : '');
    if (displayPhone) {
      loginInfo = `\n📱 *Seu login (aba Aluno):* ${displayPhone}`;
    }
  } else {
    const cleanEmail = (params.email || '').trim().toLowerCase();
    if (cleanEmail) {
      loginInfo = `\n📧 *Seu login (aba Prescritor):* ${cleanEmail}`;
    }
  }

  return (
    `Olá, ${firstName}! 👋\n\n` +
    `${intro}\n\n` +
    `🔗 ${params.resetLink}` +
    `${loginInfo}\n\n` +
    `⏱️ *Validade:* 24 horas.\n` +
    `Bons treinos! 💪`
  );
}

export function buildWhatsAppShareUrl(phone: string | undefined, message: string): string {
  const waPhone = normalizeBrazilianWhatsAppPhone(phone);
  if (waPhone) {
    return `https://api.whatsapp.com/send?phone=${waPhone}&text=${encodeURIComponent(message)}`;
  }
  return `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
}
