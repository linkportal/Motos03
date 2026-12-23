import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import Navbar from '@/components/feature/Navbar';
import Footer from '@/components/feature/Footer';
import { useBrand } from '@/hooks/useBrand';
import HeroCarousel from './components/HeroCarousel';
import FeaturedModels from './components/FeaturedModels';
import SearchFilters from './components/SearchFilters';
import SpecialOffers from './components/SpecialOffers';
import ShoeHome from './components/ShoeHome';
import BikeHome from './components/BikeHome';
import JoiasHome from './components/JoiasHome';
import EroticosHome from './components/EroticosHome';
import ImoveisHome from './components/ImoveisHome';
import EmpilhadeirasHome from './components/EmpilhadeirasHome';

function MotoHome() {
  return (
    <>
      <HeroCarousel />
      <SearchFilters />
      <FeaturedModels />
      <SpecialOffers />
      <section className="py-12 md:py-16 px-4 md:px-6 text-center bg-background-100">
        <div className="max-w-2xl mx-auto">
          <span className="inline-block px-3 py-1 bg-primary-100 text-primary-700 text-xs font-semibold rounded-full mb-3 whitespace-nowrap">
            Pronto para a Mudan&ccedil;a?
          </span>
          <h2 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-3">
            Fa&ccedil;a Parte da Revolu&ccedil;&atilde;o El&eacute;trica
          </h2>
          <p className="text-sm text-foreground-500 mb-6 leading-relaxed">
            Junte-se a milhares de motociclistas que j&aacute; trocaram o combust&iacute;vel pela energia limpa.
            Economia, sustentabilidade e performance em cada km rodado.
          </p>
          <button className="px-6 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap cursor-pointer">
            Comece Agora
          </button>
        </div>
      </section>
    </>
  );
}

export default function Home() {
  const { isCalcados, isBike, isJoias, isEroticos, isImoveis, isEmpilhadeiras } = useBrand();
  const location = useLocation();

  // Chegando por /ofertas (redireciona para /#ofertas), rola até a seção.
  useEffect(() => {
    if (location.hash !== '#ofertas') return;
    const timer = window.setTimeout(() => {
      document.getElementById('ofertas')?.scrollIntoView({ behavior: 'smooth' });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [location.hash]);

  let vitrine: ReactNode;
  if (isCalcados) vitrine = <ShoeHome />;
  else if (isBike) vitrine = <BikeHome />;
  else if (isJoias) vitrine = <JoiasHome />;
  else if (isEroticos) vitrine = <EroticosHome />;
  else if (isImoveis) vitrine = <ImoveisHome />;
  else if (isEmpilhadeiras) vitrine = <EmpilhadeirasHome />;
  else vitrine = <MotoHome />;

  return (
    <div className="min-h-screen bg-background-50">
      <Navbar />
      <main>{vitrine}</main>
      <Footer />
    </div>
  );
}