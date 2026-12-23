import { Link } from 'react-router-dom';
import { useSettings } from '@/hooks/useSettings';
import { useBrand } from '@/hooks/useBrand';
import { useStoreProfile } from '@/hooks/useStoreProfile';

const FOOTER_CATEGORIES: Record<string, string[]> = {
  moto: ['Urbanas', 'Esportivas', 'Off-Road', 'Scooters', 'Touring'],
  bike: ['Urbanas', 'Dobráveis', 'Mountain', 'Speed', 'Fat Bike'],
  calcados: ['Tênis', 'Botas', 'Sapatênis', 'Chinelos', 'Social'],
  joias: ['Anéis', 'Colares', 'Brincos', 'Pulseiras', 'Conjuntos'],
  eroticos: ['Vibradores', 'Brinquedos', 'Roupas Íntimas', 'Massageadores', 'Kits'],
  imoveis: ['Casas', 'Apartamentos', 'Prédios', 'Terrenos', 'Comercial'],
  empilhadeiras: ['Elétricas', 'Diesel', 'GLP', 'Usadas', 'Peças e Acessórios'],
};

export default function Footer() {
  const currentYear = new Date().getFullYear();
  const { settings } = useSettings();
  const { config } = useBrand();
  const { profile } = useStoreProfile();

  const storeName = profile.name || config.name;
  const tagline = profile.tagline || config.tagline;
  const email = settings.contact_email || '';
  const phone = settings.contact_phone || '';
  const address = settings.contact_address || '';
  const socialLinks = [
    { key: 'social_instagram', icon: 'ri-instagram-line', label: 'Instagram' },
    { key: 'social_facebook', icon: 'ri-facebook-line', label: 'Facebook' },
    { key: 'social_youtube', icon: 'ri-youtube-line', label: 'YouTube' },
    { key: 'social_whatsapp', icon: 'ri-whatsapp-line', label: 'WhatsApp' },
  ];

  const visibleSocials = socialLinks.filter(
    (s) => settings[s.key] && settings[s.key] !== '#'
  );

  const footerCategories = FOOTER_CATEGORIES[config.key] || FOOTER_CATEGORIES.moto;

  return (
    <footer className="bg-secondary-900 text-background-100">
      <div className="w-full px-4 md:px-6 py-14">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div>
            <div className="flex items-center gap-2 mb-4">
              <span className="w-8 h-8 rounded-lg flex items-center justify-center overflow-hidden">
                {profile.logoUrl ? (
                  <img
                    src={profile.logoUrl}
                    alt={profile.name}
                    className="w-full h-full object-cover object-top rounded-lg"
                  />
                ) : (
                  <i className={`${config.logoIcon} text-2xl text-primary-400`}></i>
                )}
              </span>
              <span className="font-heading font-bold text-lg text-background-50 whitespace-nowrap">
                {storeName.split(' ').length > 1 ? (
                  <>
                    {storeName.split(' ').slice(0, -1).join(' ')}{' '}
                    <span className="text-primary-400">
                      {storeName.split(' ').slice(-1)}
                    </span>
                  </>
                ) : (
                  <span className="text-primary-400">{storeName}</span>
                )}
              </span>
            </div>
            <p className="text-sm text-background-400 leading-relaxed">
              {tagline}
            </p>
          </div>

          <div>
            <h4 className="font-heading font-semibold text-background-50 mb-4 text-sm">Links Rápidos</h4>
            <div className="flex flex-col gap-2">
              {[
                { label: 'Todos os Modelos', to: '/produtos' },
                { label: 'Ofertas Especiais', to: '/ofertas' },
              ].map((item) => (
                <Link key={item.label} to={item.to} className="text-sm text-background-400 hover:text-background-100 transition-colors whitespace-nowrap">
                  {item.label}
                </Link>
              ))}
            </div>
          </div>

          <div>
            <h4 className="font-heading font-semibold text-background-50 mb-4 text-sm">Categorias</h4>
            <div className="flex flex-col gap-2">
              {footerCategories.map((item) => (
                <Link key={item} to="/produtos" className="text-sm text-background-400 hover:text-background-100 transition-colors whitespace-nowrap">
                  {item}
                </Link>
              ))}
            </div>
          </div>

          <div>
            <h4 className="font-heading font-semibold text-background-50 mb-4 text-sm">Contato</h4>
            <div className="flex flex-col gap-3">
              {email && (
                <div className="flex items-center gap-2 text-sm text-background-400">
                  <span className="w-4 h-4 flex items-center justify-center">
                    <i className="ri-mail-line"></i>
                  </span>
                  <span>{email}</span>
                </div>
              )}
              {phone && (
                <div className="flex items-center gap-2 text-sm text-background-400">
                  <span className="w-4 h-4 flex items-center justify-center">
                    <i className="ri-phone-line"></i>
                  </span>
                  <span>{phone}</span>
                </div>
              )}
              {address && (
                <div className="flex items-center gap-2 text-sm text-background-400">
                  <span className="w-4 h-4 flex items-center justify-center">
                    <i className="ri-map-pin-line"></i>
                  </span>
                  <span>{address}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="border-t border-background-700/50 mt-10 pt-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="text-sm text-background-500">
            &copy; {currentYear} {storeName}. Todos os direitos reservados.
          </p>
          {visibleSocials.length > 0 && (
            <div className="flex items-center gap-4">
              {visibleSocials.map((s) => (
                <a
                  key={s.key}
                  href={settings[s.key]}
                  target="_blank"
                  rel="nofollow noopener noreferrer"
                  className="text-background-500 hover:text-background-200 transition-colors"
                  aria-label={s.label}
                >
                  <span className="w-5 h-5 flex items-center justify-center">
                    <i className={s.icon}></i>
                  </span>
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
    </footer>
  );
}