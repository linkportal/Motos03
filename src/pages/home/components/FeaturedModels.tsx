import { useProducts } from '@/hooks/useProducts';
import { formatPrice, hasDiscount, discountPercent as discountPercentOf } from '@/utils/price';
import { Link } from 'react-router-dom';
import type { MotorcycleProduct } from '@/types/product';

function MotorcycleCard({ bike }: { bike: MotorcycleProduct }) {
  const discountPercent = discountPercentOf(bike.price, bike.originalPrice);

  return (
    <Link
      to={`/produto/${bike.id}`}
      className="group bg-background-50 border border-background-200/70 rounded-xl overflow-hidden hover:border-primary-200/60 transition-all duration-300 block cursor-pointer"
      data-product-shop
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-background-100">
        <img
          src={bike.image}
          alt={bike.name}
          className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-500"
        />
        {bike.badge && (
          <span className="absolute top-3 left-3 px-2.5 py-1 bg-accent-500 text-background-50 text-[11px] font-semibold rounded-md whitespace-nowrap">
            {bike.badge}
          </span>
        )}
        {discountPercent > 0 && (
          <span className="absolute top-3 right-3 px-2 py-0.5 bg-primary-500 text-background-50 text-[11px] font-bold rounded-md whitespace-nowrap">
            -{discountPercent}%
          </span>
        )}
      </div>
      <div className="p-4 md:p-5">
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs text-foreground-500 font-medium">{bike.brand}</span>
          <div className="flex items-center gap-1">
            <span className="w-3.5 h-3.5 flex items-center justify-center">
              <i className="ri-star-fill text-accent-500 text-xs"></i>
            </span>
            <span className="text-xs text-foreground-600 font-medium">{bike.rating}</span>
          </div>
        </div>
        <h3 className="font-heading font-semibold text-foreground-900 text-base mb-2">{bike.name}</h3>
        <div className="flex items-center gap-2 mb-3">
          {hasDiscount(bike.price, bike.originalPrice) && (
            <span className="text-xs text-foreground-400 line-through">
              R$ {formatPrice(bike.originalPrice)}
            </span>
          )}
          <span className="text-lg font-heading font-bold text-primary-600">
            R$ {formatPrice(bike.price)}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-foreground-500 mb-3 flex-wrap">
          <span className="flex items-center gap-1 whitespace-nowrap">
            <i className="ri-pulse-line"></i> {bike.autonomy}km
          </span>
          <span className="flex items-center gap-1 whitespace-nowrap">
            <i className="ri-speed-up-line"></i> {bike.topSpeed}
          </span>
          <span className="flex items-center gap-1 whitespace-nowrap">
            <i className="ri-battery-charge-line"></i> {bike.chargingTime}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {bike.inStock ? (
            <span className="text-[11px] text-primary-600 font-medium flex items-center gap-1 whitespace-nowrap">
              <i className="ri-checkbox-circle-fill"></i> Em estoque
            </span>
          ) : (
            <span className="text-[11px] text-foreground-400 font-medium flex items-center gap-1 whitespace-nowrap">
              <i className="ri-close-circle-fill"></i> Indisponível
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

export default function FeaturedModels() {
  const { products, loading } = useProducts();
  const featured = products.slice(0, 6);

  return (
    <section className="py-12 md:py-16 px-4 md:px-6">
      <div className="mb-8 md:mb-10">
        <div className="flex items-center gap-2 mb-2">
          <span className="w-1 h-5 bg-primary-500 rounded-full" />
          <span className="text-xs font-semibold text-primary-600 uppercase tracking-wider">Modelos em Destaque</span>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900">
              Escolha sua Elétrica
            </h2>
            <p className="text-sm text-foreground-500 mt-1">
              Os modelos mais procurados da nossa loja
            </p>
          </div>
          <a
            href="/produtos"
            className="text-sm font-medium text-primary-600 hover:text-primary-700 flex items-center gap-1 whitespace-nowrap transition-colors"
          >
            Ver todos os modelos
            <i className="ri-arrow-right-line"></i>
          </a>
        </div>
      </div>

      {loading ? (
        <div className="text-center py-12">
          <span className="w-8 h-8 flex items-center justify-center mx-auto animate-spin">
            <i className="ri-loader-4-line text-2xl text-foreground-300"></i>
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {featured.map((bike) => (
            <MotorcycleCard key={bike.id} bike={bike} />
          ))}
        </div>
      )}
    </section>
  );
}