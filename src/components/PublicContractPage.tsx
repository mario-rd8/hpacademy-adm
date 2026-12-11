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
import { PrintSheet } from './PrintSheet';

interface PublicContractPageProps {
  token: string;
}

export function PublicContractPage({ token }: PublicContractPageProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [contracts, setContracts] = useState<StudentContract[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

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
        const list: StudentContract[] = Array.isArray(data.contracts)
          ? data.contracts
          : data.contract
            ? [data.contract]
            : [];
        if (!resp.ok || list.length === 0) {
          throw new Error(data.error || 'Contrato não encontrado ou link inválido.');
        }
        if (!active) return;
        setContracts(list);
        setActiveIndex(0);
        const first = list[0];
        setSignerName(first.signer_name || first.recipient_name || '');
        if (first.signer_cpf) setSignerCpf(formatCpfMask(first.signer_cpf));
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
    if (contracts.length === 0) return;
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
      if (Array.isArray(data.contracts) && data.contracts.length > 0) {
        setContracts(data.contracts as StudentContract[]);
      } else if (data.contract) {
        setContracts([data.contract as StudentContract]);
      }
    } catch (err) {
      setSignError(err instanceof Error ? err.message : 'Erro ao assinar contrato.');
    } finally {
      setSigning(false);
    }
  }

  function handlePrintSignedPdf(target: StudentContract) {
    const prev = document.title;
    const safeName = `${target.academic_year}_${target.title}_${target.recipient_name || 'Aluno'}`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    document.title = safeName;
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

  if (error || contracts.length === 0) {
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

  const allSigned = contracts.every((c) => c.status === 'signed');
  const activeContract = contracts[activeIndex] || contracts[0];
  const isSigned = activeContract.status === 'signed';
  const signedAtBr = activeContract.signed_at
    ? new Date(activeContract.signed_at).toLocaleString('pt-BR')
    : '';

  return (
    <div className="min-h-dvh bg-[#f6f7f9] py-6 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-4">
        {/* Barra de abas quando há 2+ contratos no Envelope Único */}
        {contracts.length > 1 && (
          <div className="hp-card p-3 space-y-2 print:hidden">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-[#012d63] uppercase tracking-wider text-[11px]">
                Pacote de Contratos ({contracts.length} documentos)
              </span>
              <span className="text-[11px] text-[#5a6577]">
                Leia cada aba e assine todos de uma vez abaixo
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {contracts.map((c, idx) => {
                const selected = idx === activeIndex;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      selected
                        ? 'bg-[#012d63] text-white border-[#012d63]'
                        : 'bg-[#f6f7f9] text-[#5a6577] border-[#d0d9e6] hover:border-[#012d63]/40'
                    }`}
                  >
                    <span>
                      {idx + 1}. {c.title}
                    </span>
                    {c.status === 'signed' && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Área visual na tela (contrato selecionado) */}
        <div className="hp-card overflow-hidden">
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
                  {activeContract.title}
                </h1>
                <p className="text-[11px] text-white/80">
                  Ano Letivo {activeContract.academic_year} • Assinatura Eletrônica HP Academy
                  {contracts.length > 1 ? ` • Documento ${activeIndex + 1} de ${contracts.length}` : ''}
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
              {activeContract.rendered_body}
            </div>
          </div>

          {/* Certificado Individual de Assinatura Eletrônica */}
          {isSigned && (
            <div className="mx-6 mb-6 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase text-emerald-800">
                <ShieldCheck className="h-4 w-4" />
                Certificado de Assinatura Eletrônica (Lei nº 14.063/2020)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-[#0f1f38]">
                <p>
                  <strong>Assinado por:</strong> {activeContract.signer_name}
                </p>
                <p>
                  <strong>CPF confirmado:</strong> {activeContract.signer_cpf}
                </p>
                <p>
                  <strong>Data e hora:</strong> {signedAtBr}
                </p>
                <p>
                  <strong>Endereço IP:</strong> {activeContract.signer_ip || 'Registrado'}
                </p>
                <p className="sm:col-span-2 break-all text-[10px] text-[#5a6577]">
                  <strong>Hash SHA-256 individual:</strong> {activeContract.document_hash}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Portal A4 para impressão limpa do contrato */}
        <PrintSheet>
          <div className="space-y-4 bg-white text-[#0f1f38]">
            <header className="px-5 py-4 bg-[#012d63] text-white rounded-xl flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="bg-white rounded-lg px-2 py-1">
                  <img
                    src="/assets/HPAcademy_horizontal.svg"
                    alt="HP Academy"
                    className="h-5 w-auto"
                  />
                </div>
                <div>
                  <h1 className="text-sm font-extrabold uppercase tracking-wide">
                    {activeContract.title}
                  </h1>
                  <p className="text-[10px] text-white/80">
                    Ano Letivo {activeContract.academic_year} • Assinatura Eletrônica HP Academy
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-bold uppercase">
                {isSigned ? 'Assinado' : 'Aguardando Assinatura'}
              </span>
            </header>

            <div className="whitespace-pre-wrap text-xs leading-relaxed">
              {activeContract.rendered_body}
            </div>

            {isSigned && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-1.5 text-[11px]">
                <p className="font-extrabold uppercase text-emerald-800">
                  Certificado de Assinatura Eletrônica (Lei nº 14.063/2020)
                </p>
                <p>
                  <strong>Assinado por:</strong> {activeContract.signer_name} •{' '}
                  <strong>CPF:</strong> {activeContract.signer_cpf}
                </p>
                <p>
                  <strong>Data e hora:</strong> {signedAtBr} • <strong>IP:</strong>{' '}
                  {activeContract.signer_ip || 'Registrado'}
                </p>
                <p className="break-all text-[10px] text-[#5a6577]">
                  <strong>Hash SHA-256:</strong> {activeContract.document_hash}
                </p>
              </div>
            )}
          </div>
        </PrintSheet>

        {/* Rodapé: Download PDF (se assinado) ou Formulário Único de Aceite */}
        {allSigned ? (
          <div className="hp-card p-5 flex flex-col sm:flex-row items-center justify-between gap-3 print:hidden">
            <div className="flex items-center gap-2.5 text-emerald-700">
              <FileCheck2 className="h-5 w-5 shrink-0" />
              <div className="text-xs">
                <p className="font-bold">
                  {contracts.length > 1
                    ? `Todos os ${contracts.length} contratos foram assinados com sucesso!`
                    : 'Contrato assinado e arquivado com sucesso!'}
                </p>
                <p className="text-[#5a6577]">
                  Uma cópia de confirmação foi enviada para o e-mail cadastrado.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handlePrintSignedPdf(activeContract)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white px-4 py-2.5 text-xs font-bold cursor-pointer shrink-0"
            >
              <Printer className="h-4 w-4" />
              Baixar / Imprimir PDF{contracts.length > 1 ? ` (${activeIndex + 1}/${contracts.length})` : ''}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSign} className="hp-card p-6 space-y-4 print:hidden">
            <div>
              <h2 className="text-sm font-bold text-[#012d63]">
                Confirmar Aceite e Assinatura
                {contracts.length > 1 ? ` (${contracts.length} contratos)` : ''}
              </h2>
              {contracts.length > 1 && (
                <p className="text-xs text-[#5a6577] mt-0.5">
                  Sua assinatura única abaixo será registrada individualmente em cada um dos{' '}
                  <strong>{contracts.length} contratos</strong> deste pacote.
                </p>
              )}
            </div>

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
                Declaro que li integralmente{' '}
                {contracts.length > 1
                  ? `os ${contracts.length} contratos listados acima`
                  : 'este contrato'}{' '}
                e <strong>concordo com todos os termos</strong>, reconhecendo a validade jurídica
                desta assinatura eletrônica.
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
              {contracts.length > 1
                ? `Aceitar e Assinar Todos (${contracts.length} contratos)`
                : 'Aceitar e Assinar Contrato'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
