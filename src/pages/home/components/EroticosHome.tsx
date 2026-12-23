import { useMemo } from 'react';
import { formatPrice, hasDiscount, discountPercent as discountPercentOf } from '@/utils/price';
import { Link, useNavigate } from 'react-router-dom';
import { useProducts, useCategories } from '@/hooks/useProducts';
import { useBrand } from '@/hooks/useBrand';
import StoreHeroMedia from '@/components/feature/StoreHeroMedia';
import type { MotorcycleProduct } from '@/types/product';

function IntimoCard({ item }: { item: MotorcycleProduct }) {
  const discountPercent = discountPercentOf(item.price, item.originalPrice);

  return (
    <Link
      to={`/produto/${item.id}`}
      className="group bg-background-50 border border-background-200/70 rounded-xl overflow-hidden hover:border-primary-300/60 transition-all duration-300 block cursor-pointer"
      data-product-shop
    >
      <div className="relative aspect-square overflow-hidden bg-background-100">
        <img
          src={item.image}
          alt={item.name}
          className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-500"
        />
        {item.badge && (
          <span className="absolute top-3 left-3 px-2.5 py-1 bg-accent-500 text-background-50 text-[11px] font-semibold rounded-full whitespace-nowrap">
            {item.badge}
          </span>
        )}
        {discountPercent > 0 && (
          <span className="absolute top-3 right-3 px-2 py-0.5 bg-primary-500 text-background-50 text-[11px] font-bold rounded-full whitespace-nowrap">
            -{discountPercent}%
          </span>
        )}
      </div>
      <div className="p-4 md:p-5">
        <span className="text-xs text-foreground-500 font-medium">{item.category}</span>
        <h3 className="font-heading font-semibold text-foreground-900 text-base mb-2">{item.name}</h3>
        <div className="flex items-center gap-2 mb-3">
          {hasDiscount(item.price, item.originalPrice) && (
            <span className="text-xs text-foreground-400 line-through">
              R$ {formatPrice(item.originalPrice)}
            </span>
          )}
          <span className="text-lg font-heading font-bold text-primary-600">
            R$ {formatPrice(item.price)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {item.inStock ? (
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

export default function EroticosHome() {
  const { products, loading } = useProducts();
  const { categories } = useCategories();
  const { config } = useBrand();
  const navigate = useNavigate();

  const featured = useMemo(() => products.slice(0, 6), [products]);

  const offerCategories = [
    {
      title: 'Kit Presente Íntimo',
      subtitle: 'Combinações selecionadas para celebrar momentos a dois com discrição.',
      category: 'Kits',
      image:
        'https://readdy.ai/api/search-image?query=Elegant%20discreet%20gift%20box%20with%20silk%20ribbons%20on%20a%20soft%20dark%20rose%20velvet%20background%2C%20luxurious%20romantic%20atmosphere%2C%20warm%20candlelight%20tones%2C%20tasteful%20minimal%20product%20photography%2C%20clean%20composition%2C%20premium%20intimate%20wellness%20aesthetic%2C%20high%20detail&width=1200&height=600&seq=intimo-offer-1&orientation=landscape',
    },
    {
      title: 'Roupas Íntimas',
      subtitle: 'Peças delicadas e confortáveis para você se sentir incrível.',
      category: 'Roupas Íntimas',
      image:
        'https://readdy.ai/api/search-image?query=Delicate%20lingerie%20set%20elegantly%20displayed%20on%20a%20soft%20cream%20silk%20fabric%20with%20a%20rose%20accent%2C%20tasteful%20romantic%20minimal%20product%20photography%2C%20warm%20soft%20lighting%2C%20refined%20and%20elegant%2C%20clean%20background%2C%20high%20detail&width=1200&height=600&seq=intimo-offer-2&orientation=landscape',
    },
  ];

  return (
    <>
      {/* Hero */}
      <section className="relative h-[420px] md:h-[600px] w-full overflow-hidden">
        <StoreHeroMedia
          fallbackSrc="https://readdy.ai/api/search-image?query=Romantic%20elegant%20scene%20with%20soft%20burgundy%20silk%20and%20rose%20petals%2C%20warm%20candlelight%20glow%2C%20luxurious%20intimate%20wellness%20atmosphere%2C%20tasteful%20abstract%20composition%2C%20dreamy%20bokeh%2C%20deep%20rose%20and%20champagne%20tones%2C%20refined%20minimal%20aesthetic%2C%20high%20detail&width=1600&height=900&seq=intimo-hero-2026&orientation=landscape"
          alt="Bem-estar e intimidade"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-black/20 to-black/45" />
        <div className="absolute inset-0 flex items-center">
          <div className="w-full px-4 md:px-6">
            <div className="max-w-2xl">
              <span className="inline-block px-3 py-1 bg-accent-500/90 text-background-50 text-xs font-semibold rounded-full mb-4 whitespace-nowrap">
                Bem-estar &amp; Autoconhecimento
              </span>
              <h1 className="text-2xl md:text-5xl font-heading font-bold text-background-50 mb-3 leading-tight">
                Cuide de Você, Sem Tabu
              </h1>
              <p className="text-sm md:text-base text-background-200 mb-6 max-w-lg leading-relaxed">
                Produtos selecionados com qualidade e discrição. Seu pedido chega em embalagem confidencial.
              </p>
              <button
                onClick={() => navigate('/produtos')}
                className="px-6 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer"
              >
                Ver Produtos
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
            Encontre o que Combina com Você
          </h2>
          <p className="text-sm text-foreground-500 max-w-lg mx-auto">
            Qualidade, conforto e discrição em cada seleção feita com carinho.
          </p>
        </div>
        <div className="max-w-5xl mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-4">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => navigate(`/produtos?category=${encodeURIComponent(cat.name)}`)}
              className="group bg-background-50 border border-background-200/70 rounded-xl p-5 text-center hover:border-primary-300/60 transition-all cursor-pointer"
            >
              <span className="w-12 h-12 md:w-14 md:h-14 mx-auto flex items-center justify-center rounded-full bg-secondary-100 text-secondary-700 group-hover:bg-primary-500 group-hover:text-background-50 transition-colors mb-3">
                <i className={`${config.categoryIcons[cat.name] || config.defaultCategoryIcon} text-xl`}></i>
              </span>
              <p className="text-xs md:text-sm font-semibold text-foreground-800 whitespace-nowrap">{cat.name}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Destaques */}
      <section className="py-12 md:py-16 px-4 md:px-6">
        <div className="mb-8 md:mb-10 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <span className="text-xs font-semibold text-primary-600 uppercase tracking-wider">Em Destaque</span>
            <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mt-1">
              Os Mais Procurados
            </h2>
          </div>
          <Link to="/produtos" className="text-sm font-medium text-primary-600 hover:text-primary-700 flex items-center gap-1 whitespace-nowrap transition-colors">
            Ver todos os produtos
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
            {featured.map((item) => (
              <IntimoCard key={item.id} item={item} />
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
              <div className="absolute inset-0 bg-gradient-to-r from-primary-700 to-primary-900 opacity-90" />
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
          <span className="inline-block px-3 py-1 bg-primary-100 text-primary-700 text-xs font-semibold rounded-full mb-3 whitespace-nowrap">
            Discrição Garantida
          </span>
          <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-3">
            Seu Bem-Estar Merece
          </h2>
          <p className="text-sm text-foreground-500 mb-6 leading-relaxed">
            Compra segura, embalagem confidencial e entrega em todo o Brasil. Sinta-se livre para cuidar de você.
          </p>
          <button
            onClick={() => navigate('/produtos')}
            className="px-6 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer"
          >
            Comece Agora
          </button>
        </div>
      </section>
    </>
  );
}