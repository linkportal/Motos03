import { useState } from 'react';
import { formatPrice } from '@/utils/price';
import { Link } from 'react-router-dom';
import Navbar from '@/components/feature/Navbar';
import Footer from '@/components/feature/Footer';
import { useCart } from '@/hooks/useCart';

export default function Cart() {
  const { items, removeItem, updateQuantity, subtotal, totalItems, clearCart } = useCart();
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-background-50">
        <Navbar />
        <main className="pt-16 md:pt-18 flex items-center justify-center min-h-[60vh]">
          <div className="text-center px-4">
            <span className="w-16 h-16 flex items-center justify-center mx-auto mb-4">
              <i className="ri-shopping-cart-2-line text-4xl text-foreground-300"></i>
            </span>
            <h1 className="font-heading font-bold text-xl text-foreground-900 mb-2">Carrinho Vazio</h1>
            <p className="text-sm text-foreground-500 mb-6">Você ainda não adicionou nenhuma moto ao carrinho.</p>
            <Link
              to="/produtos"
              className="inline-flex px-6 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer"
            >
              Ver Catálogo
            </Link>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background-50">
      <Navbar />

      <main className="pt-16 md:pt-18">
        <section className="bg-background-100 border-b border-background-200/70">
          <div className="max-w-7xl mx-auto px-4 md:px-6 py-8 md:py-12">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-1">
                  Carrinho de Compras
                </h1>
                <p className="text-sm text-foreground-500">{totalItems} {totalItems === 1 ? 'item' : 'itens'} no carrinho</p>
              </div>
              <button
                onClick={() => setShowClearConfirm(true)}
                className="px-4 py-2 text-xs font-medium text-foreground-500 border border-background-200/70 rounded-lg hover:bg-background-200/70 transition-colors whitespace-nowrap cursor-pointer"
              >
                Limpar Carrinho
              </button>
            </div>
          </div>
        </section>

        <div className="max-w-7xl mx-auto px-4 md:px-6 py-8">
          <div className="flex flex-col lg:flex-row gap-8">
            <div className="lg:flex-[2] min-w-0">
              <div className="space-y-4">
                {items.map((item) => (
                  <div
                    key={item.motorcycle.id}
                    className="bg-background-50 border border-background-200/70 rounded-lg p-4 flex flex-col sm:flex-row gap-4"
                    data-product-shop
                  >
                    <div className="w-full sm:w-36 h-28 rounded-lg overflow-hidden flex-shrink-0 bg-background-100">
                      <img
                        src={item.motorcycle.image}
                        alt={item.motorcycle.name}
                        className="w-full h-full object-cover object-top"
                      />
                    </div>

                    <div className="flex-1 min-w-0 flex flex-col justify-between">
                      <div>
                        <p className="text-[10px] font-medium text-foreground-400 uppercase tracking-wide mb-0.5">
                          {item.motorcycle.brand}
                        </p>
                        <Link
                          to={`/produto/${item.motorcycle.id}`}
                          className="font-heading font-semibold text-foreground-900 hover:text-primary-600 transition-colors text-sm"
                        >
                          {item.motorcycle.name}
                        </Link>
                        <div className="flex flex-wrap items-center gap-2 mt-1">
                          <span className="text-xs text-foreground-500">{item.motorcycle.autonomy} km</span>
                          <span className="text-foreground-300">·</span>
                          <span className="text-xs text-foreground-500">{item.motorcycle.topSpeed}</span>
                          {item.motorcycle.badge && (
                            <>
                              <span className="text-foreground-300">·</span>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-accent-100 text-accent-700 text-[10px] font-semibold rounded-full whitespace-nowrap">
                                {item.motorcycle.badge}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between mt-3 flex-wrap gap-3">
                        <div className="flex items-center border border-background-200/70 rounded-lg overflow-hidden">
                          <button
                            onClick={() => updateQuantity(item.motorcycle.id, item.quantity - 1)}
                            className="w-8 h-8 flex items-center justify-center text-foreground-500 hover:bg-background-100 transition-colors cursor-pointer"
                          >
                            <span className="w-3 h-3 flex items-center justify-center">
                              <i className="ri-subtract-line text-xs"></i>
                            </span>
                          </button>
                          <span className="w-8 h-8 flex items-center justify-center text-xs font-semibold text-foreground-900">
                            {item.quantity}
                          </span>
                          <button
                            onClick={() => updateQuantity(item.motorcycle.id, Math.min(item.motorcycle.stock, item.quantity + 1))}
                            className="w-8 h-8 flex items-center justify-center text-foreground-500 hover:bg-background-100 transition-colors cursor-pointer"
                          >
                            <span className="w-3 h-3 flex items-center justify-center">
                              <i className="ri-add-line text-xs"></i>
                            </span>
                          </button>
                        </div>

                        <div className="flex items-center gap-4">
                          <span className="font-heading font-bold text-foreground-900 whitespace-nowrap">
                            R$ {formatPrice((item.motorcycle.price * item.quantity))}
                          </span>
                          <button
                            onClick={() => removeItem(item.motorcycle.id)}
                            className="w-8 h-8 flex items-center justify-center text-foreground-400 hover:text-accent-500 transition-colors cursor-pointer"
                          >
                            <span className="w-4 h-4 flex items-center justify-center">
                              <i className="ri-delete-bin-line"></i>
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:w-80 flex-shrink-0">
              <div className="bg-background-50 border border-background-200/70 rounded-lg p-5 sticky top-24">
                <h3 className="font-heading font-semibold text-foreground-900 text-sm mb-4">Resumo do Pedido</h3>

                <div className="space-y-2 mb-4">
                  <div className="flex justify-between items-center">
                    <span className="text-xs text-foreground-500">Subtotal</span>
                    <span className="text-xs font-semibold text-foreground-800">
                      R$ {formatPrice(subtotal)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-xs text-foreground-500">Frete</span>
                    <span className="text-xs font-semibold text-primary-600 whitespace-nowrap">
                      Calculado no checkout
                    </span>
                  </div>
                </div>

                <div className="border-t border-background-200/70 pt-3 mb-5">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-heading font-bold text-foreground-900">Total</span>
                    <span className="text-lg font-heading font-bold text-foreground-900 whitespace-nowrap">
                      R$ {formatPrice(subtotal)}
                    </span>
                  </div>
                  <p className="text-[10px] text-foreground-400 mt-1">em até 12x sem juros</p>
                </div>

                <Link
                  to="/checkout"
                  className="block w-full px-5 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer text-center"
                >
                  Finalizar Compra
                </Link>

                <Link
                  to="/produtos"
                  className="block text-center mt-3 text-xs text-foreground-500 hover:text-primary-600 transition-colors"
                >
                  Continuar Comprando
                </Link>
              </div>
            </div>
          </div>
        </div>
      </main>

      <Footer />

      {showClearConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-background-50 rounded-lg p-6 max-w-sm w-full mx-4 shadow-lg">
            <h3 className="font-heading font-semibold text-foreground-900 text-sm mb-2">Limpar Carrinho?</h3>
            <p className="text-xs text-foreground-500 mb-5">
              Todos os itens serão removidos do carrinho. Esta ação não pode ser desfeita.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowClearConfirm(false)}
                className="flex-1 px-4 py-2.5 border border-background-200/70 text-foreground-600 text-xs font-medium rounded-lg hover:bg-background-100 transition-colors whitespace-nowrap cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={() => { clearCart(); setShowClearConfirm(false); }}
                className="flex-1 px-4 py-2.5 bg-accent-500 text-background-50 text-xs font-semibold rounded-lg hover:bg-accent-600 transition-colors whitespace-nowrap cursor-pointer"
              >
                Limpar Tudo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}