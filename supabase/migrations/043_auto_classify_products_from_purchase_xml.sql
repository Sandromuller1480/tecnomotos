-- Classifica produtos automaticamente a partir das evidencias tributarias da NF-e de compra.
-- A automacao e conservadora: conflitos nunca substituem silenciosamente o perfil atual.

ALTER TABLE public.purchase_order_items
    ADD COLUMN IF NOT EXISTS fiscal_evidence JSONB NOT NULL DEFAULT '{}'::JSONB;

ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS fiscal_profile_conflict BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.set_product_fiscal_status()
RETURNS TRIGGER AS $$
DECLARE
    profile_status TEXT;
BEGIN
    IF NEW.fiscal_tax_profile_id IS NOT NULL THEN
        SELECT status INTO profile_status
        FROM public.fiscal_tax_profiles
        WHERE id = NEW.fiscal_tax_profile_id;
    END IF;

    IF NEW.fiscal_profile_conflict THEN
        NEW.fiscal_status := 'review_required';
    ELSIF NEW.ncm ~ '^[0-9]{8}$'
       AND NEW.fiscal_origin BETWEEN 0 AND 8
       AND NULLIF(BTRIM(NEW.unit), '') IS NOT NULL
       AND (
           NEW.without_gtin
           OR NEW.gtin ~ '^([0-9]{8}|[0-9]{12}|[0-9]{13}|[0-9]{14})$'
       )
       AND profile_status = 'approved' THEN
        NEW.fiscal_status := 'complete';
    ELSIF NEW.fiscal_tax_profile_id IS NOT NULL THEN
        NEW.fiscal_status := 'review_required';
    ELSE
        NEW.fiscal_status := 'pending';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_product_fiscal_status_trigger ON public.products;
CREATE TRIGGER set_product_fiscal_status_trigger
BEFORE INSERT OR UPDATE OF ncm, cest, fiscal_origin, unit, gtin, without_gtin, fiscal_tax_profile_id, fiscal_profile_conflict
ON public.products FOR EACH ROW EXECUTE PROCEDURE public.set_product_fiscal_status();

CREATE OR REPLACE FUNCTION public.infer_purchase_xml_fiscal_profile(p_xml_product JSONB)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
    v_cst TEXT := LPAD(regexp_replace(COALESCE(p_xml_product->>'icms_cst', ''), '[^0-9]', '', 'g'), 2, '0');
    v_csosn TEXT := regexp_replace(COALESCE(p_xml_product->>'icms_csosn', ''), '[^0-9]', '', 'g');
    v_cfop TEXT := regexp_replace(COALESCE(p_xml_product->>'cfop', ''), '[^0-9]', '', 'g');
    v_st_signals TEXT[] := ARRAY[]::TEXT[];
    v_without_st_signals TEXT[] := ARRAY[]::TEXT[];
    v_suggestion TEXT;
BEGIN
    IF v_cst = '60' THEN v_st_signals := array_append(v_st_signals, 'CST 60'); END IF;
    IF v_csosn = '500' THEN v_st_signals := array_append(v_st_signals, 'CSOSN 500'); END IF;
    IF v_cfop = ANY(ARRAY['1403', '2403', '5405', '6403']) THEN
        v_st_signals := array_append(v_st_signals, 'CFOP ' || v_cfop);
    END IF;
    IF COALESCE((p_xml_product->>'icms_base_st')::NUMERIC, 0) > 0
       OR COALESCE((p_xml_product->>'icms_value_st')::NUMERIC, 0) > 0
       OR COALESCE((p_xml_product->>'icms_base_st_retained')::NUMERIC, 0) > 0
       OR COALESCE((p_xml_product->>'icms_value_st_retained')::NUMERIC, 0) > 0 THEN
        v_st_signals := array_append(v_st_signals, 'valores de ICMS-ST informados');
    END IF;

    IF v_cst = '90' THEN v_without_st_signals := array_append(v_without_st_signals, 'CST 90'); END IF;
    IF v_csosn = '102' THEN v_without_st_signals := array_append(v_without_st_signals, 'CSOSN 102'); END IF;
    IF v_cfop = ANY(ARRAY['1102', '2102', '5102', '6102']) THEN
        v_without_st_signals := array_append(v_without_st_signals, 'CFOP ' || v_cfop);
    END IF;

    v_suggestion := CASE
        WHEN cardinality(v_st_signals) > 0 AND cardinality(v_without_st_signals) > 0 THEN 'conflict'
        WHEN cardinality(v_st_signals) > 0 THEN 'with_st'
        WHEN cardinality(v_without_st_signals) > 0 THEN 'without_st'
        ELSE 'unknown'
    END;

    RETURN jsonb_build_object(
        'suggestion', v_suggestion,
        'st_signals', to_jsonb(v_st_signals),
        'without_st_signals', to_jsonb(v_without_st_signals),
        'xml', jsonb_build_object(
            'line_number', p_xml_product->>'line_number',
            'cfop', NULLIF(v_cfop, ''),
            'icms_cst', NULLIF(v_cst, '00'),
            'icms_csosn', NULLIF(v_csosn, ''),
            'fiscal_origin', p_xml_product->>'fiscal_origin',
            'ncm', p_xml_product->>'ncm',
            'cest', p_xml_product->>'cest'
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_purchase_xml_fiscal_classification(
    p_product_id UUID,
    p_xml_product JSONB,
    p_invoice_access_key TEXT,
    p_invoice_number TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_evidence JSONB := public.infer_purchase_xml_fiscal_profile(p_xml_product);
    v_suggestion TEXT;
    v_profile_code TEXT;
    v_profile_id UUID;
    v_current_profile_id UUID;
    v_ncm TEXT;
    v_cest TEXT;
    v_origin INTEGER;
    v_unit TEXT;
    v_taxable_unit TEXT;
    v_gtin TEXT;
    v_note TEXT;
BEGIN
    v_suggestion := v_evidence->>'suggestion';
    v_evidence := v_evidence || jsonb_build_object(
        'source', 'NF-e de compra',
        'invoice_access_key', p_invoice_access_key,
        'invoice_number', p_invoice_number,
        'classified_at', now()
    );

    v_ncm := NULLIF(regexp_replace(COALESCE(p_xml_product->>'ncm', ''), '[^0-9]', '', 'g'), '');
    IF v_ncm IS NOT NULL AND v_ncm !~ '^[0-9]{8}$' THEN v_ncm := NULL; END IF;
    v_cest := NULLIF(regexp_replace(COALESCE(p_xml_product->>'cest', ''), '[^0-9]', '', 'g'), '');
    IF v_cest IS NOT NULL AND v_cest !~ '^[0-9]{7}$' THEN v_cest := NULL; END IF;
    v_origin := CASE
        WHEN COALESCE(p_xml_product->>'fiscal_origin', '') ~ '^[0-8]$'
            THEN (p_xml_product->>'fiscal_origin')::INTEGER
        ELSE NULL
    END;
    v_unit := NULLIF(UPPER(BTRIM(COALESCE(p_xml_product->>'commercial_unit', ''))), '');
    v_taxable_unit := COALESCE(
        NULLIF(UPPER(BTRIM(COALESCE(p_xml_product->>'taxable_unit', ''))), ''),
        v_unit
    );
    v_gtin := NULLIF(regexp_replace(COALESCE(p_xml_product->>'gtin', ''), '[^0-9]', '', 'g'), '');
    IF v_gtin IS NOT NULL AND NOT public.is_valid_gtin(v_gtin) THEN v_gtin := NULL; END IF;

    UPDATE public.products
    SET ncm = COALESCE(NULLIF(BTRIM(ncm), ''), v_ncm),
        cest = COALESCE(NULLIF(BTRIM(cest), ''), v_cest),
        origin = COALESCE(origin, v_origin),
        fiscal_origin = COALESCE(fiscal_origin, v_origin),
        unit = COALESCE(NULLIF(BTRIM(unit), ''), v_unit, 'UN'),
        taxable_unit = COALESCE(NULLIF(BTRIM(taxable_unit), ''), v_taxable_unit, v_unit, 'UN'),
        gtin = COALESCE(NULLIF(BTRIM(gtin), ''), v_gtin),
        barcode = COALESCE(NULLIF(BTRIM(barcode), ''), v_gtin),
        without_gtin = COALESCE(NULLIF(BTRIM(gtin), ''), v_gtin) IS NULL
    WHERE id = p_product_id
    RETURNING fiscal_tax_profile_id INTO v_current_profile_id;

    IF NOT FOUND THEN RAISE EXCEPTION 'Produto não encontrado para classificação fiscal.'; END IF;

    IF v_suggestion IN ('with_st', 'without_st') THEN
        v_profile_code := CASE WHEN v_suggestion = 'with_st' THEN 'RESALE_ST_WITHHELD' ELSE 'RESALE_NO_ST' END;
        SELECT id INTO v_profile_id
        FROM public.fiscal_tax_profiles
        WHERE code = v_profile_code
          AND status = 'approved'
          AND is_active
          AND valid_from <= CURRENT_DATE
          AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
        ORDER BY version DESC
        LIMIT 1;

        IF v_profile_id IS NULL THEN
            v_note := 'XML indicou ' || CASE WHEN v_suggestion = 'with_st' THEN 'revenda com ST' ELSE 'revenda sem ST' END
                || ', mas o perfil aprovado e vigente ' || v_profile_code || ' não foi encontrado.';
            UPDATE public.products
            SET fiscal_review_notes = v_note
            WHERE id = p_product_id;
            RETURN v_evidence || jsonb_build_object('result', 'profile_unavailable', 'profile_code', v_profile_code);
        ELSIF v_current_profile_id IS NULL OR v_current_profile_id = v_profile_id THEN
            v_note := 'Classificação automática baseada na NF-e de compra'
                || COALESCE(' nº ' || p_invoice_number, '')
                || '. Evidências: '
                || array_to_string(ARRAY(
                    SELECT jsonb_array_elements_text(
                        CASE WHEN v_suggestion = 'with_st' THEN v_evidence->'st_signals' ELSE v_evidence->'without_st_signals' END
                    )
                ), ', ') || '.';
            UPDATE public.products
            SET fiscal_tax_profile_id = v_profile_id,
                fiscal_profile_conflict = false,
                fiscal_review_notes = v_note
            WHERE id = p_product_id;

            IF v_current_profile_id IS DISTINCT FROM v_profile_id THEN
                INSERT INTO public.product_fiscal_classifications(product_id, fiscal_profile_id, source, assigned_by)
                VALUES (
                    p_product_id,
                    v_profile_id,
                    'Classificação automática pela NF-e de compra'
                        || COALESCE(' nº ' || p_invoice_number, '')
                        || COALESCE(' (chave ' || p_invoice_access_key || ')', ''),
                    auth.uid()
                );
            END IF;
            RETURN v_evidence || jsonb_build_object('result', 'assigned', 'profile_code', v_profile_code);
        ELSE
            v_note := 'Conflito: a NF-e de compra sugere o perfil ' || v_profile_code
                || ', diferente do perfil já cadastrado. Revise antes da emissão.';
            UPDATE public.products
            SET fiscal_profile_conflict = true,
                fiscal_review_notes = v_note
            WHERE id = p_product_id;
            RETURN v_evidence || jsonb_build_object('result', 'existing_profile_conflict', 'profile_code', v_profile_code);
        END IF;
    ELSIF v_suggestion = 'conflict' THEN
        UPDATE public.products
        SET fiscal_profile_conflict = true,
            fiscal_review_notes = 'O XML da NF-e de compra contém sinais conflitantes de mercadoria com e sem ST. Revisão fiscal obrigatória.'
        WHERE id = p_product_id;
        RETURN v_evidence || jsonb_build_object('result', 'evidence_conflict');
    END IF;

    UPDATE public.products
    SET fiscal_review_notes = COALESCE(
        fiscal_review_notes,
        'O XML da NF-e de compra não contém evidência suficiente para classificar o produto automaticamente.'
    )
    WHERE id = p_product_id;
    RETURN v_evidence || jsonb_build_object('result', 'insufficient_evidence');
END;
$$;

-- Cadastra de forma atômica os produtos ainda inexistentes durante a importação
-- de uma NF-e de compra. Produtos criados pelo XML permanecem fora da loja; o
-- perfil fiscal só é atribuído quando as evidências tributárias são coerentes.

CREATE OR REPLACE FUNCTION public.save_purchase_order(
    p_id UUID,
    p_supplier_id UUID,
    p_issue_date DATE,
    p_expected_date DATE,
    p_invoice_number TEXT,
    p_invoice_series TEXT,
    p_invoice_access_key TEXT,
    p_payment_terms TEXT,
    p_payment_method TEXT,
    p_freight_amount NUMERIC,
    p_discount_amount NUMERIC,
    p_notes TEXT,
    p_items JSONB
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    purchase_id UUID;
    item JSONB;
    xml_product JSONB;
    product_record public.products%ROWTYPE;
    supplier_code TEXT;
    product_name TEXT;
    product_sku TEXT;
    product_gtin TEXT;
    product_ncm TEXT;
    product_cest TEXT;
    commercial_unit TEXT;
    taxable_unit TEXT;
    fiscal_origin INTEGER;
    item_quantity NUMERIC;
    item_unit_cost NUMERIC;
    item_sale_price NUMERIC;
    item_discount NUMERIC;
    fiscal_evidence JSONB;
BEGIN
    IF NOT (public.is_owner(auth.uid()) OR public.has_permission(auth.uid(), CASE WHEN p_id IS NULL THEN 'purchases.create' ELSE 'purchases.update' END)) THEN
        RAISE EXCEPTION 'Acesso negado para salvar compras.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = p_supplier_id AND active) THEN
        RAISE EXCEPTION 'Selecione um fornecedor ativo.';
    END IF;
    IF p_issue_date IS NULL OR (p_expected_date IS NOT NULL AND p_expected_date < p_issue_date) THEN
        RAISE EXCEPTION 'Informe datas válidas para a compra.';
    END IF;
    IF NULLIF(BTRIM(COALESCE(p_invoice_access_key, '')), '') IS NOT NULL AND BTRIM(p_invoice_access_key) !~ '^[0-9]{44}$' THEN
        RAISE EXCEPTION 'A chave da NF-e de compra deve conter 44 dígitos.';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Inclua ao menos um produto na compra.';
    END IF;

    IF p_id IS NULL THEN
        INSERT INTO public.purchase_orders (
            supplier_id, issue_date, expected_date, invoice_number, invoice_series,
            invoice_access_key, payment_terms, payment_method, freight_amount,
            discount_amount, notes, created_by, updated_by
        ) VALUES (
            p_supplier_id, p_issue_date, p_expected_date, NULLIF(BTRIM(COALESCE(p_invoice_number, '')), ''),
            NULLIF(BTRIM(COALESCE(p_invoice_series, '')), ''), NULLIF(BTRIM(COALESCE(p_invoice_access_key, '')), ''),
            NULLIF(BTRIM(COALESCE(p_payment_terms, '')), ''), NULLIF(BTRIM(COALESCE(p_payment_method, '')), ''),
            GREATEST(COALESCE(p_freight_amount, 0), 0), GREATEST(COALESCE(p_discount_amount, 0), 0),
            NULLIF(BTRIM(COALESCE(p_notes, '')), ''), auth.uid(), auth.uid()
        ) RETURNING id INTO purchase_id;
    ELSE
        UPDATE public.purchase_orders SET
            supplier_id = p_supplier_id, issue_date = p_issue_date, expected_date = p_expected_date,
            invoice_number = NULLIF(BTRIM(COALESCE(p_invoice_number, '')), ''),
            invoice_series = NULLIF(BTRIM(COALESCE(p_invoice_series, '')), ''),
            invoice_access_key = NULLIF(BTRIM(COALESCE(p_invoice_access_key, '')), ''),
            payment_terms = NULLIF(BTRIM(COALESCE(p_payment_terms, '')), ''),
            payment_method = NULLIF(BTRIM(COALESCE(p_payment_method, '')), ''),
            freight_amount = GREATEST(COALESCE(p_freight_amount, 0), 0),
            discount_amount = GREATEST(COALESCE(p_discount_amount, 0), 0),
            notes = NULLIF(BTRIM(COALESCE(p_notes, '')), ''), updated_by = auth.uid()
        WHERE id = p_id AND status = 'draft'
        RETURNING id INTO purchase_id;
        IF purchase_id IS NULL THEN RAISE EXCEPTION 'Somente compras em rascunho podem ser editadas.'; END IF;
        DELETE FROM public.purchase_order_items WHERE purchase_order_id = purchase_id;
    END IF;

    FOR item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        item_quantity := COALESCE((item->>'quantity')::NUMERIC, 0);
        item_unit_cost := COALESCE((item->>'unit_cost')::NUMERIC, -1);
        item_sale_price := COALESCE((item->>'sale_price')::NUMERIC, 0);
        item_discount := GREATEST(COALESCE((item->>'discount_amount')::NUMERIC, 0), 0);
        IF item_quantity <= 0 OR item_unit_cost < 0 OR item_sale_price <= 0 THEN
            RAISE EXCEPTION 'Quantidade, custo e preço de venda dos itens devem ser válidos.';
        END IF;

        supplier_code := NULLIF(BTRIM(COALESCE(item->>'supplier_product_code', '')), '');
        xml_product := item->'xml_product';
        product_record := NULL;

        IF NULLIF(BTRIM(COALESCE(item->>'product_id', '')), '') IS NOT NULL THEN
            BEGIN
                SELECT * INTO product_record
                FROM public.products
                WHERE id = (item->>'product_id')::UUID;
            EXCEPTION WHEN invalid_text_representation THEN
                RAISE EXCEPTION 'Um dos produtos selecionados possui identificador inválido.';
            END;
            IF product_record.id IS NULL THEN RAISE EXCEPTION 'Um dos produtos selecionados não existe.'; END IF;
        ELSE
            product_name := NULLIF(BTRIM(COALESCE(xml_product->>'name', '')), '');
            IF xml_product IS NULL OR jsonb_typeof(xml_product) <> 'object' OR product_name IS NULL THEN
                RAISE EXCEPTION 'Informe o produto ou os dados do item importado do XML.';
            END IF;

            product_gtin := NULLIF(regexp_replace(COALESCE(xml_product->>'gtin', ''), '[^0-9]', '', 'g'), '');
            IF product_gtin IS NOT NULL AND NOT public.is_valid_gtin(product_gtin) THEN product_gtin := NULL; END IF;

            IF product_gtin IS NOT NULL THEN
                SELECT * INTO product_record FROM public.products WHERE gtin = product_gtin ORDER BY created_at LIMIT 1;
            END IF;

            IF product_record.id IS NULL AND supplier_code IS NOT NULL THEN
                SELECT * INTO product_record
                FROM public.products
                WHERE LOWER(BTRIM(sku)) = LOWER(supplier_code)
                ORDER BY created_at
                LIMIT 1;
            END IF;

            IF product_record.id IS NULL AND supplier_code IS NOT NULL THEN
                SELECT product.* INTO product_record
                FROM public.purchase_order_items purchase_item
                JOIN public.purchase_orders purchase ON purchase.id = purchase_item.purchase_order_id
                JOIN public.products product ON product.id = purchase_item.product_id
                WHERE purchase.supplier_id = p_supplier_id
                  AND LOWER(BTRIM(purchase_item.supplier_product_code)) = LOWER(supplier_code)
                ORDER BY purchase_item.created_at DESC
                LIMIT 1;
            END IF;

            IF product_record.id IS NULL AND (
                SELECT COUNT(*) FROM public.products WHERE LOWER(BTRIM(name)) = LOWER(product_name)
            ) = 1 THEN
                SELECT * INTO product_record
                FROM public.products
                WHERE LOWER(BTRIM(name)) = LOWER(product_name)
                LIMIT 1;
            END IF;

            IF product_record.id IS NULL THEN
                product_ncm := NULLIF(regexp_replace(COALESCE(xml_product->>'ncm', ''), '[^0-9]', '', 'g'), '');
                IF product_ncm IS NOT NULL AND product_ncm !~ '^[0-9]{8}$' THEN product_ncm := NULL; END IF;
                product_cest := NULLIF(regexp_replace(COALESCE(xml_product->>'cest', ''), '[^0-9]', '', 'g'), '');
                IF product_cest IS NOT NULL AND product_cest !~ '^[0-9]{7}$' THEN product_cest := NULL; END IF;
                commercial_unit := COALESCE(NULLIF(UPPER(BTRIM(xml_product->>'commercial_unit')), ''), 'UN');
                taxable_unit := COALESCE(NULLIF(UPPER(BTRIM(xml_product->>'taxable_unit')), ''), commercial_unit);
                fiscal_origin := CASE
                    WHEN COALESCE(xml_product->>'fiscal_origin', '') ~ '^[0-8]$' THEN (xml_product->>'fiscal_origin')::INTEGER
                    ELSE NULL
                END;

                product_sku := NULLIF(TRIM(BOTH '-' FROM regexp_replace(UPPER(COALESCE(supplier_code, '')), '[^A-Z0-9]+', '-', 'g')), '');
                product_sku := LEFT(product_sku, 64);
                IF product_sku IS NULL OR EXISTS (SELECT 1 FROM public.products WHERE LOWER(sku) = LOWER(product_sku)) THEN
                    product_sku := 'TM-XML-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 12));
                END IF;

                INSERT INTO public.products (
                    sku, name, price, cost_price, stock_quantity, min_stock_quantity,
                    gtin, barcode, without_gtin, ncm, cest, origin, fiscal_origin,
                    unit, taxable_unit, show_in_store, preferred_supplier_id,
                    fiscal_review_notes
                ) VALUES (
                    product_sku, product_name, item_sale_price, item_unit_cost, 0, 0,
                    product_gtin, product_gtin, product_gtin IS NULL, product_ncm, product_cest,
                    fiscal_origin, fiscal_origin, commercial_unit, taxable_unit, false,
                    p_supplier_id,
                    'Produto criado automaticamente pela importação de XML da NF-e. Confira preço de venda e classificação fiscal.'
                ) RETURNING * INTO product_record;
            END IF;
        END IF;

        IF xml_product IS NOT NULL AND jsonb_typeof(xml_product) = 'object' THEN
            fiscal_evidence := public.apply_purchase_xml_fiscal_classification(
                product_record.id,
                xml_product,
                NULLIF(BTRIM(COALESCE(p_invoice_access_key, '')), ''),
                NULLIF(BTRIM(COALESCE(p_invoice_number, '')), '')
            );
            SELECT * INTO product_record FROM public.products WHERE id = product_record.id;
        ELSE
            fiscal_evidence := '{}'::JSONB;
        END IF;

        UPDATE public.products SET
            price = item_sale_price,
            stripe_sync_status = 'pending',
            stripe_sync_error = NULL
        WHERE id = product_record.id
          AND price IS DISTINCT FROM item_sale_price;

        INSERT INTO public.purchase_order_items (
            purchase_order_id, product_id, supplier_product_code, product_name, product_sku,
            quantity_ordered, unit_cost, discount_amount, notes, fiscal_evidence
        ) VALUES (
            purchase_id, product_record.id, supplier_code, product_record.name, product_record.sku,
            item_quantity, item_unit_cost, item_discount,
            NULLIF(BTRIM(COALESCE(item->>'notes', '')), ''), fiscal_evidence
        )
        ON CONFLICT (purchase_order_id, product_id) DO UPDATE SET
            quantity_ordered = purchase_order_items.quantity_ordered + EXCLUDED.quantity_ordered,
            unit_cost = ROUND((
                (purchase_order_items.quantity_ordered * purchase_order_items.unit_cost)
                + (EXCLUDED.quantity_ordered * EXCLUDED.unit_cost)
            ) / (purchase_order_items.quantity_ordered + EXCLUDED.quantity_ordered), 4),
            discount_amount = purchase_order_items.discount_amount + EXCLUDED.discount_amount,
            supplier_product_code = COALESCE(purchase_order_items.supplier_product_code, EXCLUDED.supplier_product_code),
            notes = CONCAT_WS('; ', purchase_order_items.notes, EXCLUDED.notes),
            fiscal_evidence = EXCLUDED.fiscal_evidence;
    END LOOP;

    UPDATE public.purchase_orders SET updated_at = now() WHERE id = purchase_id;
    RETURN purchase_id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_purchase_order(UUID, UUID, DATE, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_purchase_order(UUID, UUID, DATE, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, JSONB) TO authenticated;


CREATE OR REPLACE FUNCTION public.classify_product_fiscal(
    p_product_id UUID,
    p_profile_id UUID,
    p_ncm TEXT,
    p_cest TEXT,
    p_fiscal_origin INTEGER,
    p_unit TEXT,
    p_gtin TEXT,
    p_without_gtin BOOLEAN,
    p_source TEXT,
    p_review_notes TEXT
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_status TEXT;
BEGIN
    IF NOT public.is_owner(auth.uid()) THEN RAISE EXCEPTION 'Acesso negado para classificar produtos.'; END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.fiscal_tax_profiles
        WHERE id = p_profile_id AND status = 'approved'
          AND valid_from <= CURRENT_DATE AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
    ) THEN RAISE EXCEPTION 'O perfil fiscal precisa estar aprovado e vigente.'; END IF;
    IF COALESCE(p_ncm, '') !~ '^[0-9]{8}$' THEN RAISE EXCEPTION 'NCM deve conter 8 dígitos.'; END IF;
    IF NULLIF(BTRIM(COALESCE(p_cest, '')), '') IS NOT NULL AND p_cest !~ '^[0-9]{7}$' THEN RAISE EXCEPTION 'CEST deve conter 7 dígitos.'; END IF;
    IF p_fiscal_origin NOT BETWEEN 0 AND 8 THEN RAISE EXCEPTION 'Origem da mercadoria inválida.'; END IF;
    IF NULLIF(BTRIM(COALESCE(p_unit, '')), '') IS NULL THEN RAISE EXCEPTION 'Informe a unidade comercial.'; END IF;
    IF char_length(BTRIM(COALESCE(p_source, ''))) < 3 THEN RAISE EXCEPTION 'Informe a fonte da classificação.'; END IF;
    IF NOT p_without_gtin AND (
        NULLIF(BTRIM(COALESCE(p_gtin, '')), '') IS NULL
        OR NOT public.is_valid_gtin(NULLIF(BTRIM(COALESCE(p_gtin, '')), ''))
    ) THEN RAISE EXCEPTION 'Informe um GTIN válido ou marque o produto como sem GTIN.'; END IF;

    UPDATE public.products SET
        ncm = p_ncm, cest = NULLIF(BTRIM(COALESCE(p_cest, '')), ''),
        origin = p_fiscal_origin, fiscal_origin = p_fiscal_origin,
        unit = UPPER(BTRIM(p_unit)), taxable_unit = UPPER(BTRIM(p_unit)),
        gtin = CASE WHEN p_without_gtin THEN NULL ELSE BTRIM(p_gtin) END,
        without_gtin = p_without_gtin, fiscal_tax_profile_id = p_profile_id,
        fiscal_profile_conflict = false,
        fiscal_review_notes = NULLIF(BTRIM(COALESCE(p_review_notes, '')), '')
    WHERE id = p_product_id
    RETURNING fiscal_status INTO v_status;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Produto não encontrado.'; END IF;

    INSERT INTO public.product_fiscal_classifications(product_id, fiscal_profile_id, source, assigned_by)
    VALUES (p_product_id, p_profile_id, BTRIM(p_source), auth.uid());
    RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.infer_purchase_xml_fiscal_profile(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_purchase_xml_fiscal_classification(UUID, JSONB, TEXT, TEXT) FROM PUBLIC;

