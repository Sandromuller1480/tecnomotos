'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Image as ImageIcon, Pencil, Search, ShieldAlert } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Breadcrumb } from '@/components/layout/Breadcrumb';
import { ProductFormModal, ProductFormState, ProductFieldErrors } from '@/components/products/ProductFormModal';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { Skeleton } from '@/components/ui/skeleton';
import { Modal } from '@/components/ui/modal';
import { Select } from '@/components/ui/select';
import { productFormSchema } from '@/lib/products/schema';

interface Product {
  id: string;
  sku: string;
  location: string | null;
  name: string;
  brand: string | null;
  price: number;
  stock_quantity: number;
  category: string | null;
  image_url?: string | null;
  min_stock_quantity?: number | null;
  show_in_store?: boolean;
  gtin?: string | null;
  without_gtin?: boolean;
  ncm?: string | null;
  cest?: string | null;
  origin?: number | null;
  fiscal_origin?: number | null;
  unit?: string | null;
  taxable_unit?: string | null;
  fiscal_status?: 'pending' | 'review_required' | 'complete';
  last_purchase_cost?: number | null;
  average_purchase_cost?: number | null;
  last_purchase_at?: string | null;
  preferred_supplier_id?: string | null;
  fiscal_tax_profile_id?: string | null;
}

interface ApprovedFiscalProfile {
  id: string;
  name: string;
  code: string;
  version: number;
}

const emptyForm: ProductFormState = {
  sku: '', name: '', brand: '', category: '', location: '', price: '', stockQuantity: '0', minStock: '0',
  ncm: '', cest: '', fiscalOrigin: '', fiscalUnit: 'UN', gtin: '', withoutGtin: false, showInStore: false
};

function productToForm(product: Product): ProductFormState {
  const fiscalOrigin = product.fiscal_origin ?? product.origin;
  return {
    sku: product.sku || '', name: product.name || '', brand: product.brand || '', category: product.category || '',
    location: product.location || '', price: String(product.price ?? ''), stockQuantity: String(product.stock_quantity ?? 0),
    minStock: String(product.min_stock_quantity ?? 0), ncm: product.ncm || '', cest: product.cest || '',
    fiscalOrigin: (fiscalOrigin === null || fiscalOrigin === undefined ? '' : String(fiscalOrigin)) as ProductFormState['fiscalOrigin'],
    fiscalUnit: product.unit || product.taxable_unit || 'UN', gtin: product.gtin || '',
    withoutGtin: Boolean(product.without_gtin), showInStore: Boolean(product.show_in_store)
  };
}

const generatedSku = () => `TM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

export default function AdminProductsPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { error: showError, success: showSuccess } = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [approvedProfiles, setApprovedProfiles] = useState<ApprovedFiscalProfile[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [canEdit, setCanEdit] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductFormState>(emptyForm);
  const [initialForm, setInitialForm] = useState<ProductFormState>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<ProductFieldErrors>({});
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [quickClassifyProduct, setQuickClassifyProduct] = useState<Product | null>(null);
  const [isClassifying, setIsClassifying] = useState(false);

  const fetchProducts = useCallback(async () => {
    const [productResult, profileResult] = await Promise.all([
      supabase.from('products').select('*').order('created_at', { ascending: false }),
      supabase.from('fiscal_tax_profiles').select('id,name,code,version').eq('status', 'approved').eq('is_active', true).order('name')
    ]);
    if (productResult.error) throw productResult.error;
    if (profileResult.error) throw profileResult.error;
    setProducts((productResult.data || []) as Product[]);
    setApprovedProfiles((profileResult.data || []) as ApprovedFiscalProfile[]);
  }, [supabase]);

  useEffect(() => {
    async function load() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return router.push('/login');
        const [{ data: hasView }, { data: hasUpdate }] = await Promise.all([
          supabase.rpc('has_permission', { user_uuid: user.id, required_permission: 'products.view' }),
          supabase.rpc('has_permission', { user_uuid: user.id, required_permission: 'products.price.update' })
        ]);
        if (!hasView) return router.push('/403');
        setCanEdit(Boolean(hasUpdate));
        await fetchProducts();
      } catch (error) {
        showError('Erro ao carregar produtos', error instanceof Error ? error.message : 'Tente novamente.');
      } finally {
        setIsLoading(false);
      }
    }
    load();
  }, [fetchProducts, router, showError, supabase]);

  const categories = useMemo(() => Array.from(new Set(products.map((product) => product.category).filter(Boolean) as string[])).sort(), [products]);
  const dirty = imageFile !== null || JSON.stringify(form) !== JSON.stringify(initialForm);

  const closeModal = (force = false) => {
    if (!force && dirty && !window.confirm('Descartar as alterações não salvas?')) return;
    setModalMode(null);
    setSelectedProduct(null);
    setForm(emptyForm);
    setInitialForm(emptyForm);
    setFieldErrors({});
    setImageFile(null);
  };

  const openCreate = () => {
    const next = { ...emptyForm };
    setForm(next);
    setInitialForm(next);
    setSelectedProduct(null);
    setModalMode('create');
  };

  const openEdit = (product: Product) => {
    const next = productToForm(product);
    setForm(next);
    setInitialForm(next);
    setSelectedProduct(product);
    setModalMode('edit');
  };

  const changeField = (field: keyof ProductFormState, value: string | boolean) => {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
  };

  const uploadImage = async (sku: string) => {
    if (!imageFile) return selectedProduct?.image_url || null;
    const extension = imageFile.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `products/${sku}_${Date.now()}.${extension}`;
    const { error } = await supabase.storage.from('product-images').upload(path, imageFile, { upsert: false });
    if (error) throw error;
    return supabase.storage.from('product-images').getPublicUrl(path).data.publicUrl;
  };

  const submitProduct = async () => {
    if (isSaving || !modalMode) return false;
    const parsed = productFormSchema.safeParse({
      ...form, price: Number(form.price || 0), stockQuantity: Number(form.stockQuantity || 0), minStock: Number(form.minStock || 0)
    });
    if (!parsed.success) {
      const errors: ProductFieldErrors = {};
      for (const issue of parsed.error.issues) errors[issue.path[0] as keyof ProductFormState] = issue.message;
      setFieldErrors(errors);
      return false;
    }

    setIsSaving(true);
    try {
      const sku = parsed.data.sku || generatedSku();
      const imageUrl = await uploadImage(sku);
      const commonPayload = {
        sku, name: parsed.data.name, brand: parsed.data.brand || null, category: parsed.data.category || null,
        location: parsed.data.location || null, price: parsed.data.price, min_stock_quantity: parsed.data.minStock,
        image_url: imageUrl, show_in_store: parsed.data.showInStore,
        gtin: parsed.data.withoutGtin ? null : parsed.data.gtin || null, without_gtin: parsed.data.withoutGtin,
        ncm: parsed.data.ncm || null, cest: parsed.data.cest || null,
        origin: parsed.data.fiscalOrigin === '' ? null : Number(parsed.data.fiscalOrigin),
        fiscal_origin: parsed.data.fiscalOrigin === '' ? null : Number(parsed.data.fiscalOrigin),
        unit: parsed.data.fiscalUnit, taxable_unit: parsed.data.fiscalUnit
      };

      if (modalMode === 'create') {
        const { error } = await supabase.from('products').insert({ ...commonPayload, stock_quantity: parsed.data.stockQuantity });
        if (error) throw error;
      } else {
        if (!selectedProduct) throw new Error('Produto não selecionado.');
        const { error } = await supabase.from('products').update(commonPayload).eq('id', selectedProduct.id);
        if (error) throw error;
      }

      const savedMode = modalMode;
      closeModal(true);
      await fetchProducts();
      if (savedMode === 'create') {
        showSuccess('Produto salvo', 'A classificação fiscal permanece pendente até que um perfil aprovado seja vinculado.');
      }
      return true;
    } catch (error) {
      showError('Não foi possível salvar', error instanceof Error ? error.message : 'Tente novamente.');
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const adjustStock = async (delta: number, reason: string) => {
    if (!selectedProduct || !Number.isFinite(delta) || delta === 0) throw new Error('Informe um ajuste válido.');
    const { data, error } = await supabase.rpc('adjust_product_stock', {
      p_product_id: selectedProduct.id, p_quantity_delta: delta, p_reason: reason
    });
    if (error) {
      showError('Ajuste não realizado', error.message);
      throw error;
    }
    const balance = Number(data);
    setSelectedProduct((current) => current ? { ...current, stock_quantity: balance } : current);
    setProducts((current) => current.map((product) => product.id === selectedProduct.id ? { ...product, stock_quantity: balance } : product));
    showSuccess('Estoque ajustado', `Novo saldo: ${balance.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}. A movimentação foi registrada.`);
  };

  const openQuickClassification = (product: Product) => {
    const missing: string[] = [];
    if (!/^\d{8}$/.test(product.ncm || '')) missing.push('NCM');
    if (product.fiscal_origin === null || product.fiscal_origin === undefined) missing.push('origem da mercadoria');
    if (!product.unit?.trim()) missing.push('unidade comercial');
    if (!product.without_gtin && !product.gtin) missing.push('GTIN ou indicação de produto sem GTIN');
    if (missing.length) {
      showError('Complete os dados fiscais', `Antes de escolher o perfil, informe: ${missing.join(', ')}.`);
      return;
    }
    setQuickClassifyProduct(product);
  };

  const classifyWithProfile = async (profileId: string) => {
    const product = quickClassifyProduct;
    if (!product || !profileId || isClassifying) return;
    setIsClassifying(true);
    try {
      const { error } = await supabase.rpc('classify_product_fiscal', {
        p_product_id: product.id,
        p_profile_id: profileId,
        p_ncm: product.ncm,
        p_cest: product.cest || null,
        p_fiscal_origin: product.fiscal_origin,
        p_unit: product.unit,
        p_gtin: product.without_gtin ? null : product.gtin,
        p_without_gtin: Boolean(product.without_gtin),
        p_source: 'Seleção rápida no catálogo de produtos',
        p_review_notes: 'Perfil fiscal aprovado selecionado manualmente no catálogo de produtos.'
      });
      if (error) throw error;
      await fetchProducts();
      setQuickClassifyProduct(null);
      showSuccess('Classificação concluída', `${product.name} está com os dados fiscais completos.`);
    } catch (error) {
      showError('Não foi possível classificar', error instanceof Error ? error.message : 'Tente novamente.');
    } finally {
      setIsClassifying(false);
    }
  };

  const filteredProducts = products.filter((product) => {
    const query = searchQuery.toLowerCase().trim();
    return !query || [product.sku, product.name, product.brand, product.location, product.category].some((value) => value?.toLowerCase().includes(query));
  });

  return (
    <div className="relative space-y-6 text-left">
      <div>
        <Breadcrumb items={[{ label: 'Catálogo' }, { label: 'Produtos' }]} />
        <div className="mt-2 flex items-center justify-between border-b border-brand-grey/15 pb-4">
          <div><h1 className="text-2xl font-black italic uppercase tracking-tight text-white">Catálogo de produtos</h1><p className="mt-1 text-xs font-mono uppercase tracking-widest text-brand-grey">Cadastro comercial separado da resolução fiscal</p></div>
          <Badge variant="neutral">Produtos</Badge>
        </div>
      </div>
      <Card className="space-y-6">
        <div className="flex flex-col justify-between gap-4 border-b border-brand-grey/15 pb-4 sm:flex-row sm:items-center">
          <div><h2 className="text-xs font-bold uppercase tracking-wider text-white">Itens cadastrados</h2><p className="mt-1 text-[11px] text-brand-grey">Produtos incompletos podem ser salvos e entram na fila fiscal.</p></div>
          {canEdit ? <Button size="sm" onClick={openCreate}>Novo produto</Button> : <div className="flex items-center gap-2 border border-brand-grey/10 bg-brand-darkgrey p-2 text-xs text-brand-grey"><ShieldAlert className="h-4 w-4 text-brand-red" /> Somente leitura</div>}
        </div>
        <div className="relative max-w-sm"><Input aria-label="Pesquisar produtos" placeholder="Pesquisar por SKU, nome, marca ou localização" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} className="pl-9 text-xs" /><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-grey" /></div>
        {isLoading ? <div className="space-y-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div> : (
          <Table>
            <TableHeader><TableRow><TableHead>SKU</TableHead><TableHead>Produto</TableHead><TableHead>Preço de venda</TableHead><TableHead>Dados da compra</TableHead><TableHead>Estoque</TableHead><TableHead>Fiscal</TableHead><TableHead className="text-right">Ações</TableHead></TableRow></TableHeader>
            <TableBody>{filteredProducts.map((product) => (
              <TableRow key={product.id}>
                <TableCell className="font-mono text-brand-red"><span className="flex items-center gap-2">{product.image_url && <ImageIcon className="h-3.5 w-3.5 text-emerald-500" />}{product.sku}</span></TableCell>
                <TableCell><p className="font-bold text-white">{product.name}</p><p className="text-[10px] text-brand-grey">{product.brand || 'Sem marca'} · {product.category || 'Sem categoria'}</p></TableCell>
                <TableCell className="font-mono">R$ {Number(product.price).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</TableCell>
                <TableCell><p className="font-mono text-white">{product.last_purchase_cost == null ? 'Sem compra vinculada' : `Último: ${Number(product.last_purchase_cost).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`}</p><p className="text-[10px] text-brand-grey">{product.average_purchase_cost == null ? 'Custo médio indisponível' : `Médio: ${Number(product.average_purchase_cost).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`}{product.last_purchase_at ? ` · ${new Date(product.last_purchase_at).toLocaleDateString('pt-BR')}` : ''}</p></TableCell>
                <TableCell className="font-mono">{Number(product.stock_quantity).toLocaleString('pt-BR')}</TableCell>
                <TableCell>{product.fiscal_status === 'pending' ? (
                  <button type="button" disabled={!canEdit} onClick={() => openQuickClassification(product)} className="inline-flex items-center gap-1.5 border border-brand-red/45 px-3 py-1 font-mono text-[10px] font-bold uppercase text-brand-red transition-colors hover:bg-brand-red hover:text-white disabled:cursor-default disabled:opacity-60">
                    <Pencil className="h-3 w-3" />Pendente
                  </button>
                ) : <Badge variant={product.fiscal_status === 'complete' ? 'success' : 'warning'}>{product.fiscal_status === 'complete' ? 'Completo' : 'Revisar'}</Badge>}</TableCell>
                <TableCell className="text-right"><div className="flex justify-end gap-2"><Button href={`/admin/compras?produto=${product.id}`} variant="ghost" size="sm">Compras</Button>{canEdit ? <Button variant="secondary" size="sm" onClick={() => openEdit(product)}>Editar</Button> : <span className="text-[10px] uppercase text-brand-grey">Somente leitura</span>}</div></TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        )}
      </Card>
      <ProductFormModal isOpen={modalMode !== null} mode={modalMode || 'create'} value={form}
        currentBalance={selectedProduct?.stock_quantity} fiscalStatus={selectedProduct?.fiscal_status}
        purchaseInfo={selectedProduct ? { lastCost: selectedProduct.last_purchase_cost, averageCost: selectedProduct.average_purchase_cost, lastPurchaseAt: selectedProduct.last_purchase_at } : undefined}
        categories={categories} errors={fieldErrors} isSaving={isSaving} imageFile={imageFile}
        onChange={changeField} onImageChange={setImageFile} onClose={(force) => closeModal(force)}
        onSubmit={submitProduct} onAdjustStock={modalMode === 'edit' ? adjustStock : undefined} />
      <Modal isOpen={quickClassifyProduct !== null} onClose={() => !isClassifying && setQuickClassifyProduct(null)} title="Classificar produto" size="sm">
        <Select
          label="Perfil fiscal aprovado"
          value=""
          disabled={isClassifying}
          options={[
            { value: '', label: isClassifying ? 'Aplicando perfil...' : 'Selecione o tratamento fiscal' },
            ...approvedProfiles.map((profile) => ({ value: profile.id, label: `${profile.name} · v${profile.version}` }))
          ]}
          onChange={(event) => void classifyWithProfile(event.target.value)}
        />
      </Modal>
    </div>
  );
}
