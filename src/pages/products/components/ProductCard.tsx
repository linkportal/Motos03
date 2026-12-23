import { Link } from 'react-router-dom';
import { useState, type MouseEvent } from 'react';
import type { MotorcycleProduct } from '@/types/product';
import { useCart } from '@/hooks/useCart';
import { useBrand } from '@/hooks/useBrand';
import { excerpt } from '@/utils/text';
import { formatPrice, hasDiscount, discountPercent as discountPercentOf } from '@/utils/price';

interface ProductCardProps {
  motorcycle: MotorcycleProduct;
}

export default function ProductCard({ motorcycle }: ProductCardProps) {
  const { addItem } = useCart();
  const { config } = useBrand();
  const [added, setAdded] = useState(false);
  const [hoverImage, setHoverImage] = useState(0);

  // Galeria do card: todas as imagens do anúncio (a segunda aparece no hover)
  const gallery =
    motorcycle.images && motorcycle.images.length > 0
      ? motorcycle.images
      : motorcycle.image
        ? [motorcycle.image]
        : [];
  const coverImage = gallery[0] || '';
  const displayImage = gallery[hoverImage] || coverImage;
  const summary = excerpt(motorcycle.description, 110);

  const discountPercent = discountPercentOf(motorcycle.price, motorcycle.originalPrice);

  const hasMotoSpecs = motorcycle.autonomy > 0;

  const handleQuickAdd = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    addItem(motorcycle, 1);
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
  };

  return (
    <div
      className="group bg-background-50 rounded-lg border border-background-200/70 overflow-hidden hover:border-primary-300/60 hover:shadow-sm transition-all duration-300"
      data-product-shop
      onMouseEnter={() => setHoverImage(gallery.length > 1 ? 1 : 0)}
      onMouseLeave={() => setHoverImage(0)}
    >
      <Link to={`/produto/${motorcycle.id}`} className="block cursor-pointer">
        <div className="relative w-full h-48 overflow-hidden bg-background-100">
          {displayImage ? (
            <img
              src={displayImage}
              alt={`${motorcycle.brand} ${motorcycle.name}`.trim()}
              title={`${motorcycle.name} - ${config.name}`}
              className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-500"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <span className="w-10 h-10 flex items-center justify-center text-foreground-300">
                <i className="ri-image-line text-2xl"></i>
              </span>
            </div>
          )}
          {gallery.length > 1 && (
            <span className="absolute bottom-3 right-3 px-2 py-1 rounded-md bg-foreground-950/70 text-background-50 text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap">
              <span className="w-3 h-3 flex items-center justify-center">
                <i className="ri-image-2-line text-[10px]"></i>
              </span>
              {gallery.length} fotos
            </span>
          )}
          {motorcycle.badge && (
            <span className="absolute top-3 left-3 px-2.5 py-1 bg-accent-500 text-background-50 text-[11px] font-semibold rounded-full whitespace-nowrap">
              {motorcycle.badge}
            </span>
          )}
          {discountPercent > 0 && (
            <span className="absolute top-3 right-3 px-2.5 py-1 bg-primary-500 text-background-50 text-[11px] font-semibold rounded-full whitespace-nowrap">
              -{discountPercent}%
            </span>
          )}
          {!motorcycle.inStock && (
            <div className="absolute inset-0 bg-foreground-950/40 flex items-center justify-center">
              <span className="px-4 py-1.5 bg-foreground-800/80 text-background-50 text-xs font-semibold rounded-full whitespace-nowrap">
                Indisponível
              </span>
            </div>
          )}
        </div>

        <div className="p-4">
          <p className="text-[11px] font-medium text-foreground-400 uppercase tracking-wide mb-1">
            {motorcycle.category || motorcycle.brand}
          </p>
          <h3 className="font-heading font-semibold text-foreground-900 text-sm mb-2 group-hover:text-primary-600 transition-colors line-clamp-1">
            {motorcycle.name}
          </h3>

          {summary && (
            <p className="text-[11px] text-foreground-500 leading-relaxed mb-2.5 line-clamp-2">
              {summary}
            </p>
          )}

          <div className="flex items-center gap-1.5 mb-3">
            <span className="w-3.5 h-3.5 flex items-center justify-center">
              <i className="ri-star-fill text-[10px] text-accent-500"></i>
            </span>
            <span className="text-xs font-semibold text-foreground-700">{motorcycle.rating}</span>
            <span className="text-[11px] text-foreground-400">({motorcycle.reviews})</span>
          </div>

          <div className="flex items-center gap-2 mb-3">
            <span className="font-heading font-bold text-lg text-foreground-900 whitespace-nowrap">
              R$ {formatPrice(motorcycle.price)}
            </span>
            {hasDiscount(motorcycle.price, motorcycle.originalPrice) && (
              <span className="text-xs text-foreground-400 line-through whitespace-nowrap">
                R$ {formatPrice(motorcycle.originalPrice)}
              </span>
            )}
          </div>

          {hasMotoSpecs ? (
            <div className="flex flex-wrap gap-1.5 text-[10px] text-foreground-500">
              <span className="flex items-center gap-1 px-2 py-0.5 bg-background-100 rounded-md whitespace-nowrap">
                <span className="w-3 h-3 flex items-center justify-center">
                  <i className="ri-battery-2-charge-line text-[10px]"></i>
                </span>
                {motorcycle.autonomy} km
              </span>
              <span className="flex items-center gap-1 px-2 py-0.5 bg-background-100 rounded-md whitespace-nowrap">
                <span className="w-3 h-3 flex items-center justify-center">
                  <i className="ri-speed-up-line text-[10px]"></i>
                </span>
                {motorcycle.topSpeed}
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5 text-[10px] text-foreground-500">
              <span className="flex items-center gap-1 px-2 py-0.5 bg-background-100 rounded-md whitespace-nowrap">
                <span className="w-3 h-3 flex items-center justify-center">
                  <i className="ri-box-3-line text-[10px]"></i>
                </span>
                {motorcycle.inStock ? 'Pronta entrega' : 'Indisponível'}
              </span>
              {motorcycle.weightKg != null && (
                <span className="flex items-center gap-1 px-2 py-0.5 bg-background-100 rounded-md whitespace-nowrap">
                  <span className="w-3 h-3 flex items-center justify-center">
                    <i className="ri-weight-line text-[10px]"></i>
                  </span>
                  {motorcycle.weightKg} g
                </span>
              )}
            </div>
          )}
        </div>
      </Link>

      <div className="px-4 pb-4">
        <button
          onClick={handleQuickAdd}
          disabled={!motorcycle.inStock}
          className={`w-full px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer flex items-center justify-center gap-1.5 ${
            added
              ? 'bg-primary-600 text-background-50'
              : 'bg-background-100 text-foreground-700 hover:bg-primary-500 hover:text-background-50'
          } disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-background-100 disabled:hover:text-foreground-700`}
        >
          <span className="w-3 h-3 flex items-center justify-center">
            <i className={`${added ? 'ri-check-line' : 'ri-shopping-cart-2-line'} text-[10px]`}></i>
          </span>
          {added ? 'Adicionado!' : motorcycle.inStock ? 'Adicionar ao Carrinho' : 'Indisponível'}
        </button>
      </div>
    </div>
  );
}