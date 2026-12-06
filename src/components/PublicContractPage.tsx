import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileCheck2,
  Loader2,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import type { StudentContract } from '../types/database.types';
import { formatCpfMask } from '../utils/format';

interface PublicContractPageProps {
  token: string;
}

export function PublicContractPage({ token }: PublicContractPageProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [contract, setContract] = useState<StudentContract | null>(null);

  const [signerName, setSignerName] = useState('');
  const [signerCpf, setSignerCpf] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [signing, setSigning] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const resp = await fetch(`/api/public/contract/${encodeURIComponent(token)}`);
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.contract) {
          throw new Error(data.error || 'Contrato não encontrado ou link inválido.');
        }
        if (!active) return;
        const c = data.contract as StudentContract;
        setContract(c);
        setSignerName(c.signer_name || c.recipient_name || '');
        if (c.signer_cpf) setSignerCpf(formatCpfMask(c.signer_cpf));
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Não foi possível carregar o contrato.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [token]);

  async function handleSign(e: FormEvent) {
    e.preventDefault();
    if (!contract) return;
    setSignError(null);
    setSigning(true);
    try {
      const resp = await fetch(`/api/public/contract/${encodeURIComponent(token)}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signerName: signerName.trim(),
          signerCpf,
          accepted,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || 'Não foi possível registrar sua assinatura.');
      }
      if (data.contract) {
        setContract(data.contract as StudentContract);
      }
    } catch (err) {
      setSignError(err instanceof Error ? err.message : 'Erro ao assinar contrato.');
    } finally {
      setSigning(false);
    }
  }

  function handlePrintSignedPdf() {
    if (!contract) return;
    const prev = document.title;
    const safeTitle = `${contract.academic_year}_Contrato_${(contract.recipient_name || 'Aluno')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')}`;
    document.title = safeTitle;
    const restore = () => {
      document.title = prev;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1500);
  }

  if (loading) {
    return (
      <div className="min-h-dvh bg-[#f6f7f9] flex items-center justify-center p-6">
        <div className="flex items-center gap-2.5 text-sm font-semibold text-[#012d63]">
          <Loader2 className="h-5 w-5 animate-spin text-[#eb5b29]" />
          Carregando contrato digital...
        </div>
      </div>
    );
  }

  if (error || !contract) {
    return (
      <div className="min-h-dvh bg-[#f6f7f9] flex items-center justify-center p-6">
        <div className="max-w-md w-full hp-card p-6 text-center space-y-3">
          <AlertCircle className="h-10 w-10 text-red-500 mx-auto" />
          <h1 className="text-base font-bold text-[#012d63]">Link de contrato indisponível</h1>
          <p className="text-xs text-[#5a6577]">{error || 'Contrato não encontrado.'}</p>
        </div>
      </div>
    );
  }

  const isSigned = contract.status === 'signed';
  const signedAtBr = contract.signed_at
    ? new Date(contract.signed_at).toLocaleString('pt-BR')
    : '';

  return (
    <div className="min-h-dvh bg-[#f6f7f9] py-6 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Área imprimível em A4 */}
        <div className="hp-card overflow-hidden student-print-sheet">
          {/* Cabeçalho oficial */}
          <header className="px-6 py-5 bg-[#012d63] text-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="bg-white rounded-xl px-2.5 py-1.5">
                <img
                  src="/assets/HPAcademy_horizontal.svg"
                  alt="HP Academy"
                  className="h-6 w-auto"
                />
              </div>
              <div>
                <h1 className="text-sm sm:text-base font-extrabold uppercase tracking-wide">
                  {contract.title}
                </h1>
                <p className="text-[11px] text-white/80">
                  Ano Letivo {contract.academic_year} • Assinatura Eletrônica HP Academy
                </p>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold uppercase ${
                isSigned
                  ? 'bg-emerald-500 text-white'
                  : 'bg-white/15 text-white border border-white/25'
              }`}
            >
              {isSigned ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Assinado
                </>
              ) : (
                'Aguardando Assinatura'
              )}
            </span>
          </header>

          {/* Corpo congelado do contrato */}
          <div className="p-6 sm:p-8 bg-white">
            <div className="whitespace-pre-wrap text-xs sm:text-sm text-[#0f1f38] leading-relaxed font-normal">
              {contract.rendered_body}
            </div>
          </div>

          {/* Certificado de Assinatura Eletrônica (exibido quando assinado) */}
          {isSigned && (
            <div className="mx-6 mb-6 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase text-emerald-800">
                <ShieldCheck className="h-4 w-4" />
                Certificado de Assinatura Eletrônica (Lei nº 14.063/2020)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-[#0f1f38]">
                <p>
                  <strong>Assinado por:</strong> {contract.signer_name}
                </p>
                <p>
                  <strong>CPF confirmado:</strong> {contract.signer_cpf}
                </p>
                <p>
                  <strong>Data e hora:</strong> {signedAtBr}
                </p>
                <p>
                  <strong>Endereço IP:</strong> {contract.signer_ip || 'Registrado'}
                </p>
                <p className="sm:col-span-2 break-all text-[10px] text-[#5a6577]">
                  <strong>Hash SHA-256 do documento:</strong> {contract.document_hash}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Botão de Download PDF quando já assinado */}
        {isSigned ? (
          <div className="hp-card p-5 flex flex-col sm:flex-row items-center justify-between gap-3 print:hidden">
            <div className="flex items-center gap-2.5 text-emerald-700">
              <FileCheck2 className="h-5 w-5 shrink-0" />
              <div className="text-xs">
                <p className="font-bold">Contrato assinado e arquivado com sucesso!</p>
                <p className="text-[#5a6577]">
                  Uma cópia de confirmação foi enviada para o e-mail cadastrado.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handlePrintSignedPdf}
              className="inline-flex items-center gap-2 rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white px-4 py-2.5 text-xs font-bold cursor-pointer shrink-0"
            >
              <Printer className="h-4 w-4" />
              Baixar / Imprimir PDF Assinado
            </button>
          </div>
        ) : (
          /* Formulário de Aceite Eletrônico */
          <form onSubmit={handleSign} className="hp-card p-6 space-y-4 print:hidden">
            <h2 className="text-sm font-bold text-[#012d63]">Confirmar Aceite e Assinatura</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                  Nome completo do responsável *
                </label>
                <input
                  type="text"
                  required
                  value={signerName}
                  onChange={(e) => setSignerName(e.target.value)}
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2.5 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                  Confirme seu CPF *
                </label>
                <input
                  type="text"
                  required
                  value={signerCpf}
                  onChange={(e) => setSignerCpf(formatCpfMask(e.target.value))}
                  placeholder="000.000.000-00"
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2.5 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
                />
              </div>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl bg-[#f6f7f9] border border-[#d8e0ec] p-3.5 text-xs text-[#0f1f38] cursor-pointer">
              <input
                type="checkbox"
                required
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#eb5b29] rounded shrink-0"
              />
              <span>
                Declaro que li integralmente este contrato e <strong>concordo com todos os termos</strong>,
                reconhecendo a validade jurídica desta assinatura eletrônica.
              </span>
            </label>

            {signError && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {signError}
              </div>
            )}

            <button
              type="submit"
              disabled={signing || !accepted || !signerName.trim() || signerCpf.length < 14}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] disabled:opacity-45 text-white py-3 text-sm font-bold transition-colors cursor-pointer"
            >
              {signing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              Aceitar e Assinar Contrato
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
