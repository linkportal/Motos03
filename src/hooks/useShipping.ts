import { useCallback, useState } from 'react';
import { apiNeon } from '@/lib/apiNeon';

export interface ShippingOption {
  id: number;
  name: string;
  company: string;
  price: number;
  delivery_time: number | null;
}

export interface ShippingCalculationResult {
  options: ShippingOption[];
  error: string;
  warning: string;
}

export function useShipping() {
  const [options, setOptions] = useState<ShippingOption[]>([]);
  const [selected, setSelected] = useState<ShippingOption | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');

  const calculate = useCallback(
    async (
      cep: string,
      insuranceValue: number,
      originCep?: string,
      dimensions?: { weight?: number; width?: number; height?: number; length?: number },
      flatRate?: number
    ): Promise<ShippingCalculationResult> => {
      setLoading(true);
      setError('');
      setWarning('');
      setOptions([]);
      setSelected(null);

      try {
        const { data, error: invokeError } = await apiNeon.functions.invoke('calculate-shipping', {
          body: {
            from: originCep || '',
            to: cep,
            weight: dimensions?.weight || 100,
            width: dimensions?.width || 90,
            height: dimensions?.height || 120,
            length: dimensions?.length || 200,
            insurance_value: insuranceValue,
          },
        });

        if (invokeError || data?.error) {
          const msg =
            (invokeError as { context?: { status?: number } } | null)?.context?.status
              ? `Erro no cálculo de frete (status ${(invokeError as { context?: { status?: number } } | null)?.context?.status}). Tente novamente.`
              : (invokeError as { message?: string } | null)?.message || data?.error || 'Não foi possível calcular o frete.';
          throw new Error(msg);
        }

        const opts: ShippingOption[] = data?.options || [];
        // Se retornou opção fallback (id=0) e existe frete fixo configurado, aplica o valor
        if (flatRate != null && flatRate > 0 && opts.length === 1 && opts[0]?.id === 0) {
          opts[0] = { ...opts[0], price: flatRate };
        }
        setOptions(opts);
        if (opts.length > 0) {
          setSelected(opts[0]);
        }
        return { options: opts, error: '', warning: data?.warning || '' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Não foi possível calcular o frete.';
        setError(msg);
        return { options: [], error: msg, warning: '' };
      } finally {
        setLoading(false);
      }
    },
    []);

  const clear = useCallback(() => {
    setOptions([]);
    setSelected(null);
    setError('');
    setWarning('');
    setLoading(false);
  }, []);

  return { options, selected, setSelected, loading, error, warning, calculate, clear };
}