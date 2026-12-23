import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import Navbar from '@/components/feature/Navbar';
import Footer from '@/components/feature/Footer';
import ProductGallery from './components/ProductGallery';
import RelatedProducts from './components/RelatedProducts';
import VariantPicker, { findSku } from './components/VariantPicker';
import RichDescription from '@/components/base/RichDescription';
import { useProduct, useProducts } from '@/hooks/useProducts';
import { useProductVariants } from '@/hooks/useProductVariants';
import { useCart } from '@/hooks/useCart';
import { useBrand } from '@/hooks/useBrand';
import { trackViewContent } from '@/lib/tracking';
import { formatPrice, hasDiscount, discountPercent as discountPercentOf } from '@/utils/price';

export default function ProductDetail() {
  const { id } = useParams<{ id: string }>();
  const productId = id ? Number(id) : undefined;
  const { config } = useBrand();
  const { product: motorcycle, loading, error } = useProduct(isNaN(productId as number) ? undefined : productId);
  const { products: allProducts } = useProducts();
  const [quantity, setQuantity] = useState(1);
  const { addItem } = useCart();
  const [addedFeedback, setAddedFeedback] = useState(false);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  const { variants, skus } = useProductVariants(motorcycle?.id);

  const selectedSku = findSku(variants, skus, selectedOptions);
  const effectivePrice = selectedSku?.price && selectedSku.price > 0 ? selectedSku.price : motorcycle?.price ?? 0;
  const effectiveStock = selectedSku?.stock != null ? selectedSku.stock : motorcycle?.stock ?? 0;

  useEffect(() => {
    setSelectedOptions({});
    setQuantity(1);
  }, [motorcycle?.id]);

  const handleAddToCart = () => {
    if (!motorcycle) return;
    addItem({ ...motorcycle, price: effectivePrice, stock: effectiveStock, inStock: effectiveStock > 0 }, quantity);
    setAddedFeedback(true);
    setTimeout(() => setAddedFeedback(false), 2000);
  };

  // Rastreia visualização de produto (Meta/TikTok Pixel)
  useEffect(() => {
    if (motorcycle) {
      trackViewContent({ id: String(motorcycle.id), name: motorcycle.name, value: motorcycle.price });
    }
  }, [motorcycle]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background-50">
        <Navbar />
        <main className="pt-16 md:pt-18 flex items-center justify-center min-h-[60vh]">
          <span className="w-10 h-10 flex items-center justify-center animate-spin">
            <i className="ri-loader-4-line text-2xl text-foreground-300"></i>
          </span>
        </main>
        <Footer />
      </div>
    );
  }

  if (error || !motorcycle) {
    return (
      <div className="min-h-screen bg-background-50">
        <Navbar />
        <main className="pt-16 md:pt-18 flex items-center justify-center min-h-[60vh]">
          <div className="text-center">
            <span className="w-16 h-16 flex items-center justify-center mx-auto mb-4">
              <i className="ri-error-warning-line text-4xl text-foreground-300"></i>
            </span>
            <h1 className="font-heading font-bold text-xl text-foreground-900 mb-2">{config.productPlural.slice(0, -1)} não encontrado</h1>
            <p className="text-sm text-foreground-500 mb-6">O item que você procura não está disponível.</p>
            <Link
              to="/produtos"
              className="inline-flex px-5 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer"
            >
              Ver Catálogo
            </Link>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  const discountPercent = discountPercentOf(effectivePrice, motorcycle.originalPrice);

  const galleryImages = motorcycle.images?.length
    ? motorcycle.images
    : motorcycle.image
      ? [motorcycle.image]
      : [];

  const specs = [
    ...(motorcycle.autonomy > 0
      ? [{ icon: 'ri-battery-2-charge-line', label: 'Autonomia', value: `${motorcycle.autonomy} km` }]
      : []),
    ...(motorcycle.topSpeed ? [{ icon: 'ri-speed-up-line', label: 'Velocidade Máx.', value: motorcycle.topSpeed }] : []),
    ...(motorcycle.motorPower ? [{ icon: 'ri-flashlight-line', label: 'Potência', value: motorcycle.motorPower }] : []),
    ...(motorcycle.batteryCapacity ? [{ icon: 'ri-battery-line', label: 'Bateria', value: motorcycle.batteryCapacity }] : []),
    ...(motorcycle.chargingTime ? [{ icon: 'ri-time-line', label: 'Carregamento', value: motorcycle.chargingTime }] : []),
    { icon: 'ri-price-tag-3-line', label: 'Categoria', value: motorcycle.category },
    ...(motorcycle.weightKg != null
      ? [{ icon: 'ri-weight-line', label: 'Peso', value: motorcycle.weightKg > 20 ? `${motorcycle.weightKg} kg` : `${motorcycle.weightKg} g` }]
      : []),
  ];

  return (
    <div className="min-h-screen bg-background-50">
      <Navbar />

      <main className="pt-16 md:pt-18">
        <div className="max-w-7xl mx-auto px-4 md:px-6 py-4">
          <div className="flex items-center gap-1.5 text-xs text-foreground-400">
            <Link to="/" className="hover:text-primary-600 transition-colors whitespace-nowrap">Início</Link>
            <span className="w-3 h-3 flex items-center justify-center">
              <i className="ri-arrow-right-s-line text-[10px]"></i>
            </span>
            <Link to="/produtos" className="hover:text-primary-600 transition-colors whitespace-nowrap">Catálogo</Link>
            <span className="w-3 h-3 flex items-center justify-center">
              <i className="ri-arrow-right-s-line text-[10px]"></i>
            </span>
            <span className="text-foreground-600 truncate">{motorcycle.name}</span>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 md:px-6 py-4 md:py-8">
          <div className="flex flex-col lg:flex-row gap-8 lg:gap-12">
            <div className="lg:w-[55%]">
              {galleryImages.length > 0 ? (
                <ProductGallery images={galleryImages} name={motorcycle.name} />
              ) : (
                <div className="w-full h-[320px] md:h-[420px] rounded-lg bg-background-100 border border-background-200/70 flex flex-col items-center justify-center gap-2">
                  <span className="w-12 h-12 flex items-center justify-center">
                    <i className="ri-image-line text-3xl text-foreground-300"></i>
                  </span>
                  <p className="text-xs text-foreground-400">Anúncio sem fotos cadastradas</p>
                </div>
              )}
            </div>

            <div className="lg:w-[45%]" data-product-shop>
              <p className="text-xs font-medium text-foreground-400 uppercase tracking-wide mb-1">
                {motorcycle.brand}
              </p>
              <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-1">
                {motorcycle.name}
              </h1>

              <div className="flex items-center gap-2 mb-4">
                <div className="flex items-center gap-1">
                  {Array.from({ length: 5 }, (_, i) => (
                    <span key={i} className="w-3.5 h-3.5 flex items-center justify-center">
                      <i
                        className={`${
                          i < Math.floor(motorcycle.rating) ? 'ri-star-fill text-accent-500' : 'ri-star-line text-foreground-300'
                        } text-xs`}
                      ></i>
                    </span>
                  ))}
                </div>
                <span className="text-xs font-semibold text-foreground-700">{motorcycle.rating}</span>
                <span className="text-xs text-foreground-400">({motorcycle.reviews} avaliações)</span>
              </div>

              <div className="flex items-baseline gap-3 mb-6">
                <span className="font-heading font-bold text-3xl text-foreground-900 whitespace-nowrap">
                  R$ {formatPrice(effectivePrice)}
                </span>
                {hasDiscount(effectivePrice, motorcycle.originalPrice) && (
                  <>
                    <span className="text-sm text-foreground-400 line-through whitespace-nowrap">
                      R$ {formatPrice(motorcycle.originalPrice)}
                    </span>
                    <span className="px-2.5 py-0.5 bg-primary-100 text-primary-700 text-xs font-bold rounded-full whitespace-nowrap">
                      -{discountPercent}%
                    </span>
                  </>
                )}
              </div>

              {motorcycle.badge && (
                <div className="mb-4">
                  <span className="inline-flex items-center gap-1 px-3 py-1 bg-accent-100 text-accent-700 text-xs font-semibold rounded-full whitespace-nowrap">
                    <span className="w-3 h-3 flex items-center justify-center">
                      <i className="ri-sparkling-line text-[10px]"></i>
                    </span>
                    {motorcycle.badge}
                  </span>
                </div>
              )}

              <VariantPicker
                variants={variants}
                skus={skus}
                selected={selectedOptions}
                onSelect={(name, value) => {
                  setSelectedOptions((prev) => ({ ...prev, [name]: value }));
                  setQuantity(1);
                }}
              />

              <RichDescription text={motorcycle.description} className="mb-6" />

              <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-6">
                {specs.map((spec) => (
                  <div key={spec.label} className="bg-background-100 rounded-lg p-3">
                    <span className="w-5 h-5 flex items-center justify-center mb-1">
                      <i className={`${spec.icon} text-foreground-500 text-sm`}></i>
                    </span>
                    <p className="text-[10px] text-foreground-400 uppercase tracking-wide">{spec.label}</p>
                    <p className="text-xs font-semibold text-foreground-800 whitespace-nowrap">{spec.value}</p>
                  </div>
                ))}
              </div>

              <div className="mb-5">
                {effectiveStock > 0 ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-700 whitespace-nowrap">
                    <span className="w-1.5 h-1.5 bg-primary-500 rounded-full"></span>
                    Em estoque — pronto para entrega ({effectiveStock} unidades)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-600 whitespace-nowrap">
                    <span className="w-1.5 h-1.5 bg-accent-500 rounded-full"></span>
                    Indisponível no momento
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="flex items-center border border-background-200/70 rounded-lg overflow-hidden">
                  <button
                    onClick={() => setQuantity((prev) => Math.max(1, prev - 1))}
                    className="w-10 h-10 flex items-center justify-center text-foreground-600 hover:bg-background-100 transition-colors cursor-pointer"
                  >
                    <span className="w-4 h-4 flex items-center justify-center">
                      <i className="ri-subtract-line"></i>
                    </span>
                  </button>
                  <span className="w-10 h-10 flex items-center justify-center text-sm font-semibold text-foreground-900">
                    {quantity}
                  </span>
                  <button
                    onClick={() => setQuantity((prev) => Math.min(Math.max(effectiveStock, 1), prev + 1))}
                    className="w-10 h-10 flex items-center justify-center text-foreground-600 hover:bg-background-100 transition-colors cursor-pointer"
                  >
                    <span className="w-4 h-4 flex items-center justify-center">
                      <i className="ri-add-line"></i>
                    </span>
                  </button>
                </div>

                <button
                  onClick={handleAddToCart}
                  disabled={effectiveStock <= 0}
                  className={`flex-1 px-6 py-3 text-background-50 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer flex items-center justify-center gap-2 ${
                    addedFeedback
                      ? 'bg-primary-600'
                      : 'bg-primary-500 hover:bg-primary-600'
                  } disabled:opacity-50 disabled:cursor-not-allowed`}
                >
                  <span className="w-4 h-4 flex items-center justify-center">
                    <i className={`${addedFeedback ? 'ri-check-line' : 'ri-shopping-cart-2-line'}`}></i>
                  </span>
                  {addedFeedback ? 'Adicionado!' : effectiveStock > 0 ? 'Adicionar ao Carrinho' : 'Indisponível'}
                </button>

                <button className="w-10 h-10 flex items-center justify-center border border-background-200/70 rounded-lg text-foreground-500 hover:text-accent-500 hover:border-accent-300 transition-colors cursor-pointer flex-shrink-0">
                  <span className="w-4 h-4 flex items-center justify-center">
                    <i className="ri-heart-line"></i>
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {motorcycle.bom.length > 0 && (
          <div className="max-w-7xl mx-auto px-4 md:px-6 py-8">
            <div className="bg-background-50 border border-background-200/70 rounded-lg p-5 md:p-6">
              <div className="flex items-center gap-2 mb-1">
                <span className="w-8 h-8 flex items-center justify-center rounded-lg bg-secondary-100">
                  <i className="ri-tools-line text-secondary-600 text-sm"></i>
                </span>
                <h2 className="font-heading font-bold text-lg text-foreground-900">Itens de Montagem (BOM)</h2>
              </div>
              <p className="text-xs text-foreground-500 mb-4 ml-10">
                Componentes necessários para a montagem deste produto
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-background-200/70 text-left">
                      <th className="px-4 py-2.5 text-[10px] uppercase tracking-wide text-foreground-400 font-semibold">Componente</th>
                      <th className="px-4 py-2.5 text-[10px] uppercase tracking-wide text-foreground-400 font-semibold">Referência</th>
                      <th className="px-4 py-2.5 text-[10px] uppercase tracking-wide text-foreground-400 font-semibold">Qtd</th>
                      <th className="px-4 py-2.5 text-[10px] uppercase tracking-wide text-foreground-400 font-semibold">Custo Unit.</th>
                      <th className="px-4 py-2.5 text-[10px] uppercase tracking-wide text-foreground-400 font-semibold hidden sm:table-cell">Observações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {motorcycle.bom.map((item, idx) => (
                      <tr key={idx} className="border-b border-background-100 last:border-0">
                        <td className="px-4 py-3 font-medium text-foreground-800">{item.name}</td>
                        <td className="px-4 py-3 text-foreground-500">{item.reference || '—'}</td>
                        <td className="px-4 py-3 text-foreground-700">{item.quantity}</td>
                        <td className="px-4 py-3 text-foreground-700 whitespace-nowrap">
                          {item.unit_cost != null
                            ? `R$ ${Number(item.unit_cost).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
                            : '—'}
                        </td>
                        <td className="px-4 py-3 text-foreground-500 hidden sm:table-cell">{item.notes || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        <RelatedProducts currentId={motorcycle.id} motorcycles={allProducts} />
      </main>

      <Footer />
    </div>
  );
}