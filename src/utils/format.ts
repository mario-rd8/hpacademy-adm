export function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

export function stripBrazilDdi(value: string): string {
  const digits = onlyDigits(value);
  if (digits.length >= 12 && digits.startsWith('55')) {
    return digits.slice(2, 13);
  }
  return digits.slice(0, 11);
}

export function formatPhoneMask(value: string): string {
  const digits = stripBrazilDdi(value);
  if (!digits) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

export function normalizePhoneToDb(value: string): string {
  const digits = onlyDigits(value);
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    return digits;
  }
  return digits;
}

export function isValidBrPhone(value: string): boolean {
  const dbPhone = normalizePhoneToDb(value);
  return dbPhone.startsWith('55') && (dbPhone.length === 12 || dbPhone.length === 13);
}

/**
 * Exatamente o mesmo domínio virtual do CRM para login compartilhado (Kelma, Mário, Wendel).
 */
export function phoneToVirtualEmail(value: string): string {
  return `${normalizePhoneToDb(value)}@hpacademy.crm`;
}

export function formatCpfMask(value: string): string {
  const d = onlyDigits(value).slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

export function formatCurrencyBr(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(value) ? value : 0);
}

export function getFirstName(fullName: string): string {
  const first = (fullName || '').trim().split(/\s+/)[0] || '';
  if (!first) return 'Equipe';
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

export function removeAccentsUpper(text: string, maxLen: number): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .toUpperCase()
    .trim()
    .slice(0, maxLen);
}

export const MONTHS_SHORT = [
  'JAN',
  'FEV',
  'MAR',
  'ABR',
  'MAI',
  'JUN',
  'JUL',
  'AGO',
  'SET',
  'OUT',
  'NOV',
  'DEZ',
] as const;

export const DAYS_OF_WEEK = [
  { value: 1, short: 'Seg', label: 'Segunda' },
  { value: 2, short: 'Ter', label: 'Terça' },
  { value: 3, short: 'Qua', label: 'Quarta' },
  { value: 4, short: 'Qui', label: 'Quinta' },
  { value: 5, short: 'Sex', label: 'Sexta' },
  { value: 6, short: 'Sáb', label: 'Sábado' },
  { value: 0, short: 'Dom', label: 'Domingo' },
] as const;

export const MODALITY_LABELS: Record<string, string> = {
  ENEM: 'ENEM',
  SSA_1: 'SSA 1',
  SSA_2: 'SSA 2',
  SSA_3: 'SSA 3',
  PARTICULAR: 'Particular',
};
