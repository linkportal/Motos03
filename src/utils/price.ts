/** Preço em reais sempre com 2 casas: 259.9 -> "259,90". */
export function formatPrice(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  return (Number.isFinite(n) ? n : 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Só há desconto quando o preço original é maior que o preço de venda. */
export function hasDiscount(price: number, originalPrice?: number | null): boolean {
  return originalPrice != null && originalPrice > price;
}

/** Percentual de desconto (0 quando não há desconto válido). */
export function discountPercent(price: number, originalPrice?: number | null): number {
  if (!hasDiscount(price, originalPrice)) return 0;
  return Math.round((1 - price / (originalPrice as number)) * 100);
}
