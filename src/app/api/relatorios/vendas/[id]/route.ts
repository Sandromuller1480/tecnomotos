import { Buffer } from 'node:buffer';
import { createClient } from '@/lib/supabase/server';
import { buildSaleReportPdf, type SaleReportDetail } from '@/lib/reports/report-pdf';

const one = <T,>(value: T | T[] | null | undefined): T | null => Array.isArray(value) ? value[0] || null : value || null;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return Response.json({ error: 'Não autenticado.' }, { status: 401 });

  const { data: hasPermission } = await supabase.rpc('has_permission', {
    user_uuid: user.id,
    required_permission: 'orders.view'
  });
  if (!hasPermission) return Response.json({ error: 'Acesso negado.' }, { status: 403 });

  const { data: hasFiscalPermission } = await supabase.rpc('has_permission', {
    user_uuid: user.id,
    required_permission: 'fiscal.view'
  });

  const { id } = await params;
  const { data, error } = await supabase
    .from('orders')
    .select(`
      id,
      customer_email,
      customer_name,
      customer_phone,
      status,
      quotation_id,
      total_amount,
      sales_channel,
      payment_method,
      payment_date,
      notes,
      created_at,
      delivery_mode,
      purchase_purpose,
      fiscal_taxpayer_indicator,
      fiscal_state_registration,
      fiscal_recipient_document,
      fiscal_freight_mode,
      fiscal_destination_street,
      fiscal_destination_number,
      fiscal_destination_complement,
      fiscal_destination_neighborhood,
      fiscal_destination_city,
      fiscal_destination_uf,
      fiscal_destination_postal_code,
      customer:customers!orders_customer_id_fkey (
        document,
        state_registration,
        icms_taxpayer_indicator,
        purchase_purpose,
        profiles!customers_id_fkey (full_name, email, phone),
        addresses:customer_addresses (street, number, complement, neighborhood, city, state, postal_code, is_default)
      ),
      order_items (
        item_type,
        description,
        quantity,
        unit_price,
        total_price,
        products:product_id (sku, name, brand, category)
      )
    `)
    .eq('id', id)
    .single();

  if (error || !data) return Response.json({ error: 'Venda não encontrada.' }, { status: 404 });

  const { data: fiscalDocument } = hasFiscalPermission
    ? await supabase
        .from('fiscal_documents')
        .select('id,status,invoice_number,series,access_key,authorized_at,danfe_url,provider,environment,created_at')
        .eq('sale_id', id)
        .in('document_type', ['NFE', 'NFCE'])
        .in('status', ['authorized', 'EMITTED'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null };

  const url = new URL(request.url);
  if (url.searchParams.get('format') === 'danfe') {
    if (!hasFiscalPermission) return Response.json({ error: 'Acesso fiscal negado.' }, { status: 403 });
    if (!fiscalDocument?.danfe_url) return Response.json({ error: 'DANFE não disponível para esta venda.' }, { status: 404 });

    const target = new URL(fiscalDocument.danfe_url, url.origin);
    const allowedHosts = new Set([url.hostname, 'homologacao.focusnfe.com.br', 'api.focusnfe.com.br']);
    if (!['http:', 'https:'].includes(target.protocol) || !allowedHosts.has(target.hostname)) {
      return Response.json({ error: 'Endereço do DANFE não autorizado.' }, { status: 400 });
    }

    const headers = new Headers({ Accept: 'application/pdf' });
    if (target.hostname.endsWith('.focusnfe.com.br')) {
      const token = fiscalDocument.environment === 'production'
        ? process.env.FOCUS_NFE_PRODUCTION_TOKEN
        : process.env.FOCUS_NFE_HOMOLOGATION_TOKEN;
      if (token) headers.set('Authorization', `Basic ${Buffer.from(`${token}:`).toString('base64')}`);
    }

    const danfeResponse = await fetch(target, { headers, cache: 'no-store' });
    if (!danfeResponse.ok || !danfeResponse.body) {
      return Response.json({ error: 'Não foi possível obter o DANFE no provedor fiscal.' }, { status: 502 });
    }

    const disposition = url.searchParams.get('disposition') === 'attachment' ? 'attachment' : 'inline';
    const fileNumber = fiscalDocument.invoice_number || id.slice(0, 8);
    return new Response(danfeResponse.body, {
      status: 200,
      headers: {
        'Content-Type': danfeResponse.headers.get('content-type') || 'application/pdf',
        'Content-Disposition': `${disposition}; filename="nfe-${fileNumber}.pdf"`,
        'Cache-Control': 'private, no-store'
      }
    });
  }

  const customer = one(data.customer);
  const profile = one(customer?.profiles);
  const addresses = Array.isArray(customer?.addresses) ? customer.addresses : customer?.addresses ? [customer.addresses] : [];
  const address = addresses.find((item) => item.is_default) || addresses[0];
  const { data: serviceOrder } = data.quotation_id
    ? await supabase
        .from('service_orders')
        .select('id, status')
        .eq('quotation_id', data.quotation_id)
        .maybeSingle()
    : { data: null };

  const detail: SaleReportDetail = {
    kind: 'sale',
    id: data.id,
    status: data.status,
    salesChannel: data.sales_channel || 'ONLINE',
    paymentMethod: data.payment_method || (data.sales_channel === 'ONLINE' ? 'Pagamento online' : null),
    paymentDate: data.payment_date,
    createdAt: data.created_at,
    notes: data.notes,
    total: Number(data.total_amount) || 0,
    fiscalDocument: fiscalDocument
      ? {
          id: fiscalDocument.id,
          status: fiscalDocument.status,
          number: fiscalDocument.invoice_number,
          series: fiscalDocument.series,
          accessKey: fiscalDocument.access_key,
          authorizedAt: fiscalDocument.authorized_at,
          hasDanfe: Boolean(fiscalDocument.danfe_url)
        }
      : null,
    serviceOrder: serviceOrder
      ? { id: serviceOrder.id, status: serviceOrder.status }
      : null,
    fiscalContext: {
      issuerUf: process.env.FISCAL_UF || 'MT',
      deliveryMode: data.delivery_mode === 'delivery' ? 'delivery' : data.delivery_mode === 'pickup' ? 'pickup' : null,
      taxpayerIndicator: data.fiscal_taxpayer_indicator || customer?.icms_taxpayer_indicator || null,
      purchasePurpose: data.purchase_purpose || customer?.purchase_purpose || null,
      recipientName: data.customer_name || profile?.full_name || null,
      recipientDocument: data.fiscal_recipient_document || customer?.document || null,
      freightMode: data.fiscal_freight_mode || (data.delivery_mode === 'pickup' ? 'none' : null),
      stateRegistration: data.fiscal_state_registration || customer?.state_registration || null,
      street: data.fiscal_destination_street || address?.street || null,
      number: data.fiscal_destination_number || address?.number || null,
      complement: data.fiscal_destination_complement || address?.complement || null,
      neighborhood: data.fiscal_destination_neighborhood || address?.neighborhood || null,
      city: data.fiscal_destination_city || address?.city || null,
      destinationUf: data.fiscal_destination_uf || address?.state || null,
      postalCode: data.fiscal_destination_postal_code || address?.postal_code || null
    },
    customer: {
      name: data.customer_name || profile?.full_name || 'Cliente não identificado',
      email: data.customer_email || profile?.email,
      phone: data.customer_phone || profile?.phone,
      document: customer?.document,
      address: address
        ? `${address.street}, ${address.number}${address.complement ? ` - ${address.complement}` : ''}, ${address.neighborhood}, ${address.city}/${address.state} - ${address.postal_code}`
        : null
    },
    items: (data.order_items || []).map((row) => {
      const product = one(row.products);
      const quantity = Number(row.quantity) || 0;
      const unitPrice = Number(row.unit_price) || 0;
      return {
        itemType: row.item_type === 'SERVICE' ? 'SERVICE' : 'PRODUCT',
        sku: product?.sku,
        name: row.description || product?.name || (row.item_type === 'SERVICE' ? 'Serviço' : 'Produto removido'),
        brand: product?.brand,
        category: product?.category,
        quantity,
        unitPrice,
        total: Number(row.total_price) || quantity * unitPrice
      };
    })
  };

  if (url.searchParams.get('format') === 'pdf') {
    return new Response(buildSaleReportPdf(detail), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="venda-${detail.id.slice(0, 8)}.pdf"`,
        'Cache-Control': 'no-store'
      }
    });
  }

  return Response.json(detail, { headers: { 'Cache-Control': 'no-store' } });
}
