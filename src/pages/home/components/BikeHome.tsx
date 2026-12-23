import { useMemo } from 'react';
import { formatPrice, hasDiscount, discountPercent as discountPercentOf } from '@/utils/price';
import { Link, useNavigate } from 'react-router-dom';
import { useProducts, useCategories } from '@/hooks/useProducts';
import { useBrand } from '@/hooks/useBrand';
import StoreHeroMedia from '@/components/feature/StoreHeroMedia';
import type { MotorcycleProduct } from '@/types/product';

function BikeCard({ bike }: { bike: MotorcycleProduct }) {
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
          className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-500"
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
        <span className="text-xs text-foreground-500 font-medium">{bike.category}</span>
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
        <div className="flex items-center gap-1.5 mb-3 flex-wrap">
          <span className="flex items-center gap-1 px-2 py-0.5 bg-background-100 rounded-md text-[11px] text-foreground-500 whitespace-nowrap">
            <i className="ri-battery-2-charge-line text-[10px]"></i> {bike.autonomy || 40} km
          </span>
          <span className="flex items-center gap-1 px-2 py-0.5 bg-background-100 rounded-md text-[11px] text-foreground-500 whitespace-nowrap">
            <i className="ri-speed-up-line text-[10px]"></i> {bike.topSpeed || '25 km/h'}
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

export default function BikeHome() {
  const { products, loading } = useProducts();
  const { categories } = useCategories();
  const { config } = useBrand();
  const navigate = useNavigate();

  const featured = useMemo(() => products.slice(0, 6), [products]);

  const offerCategories = [
    {
      title: 'Urbanas para a Cidade',
      subtitle: 'Pedale com leveza, evite o trânsito e economize no dia a dia.',
      category: 'Urbana',
      image:
        'https://readdy.ai/api/search-image?query=Stylish%20urban%20electric%20bicycle%20parked%20on%20a%20clean%20city%20street%20with%20soft%20morning%20light%2C%20minimalist%20modern%20design%2C%20subtle%20green%20and%20sage%20color%20accents%2C%20editorial%20product%20photography%2C%20clean%20composition%2C%20high%20detail&width=1200&height=600&seq=bike-offer-1&orientation=landscape',
    },
    {
      title: 'Dobráveis e Compactas',
      subtitle: 'Perfeitas para transporte público, viagens e apartamentos pequenos.',
      category: 'Dobrável',
      image:
        'https://readdy.ai/api/search-image?query=Compact%20foldable%20electric%20bike%20displayed%20on%20a%20clean%20minimal%20studio%20background%2C%20soft%20natural%20lighting%2C%20modern%20urban%20lifestyle%20product%2C%20muted%20emerald%20and%20cream%20palette%2C%20elegant%20product%20photography%2C%20high%20detail&width=1200&height=600&seq=bike-offer-2&orientation=landscape',
    },
  ];

  return (
    <>
      {/* Hero */}
      <section className="relative h-[420px] md:h-[600px] w-full overflow-hidden">
        <StoreHeroMedia
          fallbackSrc="https://readdy.ai/api/search-image?query=Modern%20electric%20bicycle%20riding%20through%20a%20bright%20green%20park%20path%20at%20sunrise%2C%20fresh%20energetic%20atmosphere%2C%20clean%20minimal%20composition%20with%20soft%20bokeh%20trees%2C%20warm%20morning%20light%2C%20lifestyle%20product%20photography%2C%20high%20detail%2C%20inspiring%20and%20clean&width=1600&height=900&seq=bike-hero-2026&orientation=landscape"
          alt="Bicicletas elétricas em destaque"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-black/10 to-black/40" />
        <div className="absolute inset-0 flex items-center">
          <div className="w-full px-4 md:px-6">
            <div className="max-w-2xl">
              <span className="inline-block px-3 py-1 bg-accent-500/90 text-background-50 text-xs font-semibold rounded-full mb-4 whitespace-nowrap">
                Nova Geração em Duas Rodas
              </span>
              <h1 className="text-2xl md:text-5xl font-heading font-bold text-background-50 mb-3 leading-tight">
                Pedale Mais, Pague Menos
              </h1>
              <p className="text-sm md:text-base text-background-200 mb-6 max-w-lg leading-relaxed">
                Bicicletas elétricas urbanas, dobráveis e mountain. Mobilidade inteligente para você chegar mais longe.
              </p>
              <button
                onClick={() => navigate('/produtos')}
                className="px-6 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer"
              >
                Ver Bikes
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Benefícios */}
      <section className="py-12 md:py-16 px-4 md:px-6 bg-background-100">
        <div className="max-w-5xl mx-auto grid grid-cols-1 sm:grid-cols-3 gap-5">
          {[
            { icon: 'ri-leaf-line', title: 'Economia Real', text: 'Deixe o combustível para trás. Economize a cada pedalada.' },
            { icon: 'ri-road-map-line', title: 'Sem Trânsito', text: 'Corte caminho e chegue mais rápido na cidade.' },
            { icon: 'ri-battery-2-charge-line', title: 'Carregamento Fácil', text: 'Bateria recarregável em qualquer tomada, em poucas horas.' },
          ].map((b) => (
            <div key={b.title} className="bg-background-50 border border-background-200/70 rounded-xl p-6 text-center">
              <span className="w-14 h-14 md:w-16 md:h-16 mx-auto flex items-center justify-center rounded-full bg-accent-100 text-accent-600 mb-4">
                <i className={`${b.icon} text-2xl`}></i>
              </span>
              <h3 className="font-heading font-semibold text-foreground-900 mb-1.5">{b.title}</h3>
              <p className="text-sm text-foreground-500 leading-relaxed">{b.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Categorias */}
      <section className="py-12 md:py-16 px-4 md:px-6">
        <div className="mb-8 text-center">
          <span className="inline-block px-3 py-1 bg-secondary-100 text-secondary-700 text-xs font-semibold rounded-full mb-3 whitespace-nowrap">
            Explore por Categoria
          </span>
          <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-2">
            Encontre sua E-Bike
          </h2>
          <p className="text-sm text-foreground-500 max-w-lg mx-auto">
            Urbana, dobrável, mountain ou cargo — escolha o modelo que combina com o seu ritmo.
          </p>
        </div>
        <div className="max-w-5xl mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => navigate(`/produtos?category=${encodeURIComponent(cat.name)}`)}
              className="group bg-background-50 border border-background-200/70 rounded-xl p-5 text-center hover:border-primary-300/60 transition-all cursor-pointer"
            >
              <span className="w-12 h-12 md:w-14 md:h-14 mx-auto flex items-center justify-center rounded-full bg-secondary-100 text-secondary-700 group-hover:bg-primary-500 group-hover:text-background-50 transition-colors mb-3">
                <i className={`${config.categoryIcons[cat.name] || config.defaultCategoryIcon} text-xl`}></i>
              </span>
              <p className="text-sm font-semibold text-foreground-800 whitespace-nowrap">{cat.name}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Destaques */}
      <section className="py-12 md:py-16 px-4 md:px-6 bg-background-100">
        <div className="mb-8 md:mb-10 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <span className="text-xs font-semibold text-primary-600 uppercase tracking-wider">Em Destaque</span>
            <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mt-1">
              As Mais Procuradas
            </h2>
          </div>
          <Link to="/produtos" className="text-sm font-medium text-primary-600 hover:text-primary-700 flex items-center gap-1 whitespace-nowrap transition-colors">
            Ver todas as bikes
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {featured.map((bike) => (
              <BikeCard key={bike.id} bike={bike} />
            ))}
          </div>
        )}
      </section>

      {/* Ofertas */}
      <section id="ofertas" className="py-12 md:py-16 px-4 md:px-6">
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
      <section className="py-12 md:py-16 px-4 md:px-6 text-center bg-background-100">
        <div className="max-w-2xl mx-auto">
          <span className="inline-block px-3 py-1 bg-primary-100 text-primary-700 text-xs font-semibold rounded-full mb-3 whitespace-nowrap">
            Pronto para Pedalar?
          </span>
          <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-3">
            Transforme seu Deslocamento
          </h2>
          <p className="text-sm text-foreground-500 mb-6 leading-relaxed">
            Escolha sua bike elétrica e comece a economizar hoje. Entrega para todo o Brasil.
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