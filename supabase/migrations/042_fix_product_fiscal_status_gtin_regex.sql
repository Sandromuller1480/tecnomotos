-- Corrige a validação de GTIN executada ao cadastrar ou atualizar produtos.
-- A expressão anterior possuía um parêntese excedente e interrompia a
-- importação de compras por XML com o SQLSTATE 2201B.

CREATE OR REPLACE FUNCTION public.set_product_fiscal_status()
RETURNS TRIGGER AS $$
DECLARE
    profile_status TEXT;
BEGIN
    IF NEW.fiscal_tax_profile_id IS NOT NULL THEN
        SELECT status
        INTO profile_status
        FROM public.fiscal_tax_profiles
        WHERE id = NEW.fiscal_tax_profile_id;
    END IF;

    IF NEW.ncm ~ '^[0-9]{8}$'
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
