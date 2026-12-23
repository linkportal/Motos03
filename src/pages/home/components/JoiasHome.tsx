import { useMemo } from 'react';
import { formatPrice, hasDiscount, discountPercent as discountPercentOf } from '@/utils/price';
import { Link, useNavigate } from 'react-router-dom';
import { useProducts, useCategories } from '@/hooks/useProducts';
import { useBrand } from '@/hooks/useBrand';
import StoreHeroMedia from '@/components/feature/StoreHeroMedia';
import type { MotorcycleProduct } from '@/types/product';

function JewelCard({ jewel }: { jewel: MotorcycleProduct }) {
  const discountPercent = discountPercentOf(jewel.price, jewel.originalPrice);

  return (
    <Link
      to={`/produto/${jewel.id}`}
      className="group bg-background-50 border border-background-200/70 rounded-xl overflow-hidden hover:border-accent-300/60 transition-all duration-300 block cursor-pointer"
      data-product-shop
    >
      <div className="relative aspect-square overflow-hidden bg-background-100">
        <img
          src={jewel.image}
          alt={jewel.name}
          className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-500"
        />
        {jewel.badge && (
          <span className="absolute top-3 left-3 px-2.5 py-1 bg-accent-500 text-background-50 text-[11px] font-semibold rounded-full whitespace-nowrap">
            {jewel.badge}
          </span>
        )}
        {discountPercent > 0 && (
          <span className="absolute top-3 right-3 px-2 py-0.5 bg-primary-500 text-background-50 text-[11px] font-bold rounded-full whitespace-nowrap">
            -{discountPercent}%
          </span>
        )}
      </div>
      <div className="p-4 md:p-5">
        <span className="text-xs text-accent-500 font-semibold uppercase tracking-wide">{jewel.category}</span>
        <h3 className="font-heading font-semibold text-foreground-900 text-base mb-2">{jewel.name}</h3>
        <div className="flex items-center gap-2 mb-3">
          {hasDiscount(jewel.price, jewel.originalPrice) && (
            <span className="text-xs text-foreground-400 line-through">
              R$ {formatPrice(jewel.originalPrice)}
            </span>
          )}
          <span className="text-lg font-heading font-bold text-primary-600">
            R$ {formatPrice(jewel.price)}
          </span>
        </div>
        <div className="flex items-center gap-1.5 mb-3">
          <span className="w-3.5 h-3.5 flex items-center justify-center">
            <i className="ri-star-fill text-[10px] text-accent-500"></i>
          </span>
          <span className="text-xs font-semibold text-foreground-700">{jewel.rating}</span>
          <span className="text-[11px] text-foreground-400">({jewel.reviews} avaliações)</span>
        </div>
        <div className="flex items-center gap-2">
          {jewel.inStock ? (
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

export default function JoiasHome() {
  const { products, loading } = useProducts();
  const { categories } = useCategories();
  const { config } = useBrand();
  const navigate = useNavigate();

  const featured = useMemo(() => products.slice(0, 6), [products]);

  const offerCategories = [
    {
      title: 'Coleção Anéis',
      subtitle: 'Anéis delicados e cheios de estilo para o dia a dia e ocasiões especiais.',
      category: 'Anéis',
      image:
        'https://readdy.ai/api/search-image?query=Elegant%20gold%20ring%20displayed%20on%20a%20soft%20rose%20pink%20silk%20fabric%2C%20luxury%20jewelry%20photography%2C%20sparkling%20gemstone%2C%20soft%20glamorous%20lighting%2C%20minimal%20clean%20background%2C%20high%20detail%2C%20feminine%20and%20refined%20aesthetic&width=1200&height=600&seq=joia-offer-1&orientation=landscape',
    },
    {
      title: 'Conjuntos Presente',
      subtitle: 'Colar + brincos combinando, perfeitos para presentear quem você ama.',
      category: 'Conjuntos',
      image:
        'https://readdy.ai/api/search-image?query=Luxury%20jewelry%20set%20of%20necklace%20and%20earrings%20on%20a%20white%20marble%20pedestal%20with%20soft%20pink%20flowers%2C%20elegant%20feminine%20product%20photography%2C%20warm%20golden%20lighting%2C%20clean%20minimal%20background%2C%20high%20detail%2C%20glamorous&width=1200&height=600&seq=joia-offer-2&orientation=landscape',
    },
  ];

  return (
    <>
      {/* Hero */}
      <section className="relative h-[420px] md:h-[600px] w-full overflow-hidden">
        <StoreHeroMedia
          fallbackSrc="https://readdy.ai/api/search-image?query=Exquisite%20gold%20jewelry%20necklace%20with%20sparkling%20crystals%20floating%20over%20soft%20rose%20and%20champagne%20silk%20waves%2C%20luxury%20feminine%20aesthetic%2C%20dreamy%20soft%20lighting%2C%20elegant%20glamorous%20product%20photography%2C%20clean%20high-fashion%20composition%2C%20warm%20golden%20glow%2C%20high%20detail&width=1600&height=900&seq=joia-hero-2026&orientation=landscape"
          alt="Joias finas em destaque"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/15 to-black/40" />
        <div className="absolute inset-0 flex items-center">
          <div className="w-full px-4 md:px-6">
            <div className="max-w-2xl">
              <span className="inline-block px-3 py-1 bg-accent-500/90 text-background-50 text-xs font-semibold rounded-full mb-4 whitespace-nowrap">
                Nova Coleção Feminina
              </span>
              <h1 className="text-2xl md:text-5xl font-heading font-bold text-background-50 mb-3 leading-tight">
                Brilhe em Cada Momento
              </h1>
              <p className="text-sm md:text-base text-background-200 mb-6 max-w-lg leading-relaxed">
                Anéis, colares, brincos e conjuntos delicados. Elegância e brilho para realçar o seu estilo.
              </p>
              <button
                onClick={() => navigate('/produtos')}
                className="px-6 py-3 bg-accent-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-accent-600 transition-colors whitespace-nowrap cursor-pointer"
              >
                Explorar Joias
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Categorias */}
      <section className="py-12 md:py-16 px-4 md:px-6 bg-background-100">
        <div className="mb-8 text-center">
          <span className="inline-block px-3 py-1 bg-secondary-100 text-secondary-700 text-xs font-semibold rounded-full mb-3 whitespace-nowrap">
            Explore por Categoria
          </span>
          <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-2">
            Encontre sua Peça Perfeita
          </h2>
          <p className="text-sm text-foreground-500 max-w-lg mx-auto">
            Do clássico ao moderno, temos a joia ideal para cada look e momento.
          </p>
        </div>
        <div className="max-w-5xl mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => navigate(`/produtos?category=${encodeURIComponent(cat.name)}`)}
              className="group bg-background-50 border border-background-200/70 rounded-xl p-5 text-center hover:border-accent-300/60 transition-all cursor-pointer"
            >
              <span className="w-12 h-12 md:w-14 md:h-14 mx-auto flex items-center justify-center rounded-full bg-accent-100 text-accent-600 group-hover:bg-accent-500 group-hover:text-background-50 transition-colors mb-3">
                <i className={`${config.categoryIcons[cat.name] || config.defaultCategoryIcon} text-xl`}></i>
              </span>
              <p className="text-sm font-semibold text-foreground-800 whitespace-nowrap">{cat.name}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Destaques */}
      <section className="py-12 md:py-16 px-4 md:px-6">
        <div className="mb-8 md:mb-10 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <span className="text-xs font-semibold text-accent-600 uppercase tracking-wider">Em Destaque</span>
            <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mt-1">
              Os Mais Amados
            </h2>
          </div>
          <Link to="/produtos" className="text-sm font-medium text-accent-600 hover:text-accent-700 flex items-center gap-1 whitespace-nowrap transition-colors">
            Ver todas as joias
            <i className="ri-arrow-right-line"></i>
          </Link>
        </div>

        {loading ? (
          <div className="text-center py-12">
            <span className="w-8 h-8 flex items-center justify-center mx-auto animate-spin">
              <i className="ri-loader-4-line text-2xl text-foreground-300"></i>
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-5">
            {featured.map((jewel) => (
              <JewelCard key={jewel.id} jewel={jewel} />
            ))}
          </div>
        )}
      </section>

      {/* Ofertas */}
      <section id="ofertas" className="py-12 md:py-16 px-4 md:px-6 bg-background-100">
        <div className="mb-8 md:mb-10">
          <span className="text-xs font-semibold text-accent-600 uppercase tracking-wider">Ofertas Especiais</span>
          <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mt-1">
            Promoções Imperdíveis
          </h2>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {offerCategories.map((offer) => (
            <Link
              key={offer.title}
              to={`/produtos?category=${encodeURIComponent(offer.category)}`}
              className="relative rounded-2xl overflow-hidden group cursor-pointer block"
            >
              <img
                src={offer.image}
                alt={offer.title}
                className="w-full h-64 md:h-72 object-cover object-center group-hover:scale-105 transition-transform duration-500"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-accent-600 to-accent-800 opacity-90" />
              <div className="absolute inset-0 p-6 md:p-8 flex flex-col justify-end">
                <h3 className="font-heading font-bold text-xl md:text-2xl text-background-50 mb-2">{offer.title}</h3>
                <p className="text-sm text-background-200 mb-4 max-w-md leading-relaxed">{offer.subtitle}</p>
                <span className="px-5 py-2.5 bg-background-50 text-foreground-900 text-sm font-semibold rounded-lg hover:bg-background-100 transition-colors whitespace-nowrap w-fit inline-flex items-center gap-1.5">
                  Aproveitar
                  <span className="w-4 h-4 flex items-center justify-center">
                    <i className="ri-arrow-right-line text-sm"></i>
                  </span>
                </span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="py-12 md:py-16 px-4 md:px-6 text-center">
        <div className="max-w-2xl mx-auto">
          <span className="inline-block px-3 py-1 bg-accent-100 text-accent-700 text-xs font-semibold rounded-full mb-3 whitespace-nowrap">
            O Brilho é Seu
          </span>
          <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-3">
            Um Presente para Você
          </h2>
          <p className="text-sm text-foreground-500 mb-6 leading-relaxed">
            Mime-se com peças que realçam sua beleza única. Embalagem especial e entrega para todo o Brasil.
          </p>
          <button
            onClick={() => navigate('/produtos')}
            className="px-6 py-3 bg-accent-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-accent-600 transition-colors whitespace-nowrap cursor-pointer"
          >
            Comece Agora
          </button>
        </div>
      </section>
    </>
  );
}