import { useCallback, useEffect, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';
import { useBrand } from '@/hooks/useBrand';

export interface MissingSupplierProduct {
  id: number;
  name: string;
  status: string;
  operation_model: string | null;
  store_code: string | null;
}

/**
 * Lista os produtos que NÃO possuem nenhum fornecedor ATIVO vinculado.
 * Considera apenas os produtos e ligações da loja (brand) selecionada.
 */
export function useMissingSupplierProducts() {
  const { brand } = useBrand();
  const [products, setProducts] = useState<MissingSupplierProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [prodRes, linkRes, supRes] = await Promise.all([
        apiNeon
          .from('product_items')
          .select('id,name,status,operation_model,store_code')
          .eq('store_code', brand)
          .order('name'),
        apiNeon.from('product_suppliers').select('product_id,supplier_id').eq('store_code', brand),
        apiNeon.from('suppliers').select('id,active'),
      ]);
      if (prodRes.error) throw prodRes.error;
      if (linkRes.error) throw linkRes.error;
      if (supRes.error) throw supRes.error;

      const activeSupplierIds = new Set(
        (supRes.data || []).filter((s) => s.active === true).map((s) => s.id as number)
      );
      const covered = new Set(
        (linkRes.data || [])
          .filter((l) => activeSupplierIds.has(l.supplier_id as number))
          .map((l) => l.product_id as number)
      );

      const missing: MissingSupplierProduct[] = (prodRes.data || [])
        .filter((p) => !covered.has(p.id as number))
        .map((p) => ({
          id: p.id as number,
          name: String(p.name || ''),
          status: String(p.status || ''),
          operation_model: (p.operation_model as string) || null,
          store_code: (p.store_code as string) || null,
        }));

      setProducts(missing);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao verificar produtos sem fornecedor ativo');
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => {
    load();
  }, [load]);

  return { products, loading, error, reload: load };
}