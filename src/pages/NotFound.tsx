import { Link, useLocation } from "react-router-dom";

export default function NotFound() {
  const location = useLocation();

  return (
    <div className="relative flex flex-col items-center justify-center h-screen text-center px-4">
      <h1 className="absolute bottom-0 text-9xl md:text-[12rem] font-black text-gray-50 select-none pointer-events-none z-0">
        404
      </h1>
      <div className="relative z-10">
        <h1 className="text-xl md:text-2xl font-semibold mt-6">Página não encontrada</h1>
        <p className="mt-2 text-base text-gray-400 font-mono">{location.pathname}</p>
        <p className="mt-4 text-lg md:text-xl text-gray-500">
          O endereço que você procurou não existe ou foi movido.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <Link
            to="/"
            className="px-5 py-2.5 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 transition-colors whitespace-nowrap"
          >
            Voltar para a loja
          </Link>
          <Link
            to="/ofertas"
            className="px-5 py-2.5 border border-background-300 text-foreground-700 text-sm font-semibold rounded-lg hover:bg-background-100 transition-colors whitespace-nowrap"
          >
            Ver ofertas
          </Link>
        </div>
      </div>
    </div>
  );
}
