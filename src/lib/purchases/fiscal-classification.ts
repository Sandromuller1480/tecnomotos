export type PurchaseFiscalProfileSuggestion = 'with_st' | 'without_st' | 'conflict' | 'unknown';

export interface PurchaseFiscalEvidence {
  cst?: string | null;
  csosn?: string | null;
  cfop?: string | null;
  icmsBaseSt?: number | null;
  icmsValueSt?: number | null;
  icmsBaseStRetained?: number | null;
  icmsValueStRetained?: number | null;
}

export interface PurchaseFiscalInference {
  suggestion: PurchaseFiscalProfileSuggestion;
  stSignals: string[];
  withoutStSignals: string[];
}

const digitsOnly = (value: string | null | undefined) => (value || '').replace(/\D/g, '');
const positive = (value: number | null | undefined) => Number.isFinite(Number(value)) && Number(value) > 0;

/**
 * Infere o perfil de revenda somente a partir de evidencias fiscais exatas da NF-e.
 * Sinais contraditorios nunca sao resolvidos automaticamente.
 */
export function inferPurchaseFiscalProfile(evidence: PurchaseFiscalEvidence): PurchaseFiscalInference {
  const cst = digitsOnly(evidence.cst).padStart(evidence.cst ? 2 : 0, '0');
  const csosn = digitsOnly(evidence.csosn);
  const cfop = digitsOnly(evidence.cfop);
  const stSignals: string[] = [];
  const withoutStSignals: string[] = [];

  if (cst === '60') stSignals.push('CST 60');
  if (csosn === '500') stSignals.push('CSOSN 500');
  if (['1403', '2403', '5405', '6403'].includes(cfop)) stSignals.push(`CFOP ${cfop}`);
  if ([evidence.icmsBaseSt, evidence.icmsValueSt, evidence.icmsBaseStRetained, evidence.icmsValueStRetained].some(positive)) {
    stSignals.push('valores de ICMS-ST informados');
  }

  if (cst === '90') withoutStSignals.push('CST 90');
  if (csosn === '102') withoutStSignals.push('CSOSN 102');
  if (['1102', '2102', '5102', '6102'].includes(cfop)) withoutStSignals.push(`CFOP ${cfop}`);

  const suggestion: PurchaseFiscalProfileSuggestion = stSignals.length && withoutStSignals.length
    ? 'conflict'
    : stSignals.length
      ? 'with_st'
      : withoutStSignals.length
        ? 'without_st'
        : 'unknown';

  return { suggestion, stSignals, withoutStSignals };
}
