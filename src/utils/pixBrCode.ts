import QRCode from 'qrcode';
import { removeAccentsUpper } from './format';

/**
 * Gerador oficial de Pix BR Code (padrão EMVCo / Banco Central do Brasil)
 * com valor exato embutido e CRC16-CCITT (polinômio 0x1021, inicial 0xFFFF).
 */

function emvField(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface PixBrCodeParams {
  pixKey: string;
  receiverName: string;
  city: string;
  amount: number;
  txid?: string;
  description?: string;
}

export function generatePixBrCode(params: PixBrCodeParams): string {
  const key = params.pixKey.trim();
  if (!key) {
    throw new Error('Chave Pix do professor não cadastrada.');
  }

  const merchantName = removeAccentsUpper(params.receiverName || 'HP ACADEMY', 25) || 'HP ACADEMY';
  const merchantCity = removeAccentsUpper(params.city || 'RECIFE', 15) || 'RECIFE';
  const txid =
    (params.txid || 'HPACADEMY')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 25) || '***';

  // Campo 26: Merchant Account Information (GUI do Pix + Chave + Descrição opcional)
  let mai = emvField('00', 'br.gov.bcb.pix') + emvField('01', key);
  if (params.description) {
    const cleanDesc = removeAccentsUpper(params.description, 35);
    if (cleanDesc) mai += emvField('02', cleanDesc);
  }

  let payload = '';
  payload += emvField('00', '01'); // Payload Format Indicator
  payload += emvField('26', mai); // Merchant Account Information
  payload += emvField('52', '0000'); // Merchant Category Code
  payload += emvField('53', '986'); // Currency BRL (986)

  if (Number.isFinite(params.amount) && params.amount > 0) {
    payload += emvField('54', params.amount.toFixed(2));
  }

  payload += emvField('58', 'BR'); // Country Code
  payload += emvField('59', merchantName);
  payload += emvField('60', merchantCity);
  payload += emvField('62', emvField('05', txid)); // Additional Data Field (TXID)
  payload += '6304'; // CRC16 placeholder

  const crc = crc16Ccitt(payload);
  return `${payload}${crc}`;
}

export async function generatePixQrDataUrl(brCode: string): Promise<string> {
  return QRCode.toDataURL(brCode, {
    width: 320,
    margin: 2,
    color: {
      dark: '#012d63',
      light: '#ffffff',
    },
  });
}

export function applyChargeTemplate(
  template: string,
  vars: {
    nomeRespFinanceiro: string;
    valor: string;
    referencia: string;
    aluno: string;
  }
): string {
  return template
    .replace(/\{\{\s*nome_resp_financeiro\s*\}\}/gi, vars.nomeRespFinanceiro)
    .replace(/\{\{\s*nome\s*do\s*resp\.?\s*financ\.?\s*\}\}/gi, vars.nomeRespFinanceiro)
    .replace(/\{\{\s*valor\s*\}\}/gi, vars.valor)
    .replace(/\{\{\s*referencia\s*\}\}/gi, vars.referencia)
    .replace(/\{\{\s*aluno\s*\}\}/gi, vars.aluno);
}
