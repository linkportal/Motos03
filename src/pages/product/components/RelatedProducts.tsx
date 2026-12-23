import { Link } from 'react-router-dom';
import { formatPrice } from '@/utils/price';
import type { MotorcycleProduct } from '@/types/product';

interface RelatedProductsProps {
  currentId: number;
  motorcycles: MotorcycleProduct[];
}

export default function RelatedProducts({ currentId, motorcycles }: RelatedProductsProps) {
  const related = motorcycles
    .filter((m) => m.id !== currentId)
    .slice(0, 4);

  if (related.length === 0) return null;

  return (
    <section className="py-10 md:py-14 px-4 md:px-6 bg-background-100">
      <div className="max-w-7xl mx-auto">
        <h2 className="font-heading font-bold text-xl md:text-2xl text-foreground-900 mb-6">
          Você Também Pode Gostar
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {related.map((moto) => (
            <Link
              key={moto.id}
              to={`/produto/${moto.id}`}
              className="group block bg-background-50 rounded-lg border border-background-200/70 overflow-hidden hover:border-primary-300/60 transition-all duration-300 cursor-pointer"
              data-product-shop
            >
              <div className="relative w-full h-40 overflow-hidden bg-background-100">
                <img
                  src={moto.image}
                  alt={`${moto.brand} ${moto.name}`}
                  title={`${moto.brand} ${moto.name} - Moto Elétrica`}
                  className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-500"
                />
                {moto.badge && (
                  <span className="absolute top-2 left-2 px-2 py-0.5 bg-accent-500 text-background-50 text-[10px] font-semibold rounded-full whitespace-nowrap">
                    {moto.badge}
                  </span>
                )}
              </div>
              <div className="p-3">
                <p className="text-[10px] text-foreground-400 uppercase mb-0.5">{moto.brand}</p>
                <h4 className="font-heading font-semibold text-foreground-900 text-xs mb-1.5 line-clamp-1">{moto.name}</h4>
                <span className="font-heading font-bold text-sm text-foreground-900 whitespace-nowrap">
                  R$ {formatPrice(moto.price)}
                </span>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}