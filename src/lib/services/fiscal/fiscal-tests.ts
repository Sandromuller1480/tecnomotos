import { createFiscalProvider, getFiscalRuntimeConfig } from './FiscalProviderFactory';
import { mapFiscalPaymentMethod } from './FiscalPaymentMapper';
import { MockFiscalProvider } from './providers/MockFiscalProvider';
import { FocusNFeProvider } from './providers/FocusNFeProvider';
import { validateNfeSale } from './validateNfeSale';
import { FiscalCompanySettings, FiscalSale } from './types';
import { FiscalResolutionError, FiscalRuleRecord, resolveFiscalItem } from '../../fiscal/rules/engine';
import { isValidGtin } from '../../products/schema';
import { inferPurchaseFiscalProfile } from '../../purchases/fiscal-classification';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }

  console.log(`  [OK] ${message}`);
}

async function runAllTests() {
  console.log('==================================================');
  console.log('EXECUTANDO TESTES DO MODULO FISCAL FOCUS NFE');
  console.log('==================================================\n');

  const originalProvider = process.env.FISCAL_PROVIDER;
  const originalEnvironment = process.env.FISCAL_ENVIRONMENT;
  const originalProductionEnabled = process.env.FISCAL_PRODUCTION_ENABLED;
  const originalHomologationToken = process.env.FOCUS_NFE_HOMOLOGATION_TOKEN;
  const originalFetch = globalThis.fetch;

  try {
    process.env.FISCAL_PROVIDER = 'mock';
    process.env.FISCAL_ENVIRONMENT = 'mock';
    process.env.FISCAL_PRODUCTION_ENABLED = 'false';

    const company: FiscalCompanySettings = {
      companyName: 'TECNOMOTOS',
      cnpj: '22010781000138',
      stateRegistration: '0012345678',
      uf: 'MT',
      city: 'Tangara da Serra',
      ibgeCityCode: '5107958',
      crt: '1',
      nfeSeries: '1'
    };

    const sale: FiscalSale = {
      id: 'order-test',
      documentModel: '55',
      customerName: 'Cliente de Teste',
      customerDocument: '12345678909',
      customerEmail: 'cliente@exemplo.com',
      destinationUf: 'MT',
      taxpayerIndicator: 'non_contributor',
      purchasePurpose: 'final_consumption',
      freightMode: 'none',
      destinationAddress: {
        street: 'Rua de Teste', number: '100', neighborhood: 'Centro',
        city: 'Tangara da Serra', state: 'MT', postalCode: '78300000'
      },
      totalAmount: 100,
      paymentMethod: 'pix',
      items: [{
        id: 'item-1',
        name: 'Produto fiscal completo',
        quantity: 1,
        unitPrice: 100,
        ncm: '87141000',
        cfop: '5102',
        csosn: '102',
        fiscalRuleId: 'rule-internal-no-st',
        fiscalRuleVersion: 1,
        origin: 0,
        unit: 'UN',
        taxParameters: {
          pis_situacao_tributaria: '08',
          cofins_situacao_tributaria: '08',
          ipi_situacao_tributaria: '53',
          ipi_codigo_enquadramento_legal: '999'
        }
      }]
    };

    console.log('1. Validando mapeamento de pagamentos...');
    assert(mapFiscalPaymentMethod('pix') === '17', 'PIX deve ser mapeado para codigo fiscal 17');
    assert(mapFiscalPaymentMethod('cash') === '01', 'Dinheiro deve ser mapeado para codigo fiscal 01');
    assert(mapFiscalPaymentMethod('credit_card') === '03', 'Credito deve ser mapeado para codigo fiscal 03');
    assert(mapFiscalPaymentMethod('debit_card') === '04', 'Debito deve ser mapeado para codigo fiscal 04');

    console.log('\n2. Validando venda NF-e...');
    assert(validateNfeSale(company, sale).length === 0, 'Venda fiscal completa deve passar na validacao');
    assert(
      validateNfeSale(company, { ...sale, items: [{ ...sale.items[0], ncm: '' }] }).some((message) => message.includes('NCM')),
      'Produto sem NCM deve bloquear emissao'
    );
    assert(
      validateNfeSale(company, { ...sale, items: [{ ...sale.items[0], taxParameters: {} }] }).some((message) => message.includes('PIS')),
      'Regra sem CST do PIS deve bloquear emissao antes de chegar a Focus'
    );

    console.log('\n3. Validando motor de regras por item...');
    const approvedRule: FiscalRuleRecord = {
      id: 'rule-internal-no-st', name: 'Interna sem ST aprovada para teste', version: 1, status: 'approved',
      companyCrt: '1', fiscalProfileId: 'profile-no-st', operationType: 'sale', documentModel: '55',
      originScope: 'internal', destinationScope: 'internal', taxpayerIndicator: 'non_contributor',
      purchasePurpose: 'final_consumption', cfop: '5102', csosn: '102', validFrom: '2026-01-01',
      approvedBy: 'fixture-accountant', approvedAt: '2026-01-01T00:00:00.000Z', source: 'fixture de teste controlada'
    };
    const product = { id: 'p1', sku: 'TESTE-1', name: 'Produto teste', fiscalStatus: 'complete' as const, fiscalProfileId: 'profile-no-st', ncm: '87141000', origin: 0, unit: 'UN', withoutGtin: true };
    const context = { companyCrt: '1', issuerUf: 'MT', destinationUf: 'MT', destinationScope: 'internal' as const, taxpayerIndicator: 'non_contributor' as const, purchasePurpose: 'final_consumption' as const, operationType: 'sale' as const, documentModel: '55' as const, occurredAt: new Date('2026-11-04T12:00:00Z') };
    assert(resolveFiscalItem(context, product, [approvedRule]).cfop === '5102', 'Regra interna aprovada deve resolver 5102/102');

    let pendingBlocked = false;
    let pendingIdentifiedProfile = false;
    try { resolveFiscalItem(context, { ...product, fiscalStatus: 'pending', fiscalProfileId: null }, [approvedRule]); } catch (error) {
      pendingBlocked = error instanceof FiscalResolutionError && error.code === 'PRODUCT_PENDING';
      pendingIdentifiedProfile = error instanceof FiscalResolutionError
        && Array.isArray(error.details.missing)
        && error.details.missing.includes('perfil fiscal aprovado');
    }
    assert(pendingBlocked, 'Produto sem perfil aprovado deve permanecer pendente e bloquear emissão');
    assert(pendingIdentifiedProfile, 'Erro de produto pendente deve identificar o perfil fiscal ausente');
    assert(resolveFiscalItem(context, { ...product, sku: 'SKU-HOMOLOGACAO' }, [approvedRule]).productId === product.id, 'SKU de homologação não deve bloquear emissão');

    let conflictBlocked = false;
    try { resolveFiscalItem(context, product, [approvedRule, { ...approvedRule, id: 'rule-conflict', name: 'Conflito' }]); } catch (error) { conflictBlocked = error instanceof FiscalResolutionError && error.code === 'CONFLICTING_RULES'; }
    assert(conflictBlocked, 'Duas regras aprovadas devem bloquear por conflito');

    let expiredBlocked = false;
    try { resolveFiscalItem(context, product, [{ ...approvedRule, validTo: '2026-01-31' }]); } catch (error) { expiredBlocked = error instanceof FiscalResolutionError && error.code === 'NO_RULE'; }
    assert(expiredBlocked, 'Regra vencida não deve ser aplicada');

    let interstateNonContributorBlocked = false;
    try { resolveFiscalItem({ ...context, destinationUf: 'GO', destinationScope: 'interstate', documentModel: '55' }, product, [approvedRule]); } catch (error) { interstateNonContributorBlocked = error instanceof FiscalResolutionError && error.code === 'NO_RULE'; }
    assert(interstateNonContributorBlocked, 'Não contribuinte interestadual não deve cair silenciosamente em 6102');
    assert(isValidGtin('7898357417892'), 'GTIN-13 válido deve passar no dígito verificador');
    assert(!isValidGtin('7898357417893'), 'GTIN com dígito verificador inválido deve falhar');

    console.log('\n4. Validando provider mock...');
    const mockProvider = new MockFiscalProvider();
    const result = await mockProvider.issueNfe({
      operationId: '12345678-1234-1234-1234-123456789012',
      reference: 'tecnomotos-nfe-order-test',
      environment: 'mock',
      company,
      sale
    });
    assert(result.status === 'authorized', 'MockFiscalProvider deve autorizar sem chamada externa');
    assert(String(result.accessKey).startsWith('MOCK-NFE-'), 'Mock nao deve gerar chave fiscal real');

    console.log('\n5. Validando payload tributario da Focus...');
    process.env.FOCUS_NFE_HOMOLOGATION_TOKEN = 'token-de-teste';
    let focusPayloadBody = '{}';
    globalThis.fetch = async (_input, init) => {
      focusPayloadBody = String(init?.body || '{}');
      return new Response(JSON.stringify({ status: 'autorizado', ref: 'teste-focus' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    };
    const focusResult = await new FocusNFeProvider('homologation').issueNfe({
      operationId: '12345678-1234-1234-1234-123456789012',
      reference: 'tecnomotos-focus-payload-test',
      environment: 'homologation',
      company,
      sale
    });
    const focusPayload = JSON.parse(focusPayloadBody) as {
      tipo_documento?: string;
      finalidade_emissao?: string;
      items?: Array<Record<string, unknown>>;
    };
    const focusItem = (focusPayload.items || [])[0];
    assert(focusResult.status === 'authorized', 'Resposta autorizada da Focus deve ser mapeada');
    assert(focusPayload.tipo_documento === '1', 'NF-e de venda deve ser enviada como nota de saida');
    assert(focusPayload.finalidade_emissao === '1', 'NF-e de venda deve ser enviada com finalidade normal');
    assert(focusItem.icms_origem === '0', 'Origem deve usar o campo icms_origem aceito pela Focus');
    assert(focusItem.icms_situacao_tributaria === '102', 'CSOSN deve usar icms_situacao_tributaria');
    assert(focusItem.pis_situacao_tributaria === '08', 'CST PIS da regra deve chegar ao item');
    assert(focusItem.cofins_situacao_tributaria === '08', 'CST COFINS da regra deve chegar ao item');
    assert(focusItem.ipi_situacao_tributaria === '53', 'NF-e modelo 55 deve manter o CST IPI da regra');

    globalThis.fetch = async () => new Response(JSON.stringify({
      mensagem: 'Erro na validacao do Schema XML',
      erros: [{ campo: 'tipo_documento', mensagem: 'campo obrigatorio' }]
    }), { status: 422, headers: { 'content-type': 'application/json' } });
    let detailedFocusError = '';
    try {
      await new FocusNFeProvider('homologation').issueNfe({
        operationId: '12345678-1234-1234-1234-123456789012',
        reference: 'tecnomotos-focus-error-test',
        environment: 'homologation',
        company,
        sale
      });
    } catch (error) {
      detailedFocusError = error instanceof Error ? error.message : '';
    }
    assert(detailedFocusError.includes('tipo_documento: campo obrigatorio'), 'Detalhe de validacao da Focus deve chegar ao frontend');
    globalThis.fetch = originalFetch;

    console.log('\n6. Validando factory e bloqueio de producao...');
    const config = getFiscalRuntimeConfig();
    assert(config.provider === 'mock', 'FISCAL_PROVIDER deve permanecer mock por padrao de teste');
    assert(createFiscalProvider().name === 'mock', 'Factory deve criar MockFiscalProvider em modo mock');

    process.env.FISCAL_PROVIDER = 'focusnfe';
    process.env.FISCAL_ENVIRONMENT = 'production';
    process.env.FISCAL_PRODUCTION_ENABLED = 'false';

    let blockedProduction = false;
    try {
      getFiscalRuntimeConfig();
    } catch (error) {
      blockedProduction = error instanceof Error && error.message.includes('Producao fiscal bloqueada');
    }
    assert(blockedProduction, 'Producao Focus deve exigir FISCAL_PRODUCTION_ENABLED=true');

    console.log('\n7. Validando classificação fiscal da NF-e de compra...');
    assert(
      inferPurchaseFiscalProfile({ cst: '60', cfop: '5405' }).suggestion === 'with_st',
      'CST 60 e CFOP 5405 devem sugerir perfil com ST'
    );
    assert(
      inferPurchaseFiscalProfile({ cst: '90', cfop: '5102' }).suggestion === 'without_st',
      'CST 90 e CFOP 5102 devem sugerir perfil sem ST'
    );
    assert(
      inferPurchaseFiscalProfile({ cst: '60', cfop: '5102' }).suggestion === 'conflict',
      'Sinais contraditórios devem exigir revisão manual'
    );
    assert(
      inferPurchaseFiscalProfile({ cst: '00', cfop: '5949' }).suggestion === 'unknown',
      'XML sem regra exata não deve receber perfil automaticamente'
    );
    assert(
      inferPurchaseFiscalProfile({ icmsValueStRetained: 12.5 }).suggestion === 'with_st',
      'Valor de ICMS-ST retido deve sugerir perfil com ST'
    );

    console.log('\n==================================================');
    console.log('TESTES FISCAIS PASSARAM COM SUCESSO');
    console.log('==================================================');
  } finally {
    process.env.FISCAL_PROVIDER = originalProvider;
    process.env.FISCAL_ENVIRONMENT = originalEnvironment;
    process.env.FISCAL_PRODUCTION_ENABLED = originalProductionEnabled;
    process.env.FOCUS_NFE_HOMOLOGATION_TOKEN = originalHomologationToken;
    globalThis.fetch = originalFetch;
  }
}

runAllTests().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Erro desconhecido nos testes fiscais');
  process.exit(1);
});
