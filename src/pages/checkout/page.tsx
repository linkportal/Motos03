import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { formatPrice } from '@/utils/price';
import { Link, useNavigate } from 'react-router-dom';
import Navbar from '@/components/feature/Navbar';
import Footer from '@/components/feature/Footer';
import { useCart } from '@/hooks/useCart';
import { useAuth } from '@/hooks/useAuth';
import { useShipping } from '@/hooks/useShipping';
import { useSettings } from '@/hooks/useSettings';
import { useBrand } from '@/hooks/useBrand';
import { trackInitiateCheckout } from '@/lib/tracking';
import ShippingOptions from './components/ShippingOptions';
import supabase from '@/lib/supabase';
import { ProfileRepository, type ProfileContact } from '@/lib/db/repository/ProfileRepository';
import { FallbackTransport } from '@/lib/db/transport/FallbackTransport';

interface CustomerInfo {
  name: string;
  email: string;
  phone: string;
  cpf: string;
  cep: string;
  address: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
}

const basePath = __BASE_PATH__.split('/').filter(Boolean).join('/');
const pathPrefix = basePath ? `/${basePath}` : '';

export default function Checkout() {
  const { items, subtotal, totalItems, clearCart } = useCart();
  const { user } = useAuth();
  const { settings } = useSettings();
  const { brand } = useBrand();
  const navigate = useNavigate();
  const {
    options: shippingOptions,
    selected: selectedShipping,
    setSelected: setSelectedShipping,
    loading: shippingLoading,
    error: shippingError,
    warning: shippingWarning,
    calculate: calculateShipping,
  } = useShipping();
  const [customer, setCustomer] = useState<CustomerInfo>({
    name: '',
    email: '',
    phone: '',
    cpf: '',
    cep: '',
    address: '',
    number: '',
    complement: '',
    neighborhood: '',
    city: '',
    state: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'stripe_pix' | 'stripe_card' | 'manual_pix' | 'manual_boleto' | 'crediario'>('stripe_pix');
  const [errors, setErrors] = useState<Partial<Record<keyof CustomerInfo, string>>>();
  const [crediarioConditions, setCrediarioConditions] = useState<{ id: number; name: string; installments: number; interest_rate: number }[]>([]);
  const [crediarioCondition, setCrediarioCondition] = useState<number | null>(null);
  const [crediarioLoading, setCrediarioLoading] = useState(false);

  const loadCrediarioConditions = useCallback(async () => {
    if (crediarioConditions.length > 0) return;
    setCrediarioLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('order-finance', {
        body: { action: 'listConditions' },
      });
      if (error) throw error;
      const list = (data as { conditions?: { id: number; name: string; installments: number; interest_rate: number }[] })?.conditions || [];
      setCrediarioConditions(list);
      if (list.length > 0) setCrediarioCondition((prev) => prev ?? list[0].id);
    } catch {
      // falha ao carregar condições é tratada no submit
    } finally {
      setCrediarioLoading(false);
    }
  }, [crediarioConditions.length]);

  const changePayment = (m: 'stripe_pix' | 'stripe_card' | 'manual_pix' | 'manual_boleto' | 'crediario') => {
    setPaymentMethod(m);
    if (m === 'crediario') loadCrediarioConditions();
  };

  const crediarioConditionObj = useMemo(
    () => crediarioConditions.find((c) => c.id === crediarioCondition) || null,
    [crediarioConditions, crediarioCondition]
  );
  const shipping = selectedShipping ? selectedShipping.price : 0;
  const total = subtotal + shipping;
  const crediarioPreview = useMemo(() => {
    if (!crediarioConditionObj || total <= 0) return [];
    const n = Math.max(1, Math.floor(crediarioConditionObj.installments));
    const base = Math.round((total / n) * 100) / 100;
    const out: number[] = [];
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const v = i === n - 1 ? Math.round((total - acc) * 100) / 100 : base;
      out.push(v);
      acc += v;
    }
    return out;
  }, [crediarioConditionObj, total]);
  const profileRepo = useMemo(() => new ProfileRepository(new FallbackTransport()), []);
  const [savingContact, setSavingContact] = useState(false);
  const [contactSaved, setContactSaved] = useState(false);
  const [contactMsg, setContactMsg] = useState('');
  const prefilledRef = useRef(false);
  const cartInfoRef = useRef({ items, subtotal });
  const settingsRef = useRef(settings);
  const pendingOrderIdRef = useRef<number | null>(null);
  cartInfoRef.current = { items, subtotal };
  settingsRef.current = settings;

  const hasManualPixData = !!(settings.pix_key || '').trim();
  const hasManualBoletoData =
    !!(settings.payment_instructions || '').trim() || !!(settings.bank_name || '').trim();

  const handleCepBlur = async () => {
    const cep = customer.cep.replace(/\D/g, '');
    if (cep.length !== 8) return;
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const data = await res.json();
      if (!data.erro) {
        setCustomer((prev) => ({
          ...prev,
          address: data.logradouro || '',
          neighborhood: data.bairro || '',
          city: data.localidade || '',
          state: data.uf || '',
        }));
      }
    } catch {
      // ignore CEP lookup failures
    }

    const totalWeight = items.reduce((s, i) => s + (i.motorcycle.weightKg || 0) * i.quantity, 0);
    const maxDim = (key: 'lengthCm' | 'widthCm' | 'heightCm') =>
      Math.max(0, ...items.map((i) => i.motorcycle[key] || 0));

    const flatRate = parseFloat((settings.shipping_flat_rate || '').replace(',', '.')) || 0;
    calculateShipping(cep, subtotal, settings.shipping_origin_cep, {
      weight: totalWeight || undefined,
      length: maxDim('lengthCm') || undefined,
      width: maxDim('widthCm') || undefined,
      height: maxDim('heightCm') || undefined,
    }, flatRate);
  };

  // Pré-preenche o formulário com os dados de contato salvos do usuário logado
  useEffect(() => {
    if (!user || prefilledRef.current) return;
    let cancelled = false;

    profileRepo
      .getProfile(user.id)
      .then((profile) => {
        if (cancelled || !profile) return;
        prefilledRef.current = true;

        setCustomer((prev) => {
          const next = { ...prev };
          if (profile.name && !next.name) next.name = profile.name;
          if (!next.email) next.email = profile.email || user.email || '';
          if (profile.phone && !next.phone) next.phone = profile.phone;
          if (profile.cpf && !next.cpf) next.cpf = profile.cpf;
          if (profile.cep && !next.cep) next.cep = profile.cep;
          if (profile.address && !next.address) next.address = profile.address;
          if (profile.number && !next.number) next.number = profile.number;
          if (profile.complement && !next.complement) next.complement = profile.complement;
          if (profile.neighborhood && !next.neighborhood) next.neighborhood = profile.neighborhood;
          if (profile.city && !next.city) next.city = profile.city;
          if (profile.state && !next.state) next.state = profile.state;
          return next;
        });

        // Se o perfil tem CEP salvo, já calcula o frete automaticamente
        const cepDigits = (profile.cep || '').replace(/\D/g, '');
        if (cepDigits.length === 8) {
          const { items: cartItems, subtotal: cartSubtotal } = cartInfoRef.current;
          const totalWeight = cartItems.reduce((s, i) => s + (i.motorcycle.weightKg || 0) * i.quantity, 0);
          const maxDim = (key: 'lengthCm' | 'widthCm' | 'heightCm') =>
            Math.max(0, ...cartItems.map((i) => i.motorcycle[key] || 0));
          const flatRate = parseFloat((settingsRef.current.shipping_flat_rate || '').replace(',', '.')) || 0;
          calculateShipping(cepDigits, cartSubtotal, settingsRef.current.shipping_origin_cep, {
            weight: totalWeight || undefined,
            length: maxDim('lengthCm') || undefined,
            width: maxDim('widthCm') || undefined,
            height: maxDim('heightCm') || undefined,
          }, flatRate);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [user, profileRepo, calculateShipping]);

  const handleSaveContact = async () => {
    if (!user) return;
    if (!validate()) {
      setContactSaved(false);
      setContactMsg('Preencha os campos obrigatórios antes de salvar.');
      return;
    }
    setSavingContact(true);
    try {
      const contactData: ProfileContact = {
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        cpf: customer.cpf,
        cep: customer.cep,
        address: customer.address,
        number: customer.number,
        complement: customer.complement,
        neighborhood: customer.neighborhood,
        city: customer.city,
        state: customer.state,
      };
      await profileRepo.saveContactInfo(user.id, contactData);
      setContactSaved(true);
      setContactMsg('Informações salvas! Elas serão usadas nas próximas compras.');
    } catch (err) {
      setContactSaved(false);
      setContactMsg(err instanceof Error ? err.message : 'Erro ao salvar as informações.');
    } finally {
      setSavingContact(false);
    }
  };

  const formatCpf = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 11);
    return digits
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  };

  const formatPhone = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 10) {
      return digits.replace(/(\d{2})(\d{4})(\d{0,4})/, '($1) $2-$3');
    }
    return digits.replace(/(\d{2})(\d{5})(\d{0,4})/, '($1) $2-$3');
  };

  const formatCep = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 8);
    return digits.replace(/(\d{5})(\d{0,3})/, '$1-$2');
  };

  const validate = (): boolean => {
    const errs: Partial<Record<keyof CustomerInfo, string>> = {};
    if (!customer.name.trim()) errs.name = 'Nome é obrigatório';
    if (!customer.email.trim()) errs.email = 'E-mail é obrigatório';
    if (customer.email && !/\S+@\S+\.\S+/.test(customer.email)) errs.email = 'E-mail inválido';
    if (!customer.phone.replace(/\D/g, '')) errs.phone = 'Telefone é obrigatório';
    if (!customer.cpf.replace(/\D/g, '')) errs.cpf = 'CPF é obrigatório';
    if (!customer.cep.replace(/\D/g, '')) errs.cep = 'CEP é obrigatório';
    if (!customer.address.trim()) errs.address = 'Endereço é obrigatório';
    if (!customer.number.trim()) errs.number = 'Número é obrigatório';
    if (!customer.neighborhood.trim()) errs.neighborhood = 'Bairro é obrigatório';
    if (!customer.city.trim()) errs.city = 'Cidade é obrigatória';
    if (!customer.state.trim()) errs.state = 'Estado é obrigatório';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const extractEdgeError = async (err: any): Promise<string> => {
    const genericPattern = /Edge Function returned a non-2xx status code/i;
    if (err?.message && !genericPattern.test(String(err.message))) {
      return String(err.message);
    }
    const ctx = err?.context;
    if (ctx && typeof ctx.text === 'function') {
      try {
        const body = await ctx.text();
        try {
          const parsed = JSON.parse(body);
          if (parsed?.error) return String(parsed.error);
          if (parsed?.msg) return String(parsed.msg);
          if (parsed?.message) return String(parsed.message);
        } catch {
          // corpo não é JSON
        }
        if (body && body.trim()) return body.trim().slice(0, 300);
      } catch {
        // o SDK já consumiu o corpo da resposta
      }
      if (ctx?.status) return `Erro do servidor de pagamento (status ${ctx.status}). Tente novamente.`;
    }
    return err?.message || 'Erro ao iniciar pagamento';
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError('');

    if (!validate()) return;

    const formEl = e.currentTarget;
    const honeypot = formEl.querySelector<HTMLInputElement>('input[name="phone_alt"]');
    if (honeypot && honeypot.value.trim()) {
      return;
    }

    if (!user) {
      navigate('/auth?redirect=/checkout');
      return;
    }

    let shippingOption = selectedShipping;

    if (shippingLoading) {
      setFormError('Aguarde o cálculo do frete terminar.');
      return;
    }

    if (!shippingOption) {
      // CEP preenchido mas frete ainda não calculado — calcula agora e aguarda o resultado
      const cepDigits = customer.cep.replace(/\D/g, '');
      if (cepDigits.length !== 8) {
        setFormError('Informe seu CEP para calcular o frete antes de pagar.');
        return;
      }
      const totalWeight = items.reduce((s, i) => s + (i.motorcycle.weightKg || 0) * i.quantity, 0);
      const maxDim = (key: 'lengthCm' | 'widthCm' | 'heightCm') =>
        Math.max(0, ...items.map((i) => i.motorcycle[key] || 0));
      const flatRate = parseFloat((settings.shipping_flat_rate || '').replace(',', '.')) || 0;
      const calcResult = await calculateShipping(cepDigits, subtotal, settings.shipping_origin_cep, {
        weight: totalWeight || undefined,
        length: maxDim('lengthCm') || undefined,
        width: maxDim('widthCm') || undefined,
        height: maxDim('heightCm') || undefined,
      }, flatRate);
      if (calcResult.error && calcResult.options.length === 0) {
        setFormError(calcResult.error);
        return;
      }
      if (calcResult.options.length === 0) {
        setFormError('Nenhuma opção de frete disponível para este CEP. Tente outro CEP.');
        return;
      }
      shippingOption = calcResult.options[0];
    }

    if (paymentMethod === 'manual_pix' && !hasManualPixData) {
      setFormError('Os dados de PIX ainda não foram configurados pela loja. Tente outra forma de pagamento.');
      return;
    }
    if (paymentMethod === 'manual_boleto' && !hasManualBoletoData) {
      setFormError('Os dados de boleto ainda não foram configurados pela loja. Tente outra forma de pagamento.');
      return;
    }

    setSubmitting(true);

    trackInitiateCheckout(total);

    try {
      const paymentProvider =
        paymentMethod === 'manual_pix' ? 'pix' : paymentMethod === 'manual_boleto' ? 'boleto' : paymentMethod === 'crediario' ? 'crediario' : 'stripe';
      const recipient = {
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        country: 'BR',
        state: customer.state,
        city: customer.city,
        zip: customer.cep,
        address: `${customer.address}, ${customer.number}${customer.complement ? ` - ${customer.complement}` : ''}`,
      };

      // 1) SEMPRE salva o pedido primeiro (como Pagamento Pendente), em qualquer forma de pagamento.
      // Assim, mesmo que o pagamento falhe, o pedido fica registrado no painel.
      const { data: orderData, error: orderErr } = await supabase
        .from('order_headers')
        .insert({
          customer_id: user.id,
          currency: 'BRL',
          payment_provider: paymentProvider,
          status: paymentMethod === 'crediario' ? 'processing' : 'pending_payment',
          subtotal_items: subtotal,
          shipping_total: shippingOption.price,
          customer_notes: `CPF: ${customer.cpf}`,
          recipient,
          store_code: brand,
        })
        .select('id')
        .single();

      if (orderErr) throw orderErr;
      if (!orderData) throw new Error('Erro ao criar pedido');

      pendingOrderIdRef.current = orderData.id;

      const orderItemsRows = items.map((item) => {
        const finalPrice = item.motorcycle.originalPrice || item.motorcycle.price;
        return {
          order_id: orderData.id,
          product_id: String(item.motorcycle.id),
          product_name: item.motorcycle.name,
          quantity: item.quantity,
          unit_price: item.motorcycle.price,
          final_price: finalPrice,
          subtotal: finalPrice * item.quantity,
        };
      });

      const { error: itemsErr } = await supabase.from('order_items').insert(orderItemsRows);
      if (itemsErr) throw itemsErr;

      // Venda parcelada (crediário): gera a conta a receber com as parcelas automaticamente
      if (paymentMethod === 'crediario') {
        if (!crediarioCondition) {
          setFormError('Selecione a condição de parcelamento.');
          setSubmitting(false);
          return;
        }
        const { error: recErr } = await supabase.functions.invoke('order-finance', {
          body: { action: 'createReceivable', order_id: orderData.id, payment_condition_id: crediarioCondition },
        });
        if (recErr) {
          const realMsg = await extractEdgeError(recErr);
          setFormError(`Seu pedido #${String(orderData.id).padStart(6, '0')} foi criado, mas falhou ao gerar as parcelas a receber: ${realMsg}`);
          setSubmitting(false);
          return;
        }
        clearCart();
        navigate(`/pedido-confirmado?order_id=${orderData.id}&method=crediario`);
        return;
      }

      // 2) Formas de pagamento manuais: PIX à vista ou Boleto (confirmação feita pela loja)
      if (paymentMethod === 'manual_pix' || paymentMethod === 'manual_boleto') {
        clearCart();
        navigate(`/pedido-confirmado?order_id=${orderData.id}&method=${paymentProvider}`);
        return;
      }

      // 3) Stripe: cria a sessão de pagamento e redireciona
      const origin = window.location.origin;
      const successUrl = `${origin}${pathPrefix}/pedido-confirmado?session_id={CHECKOUT_SESSION_ID}`;
      const cancelUrl = `${origin}${pathPrefix}/checkout`;

      const stripeItems = items.map((item) => {
        const finalPrice = item.motorcycle.originalPrice || item.motorcycle.price;
        return {
          name: item.motorcycle.name,
          price: finalPrice,
          quantity: item.quantity,
        };
      });

      // Add shipping as a line item if not free
      if (shippingOption.price > 0) {
        stripeItems.push({
          name: `Frete - ${shippingOption.name || ''}`,
          price: shippingOption.price,
          quantity: 1,
        });
      }

      const { data: stripeData, error: stripeErr } = await supabase.functions.invoke(
        'create-stripe-checkout',
        {
          body: {
            items: stripeItems,
            customer_email: customer.email,
            success_url: successUrl,
            cancel_url: cancelUrl,
            payment_method: paymentMethod === 'stripe_pix' ? 'pix' : 'card',
          },
        }
      );

      if (stripeErr || stripeData?.error) {
        const realMsg = stripeErr
          ? await extractEdgeError(stripeErr)
          : stripeData?.error || 'Erro ao iniciar pagamento';
        // O pedido já foi salvo como pendente — nada se perdeu.
        setFormError(
          `Seu pedido #${String(orderData.id).padStart(6, '0')} foi salvo como "Pagamento Pendente" no painel, mas o pagamento não pôde ser iniciado: ${realMsg}`
        );
        setSubmitting(false);
        return;
      }

      const { url: stripeUrl, sessionId } = stripeData;

      // Vincula a sessão do Stripe ao pedido já criado
      const { error: updateErr } = await supabase
        .from('order_headers')
        .update({ checkout_session_id: sessionId })
        .eq('id', orderData.id);
      if (updateErr) throw updateErr;

      clearCart();
      window.location.href = stripeUrl;
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao processar pagamento. Tente novamente.');
      setSubmitting(false);
    }
  };

  const updateField = (field: keyof CustomerInfo, value: string) => {
    setCustomer((prev) => ({ ...prev, [field]: value }));
    if (errors?.[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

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
            <p className="text-sm text-foreground-500 mb-6">Adicione motos ao carrinho antes de finalizar a compra.</p>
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
            <h1 className="font-heading font-bold text-2xl md:text-3xl text-foreground-900 mb-1">
              Finalizar Compra
            </h1>
            <p className="text-sm text-foreground-500">Preencha seus dados e pague com PIX, Boleto ou Cartão de Crédito.</p>
          </div>
        </section>

        <div className="max-w-7xl mx-auto px-4 md:px-6 py-8">
          <form
            id="checkout-form"
            onSubmit={handleSubmit}
            className="flex flex-col lg:flex-row gap-8"
          >
            <div className="lg:flex-[2] min-w-0 space-y-6">
              <div className="bg-background-50 border border-background-200/70 rounded-lg p-5 md:p-6">
                <h2 className="font-heading font-semibold text-foreground-900 text-sm mb-4">Dados Pessoais</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label htmlFor="name" className="block text-xs font-medium text-foreground-600 mb-1.5">Nome Completo *</label>
                    <input
                      id="name"
                      name="name"
                      type="text"
                      value={customer.name}
                      onChange={(e) => updateField('name', e.target.value)}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400 ${
                        errors?.name ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                      placeholder="Seu nome completo"
                    />
                    {errors?.name && <p className="text-[10px] text-accent-500 mt-1">{errors.name}</p>}
                  </div>
                  <div>
                    <label htmlFor="email" className="block text-xs font-medium text-foreground-600 mb-1.5">E-mail *</label>
                    <input
                      id="email"
                      name="email"
                      type="email"
                      value={customer.email}
                      onChange={(e) => updateField('email', e.target.value)}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400 ${
                        errors?.email ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                      placeholder="seu@email.com"
                    />
                    {errors?.email && <p className="text-[10px] text-accent-500 mt-1">{errors.email}</p>}
                  </div>
                  <div>
                    <label htmlFor="phone" className="block text-xs font-medium text-foreground-600 mb-1.5">Telefone *</label>
                    <input
                      id="phone"
                      name="phone"
                      type="tel"
                      value={customer.phone}
                      onChange={(e) => updateField('phone', formatPhone(e.target.value))}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400 ${
                        errors?.phone ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                      placeholder="(11) 99999-9999"
                    />
                    {errors?.phone && <p className="text-[10px] text-accent-500 mt-1">{errors.phone}</p>}
                  </div>
                  <div>
                    <label htmlFor="cpf" className="block text-xs font-medium text-foreground-600 mb-1.5">CPF *</label>
                    <input
                      id="cpf"
                      name="cpf"
                      type="text"
                      value={customer.cpf}
                      onChange={(e) => updateField('cpf', formatCpf(e.target.value))}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400 ${
                        errors?.cpf ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                      placeholder="000.000.000-00"
                    />
                    {errors?.cpf && <p className="text-[10px] text-accent-500 mt-1">{errors.cpf}</p>}
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-background-200/70 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                  <p className="text-[10px] text-foreground-400 leading-relaxed">
                    {user
                      ? 'Salve suas informações para agilizar as próximas compras.'
                      : 'Faça login para salvar suas informações.'}
                  </p>
                  <button
                    type="button"
                    onClick={handleSaveContact}
                    disabled={savingContact || !user}
                    className="px-4 py-2 text-xs font-semibold text-background-50 bg-secondary-500 hover:bg-secondary-600 rounded-lg disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    {savingContact ? (
                      <>
                        <span className="w-3.5 h-3.5 flex items-center justify-center animate-spin">
                          <i className="ri-loader-4-line"></i>
                        </span>
                        Salvando...
                      </>
                    ) : (
                      <>
                        <span className="w-3.5 h-3.5 flex items-center justify-center">
                          <i className="ri-save-3-line"></i>
                        </span>
                        Salvar Informações
                      </>
                    )}
                  </button>
                </div>
                {contactMsg && (
                  <div
                    className={`mt-3 px-3 py-2 rounded-lg border text-xs ${
                      contactSaved
                        ? 'bg-primary-50 border-primary-200/60 text-primary-700'
                        : 'bg-accent-50 border-accent-200/60 text-accent-700'
                    }`}
                  >
                    {contactMsg}
                  </div>
                )}
              </div>

              <div className="bg-background-50 border border-background-200/70 rounded-lg p-5 md:p-6">
                <h2 className="font-heading font-semibold text-foreground-900 text-sm mb-4">Endereço de Entrega</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="cep" className="block text-xs font-medium text-foreground-600 mb-1.5">CEP *</label>
                    <input
                      id="cep"
                      name="cep"
                      type="text"
                      value={customer.cep}
                      onChange={(e) => updateField('cep', formatCep(e.target.value))}
                      onBlur={handleCepBlur}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400 ${
                        errors?.cep ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                      placeholder="00000-000"
                    />
                    {errors?.cep && <p className="text-[10px] text-accent-500 mt-1">{errors.cep}</p>}
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="address" className="block text-xs font-medium text-foreground-600 mb-1.5">Endereço *</label>
                    <input
                      id="address"
                      name="address"
                      type="text"
                      value={customer.address}
                      onChange={(e) => updateField('address', e.target.value)}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400 ${
                        errors?.address ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                      placeholder="Rua, Avenida..."
                    />
                    {errors?.address && <p className="text-[10px] text-accent-500 mt-1">{errors.address}</p>}
                  </div>
                  <div>
                    <label htmlFor="number" className="block text-xs font-medium text-foreground-600 mb-1.5">Número *</label>
                    <input
                      id="number"
                      name="number"
                      type="text"
                      value={customer.number}
                      onChange={(e) => updateField('number', e.target.value)}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400 ${
                        errors?.number ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                      placeholder="123"
                    />
                    {errors?.number && <p className="text-[10px] text-accent-500 mt-1">{errors.number}</p>}
                  </div>
                  <div>
                    <label htmlFor="complement" className="block text-xs font-medium text-foreground-600 mb-1.5">Complemento</label>
                    <input
                      id="complement"
                      name="complement"
                      type="text"
                      value={customer.complement}
                      onChange={(e) => updateField('complement', e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400"
                      placeholder="Apto, Bloco..."
                    />
                  </div>
                  <div>
                    <label htmlFor="neighborhood" className="block text-xs font-medium text-foreground-600 mb-1.5">Bairro *</label>
                    <input
                      id="neighborhood"
                      name="neighborhood"
                      type="text"
                      value={customer.neighborhood}
                      onChange={(e) => updateField('neighborhood', e.target.value)}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400 ${
                        errors?.neighborhood ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                      placeholder="Centro"
                    />
                    {errors?.neighborhood && <p className="text-[10px] text-accent-500 mt-1">{errors.neighborhood}</p>}
                  </div>
                  <div>
                    <label htmlFor="city" className="block text-xs font-medium text-foreground-600 mb-1.5">Cidade *</label>
                    <input
                      id="city"
                      name="city"
                      type="text"
                      value={customer.city}
                      onChange={(e) => updateField('city', e.target.value)}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 placeholder:text-foreground-400 ${
                        errors?.city ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                      placeholder="São Paulo"
                    />
                    {errors?.city && <p className="text-[10px] text-accent-500 mt-1">{errors.city}</p>}
                  </div>
                  <div>
                    <label htmlFor="state" className="block text-xs font-medium text-foreground-600 mb-1.5">Estado *</label>
                    <select
                      id="state"
                      name="state"
                      value={customer.state}
                      onChange={(e) => updateField('state', e.target.value)}
                      className={`w-full px-3 py-2.5 text-sm bg-background-50 border rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 ${
                        errors?.state ? 'border-accent-500' : 'border-background-200/70'
                      }`}
                    >
                      <option value="">Selecione...</option>
                      <option value="AC">Acre</option>
                      <option value="AL">Alagoas</option>
                      <option value="AP">Amapá</option>
                      <option value="AM">Amazonas</option>
                      <option value="BA">Bahia</option>
                      <option value="CE">Ceará</option>
                      <option value="DF">Distrito Federal</option>
                      <option value="ES">Espírito Santo</option>
                      <option value="GO">Goiás</option>
                      <option value="MA">Maranhão</option>
                      <option value="MT">Mato Grosso</option>
                      <option value="MS">Mato Grosso do Sul</option>
                      <option value="MG">Minas Gerais</option>
                      <option value="PA">Pará</option>
                      <option value="PB">Paraíba</option>
                      <option value="PR">Paraná</option>
                      <option value="PE">Pernambuco</option>
                      <option value="PI">Piauí</option>
                      <option value="RJ">Rio de Janeiro</option>
                      <option value="RN">Rio Grande do Norte</option>
                      <option value="RS">Rio Grande do Sul</option>
                      <option value="RO">Rondônia</option>
                      <option value="RR">Roraima</option>
                      <option value="SC">Santa Catarina</option>
                      <option value="SP">São Paulo</option>
                      <option value="SE">Sergipe</option>
                      <option value="TO">Tocantins</option>
                    </select>
                    {errors?.state && <p className="text-[10px] text-accent-500 mt-1">{errors.state}</p>}
                  </div>
                </div>
              </div>

              <div className="bg-background-50 border border-background-200/70 rounded-lg p-5 md:p-6">
                <h2 className="font-heading font-semibold text-foreground-900 text-sm mb-4">Forma de Pagamento</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className={`flex items-start gap-3 p-4 rounded-lg border transition-colors cursor-pointer ${paymentMethod === 'manual_pix' ? 'border-primary-400 bg-primary-50' : 'border-background-200/70 bg-background-50 hover:bg-background-100'}`}>
                    <input
                      type="radio"
                      name="payment_method"
                      value="manual_pix"
                      checked={paymentMethod === 'manual_pix'}
                      onChange={() => changePayment('manual_pix')}
                      className="mt-1"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-foreground-900">PIX à vista</span>
                      <span className="block text-xs text-foreground-500 mt-0.5">
                        Pague transferindo para a chave PIX da loja. Confirmação manual.
                      </span>
                    </span>
                  </label>

                  <label className={`flex items-start gap-3 p-4 rounded-lg border transition-colors cursor-pointer ${paymentMethod === 'manual_boleto' ? 'border-primary-400 bg-primary-50' : 'border-background-200/70 bg-background-50 hover:bg-background-100'}`}>
                    <input
                      type="radio"
                      name="payment_method"
                      value="manual_boleto"
                      checked={paymentMethod === 'manual_boleto'}
                      onChange={() => changePayment('manual_boleto')}
                      className="mt-1"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-foreground-900">Boleto parcelado</span>
                      <span className="block text-xs text-foreground-500 mt-0.5">
                        Pagamento via boleto bancário emitido pela loja, com parcelamento.
                      </span>
                    </span>
                  </label>

                  <label className={`flex items-start gap-3 p-4 rounded-lg border transition-colors cursor-pointer ${paymentMethod === 'crediario' ? 'border-primary-400 bg-primary-50' : 'border-background-200/70 bg-background-50 hover:bg-background-100'}`}>
                    <input
                      type="radio"
                      name="payment_method"
                      value="crediario"
                      checked={paymentMethod === 'crediario'}
                      onChange={() => changePayment('crediario')}
                      className="mt-1"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-foreground-900">Venda Parcelada (crediário)</span>
                      <span className="block text-xs text-foreground-500 mt-0.5">
                        Compre agora e pague em parcelas. A loja acompanha cada vencimento no financeiro.
                      </span>
                    </span>
                  </label>

                  {paymentMethod === 'crediario' && (
                    <div className="sm:col-span-2 border border-primary-200/70 bg-primary-50/50 rounded-lg p-4">
                      <label className="block text-xs font-medium text-foreground-700 mb-1.5">Condição de parcelamento *</label>
                      {crediarioLoading ? (
                        <div className="flex items-center gap-2 text-sm text-foreground-500 py-2">
                          <span className="w-4 h-4 border-2 border-primary-500 border-t-transparent rounded-full animate-spin"></span>
                          Carregando condições...
                        </div>
                      ) : crediarioConditions.length === 0 ? (
                        <p className="text-xs text-accent-600 py-1">Nenhuma condição de parcelamento disponível no momento. Escolha outra forma de pagamento.</p>
                      ) : (
                        <>
                          <select
                            value={crediarioCondition ?? ''}
                            onChange={(e) => setCrediarioCondition(e.target.value ? Number(e.target.value) : null)}
                            className="w-full px-3 py-2.5 text-sm bg-background-50 border border-background-200/70 rounded-lg focus:outline-none focus:border-primary-400 text-foreground-900 cursor-pointer"
                          >
                            {crediarioConditions.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} — {c.installments}x {c.interest_rate > 0 ? `(juros ${c.interest_rate}% a.m.)` : '(sem juros)'}
                              </option>
                            ))}
                          </select>
                          {crediarioPreview.length > 0 && (
                            <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {crediarioPreview.map((v, i) => (
                                <div key={i} className="bg-background-50 border border-background-200/60 rounded-md px-3 py-2">
                                  <p className="text-[10px] text-foreground-400">Parcela {i + 1}</p>
                                  <p className="text-sm font-semibold text-foreground-800 whitespace-nowrap">R$ {v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
                                </div>
                              ))}
                            </div>
                          )}
                          <p className="text-[10px] text-foreground-500 mt-2">
                            As parcelas serão geradas no financeiro da loja (Contas a Receber) para acompanhamento.
                          </p>
                        </>
                      )}
                    </div>
                  )}

                  <label className={`flex items-start gap-3 p-4 rounded-lg border transition-colors cursor-pointer ${paymentMethod === 'stripe_card' ? 'border-primary-400 bg-primary-50' : 'border-background-200/70 bg-background-50 hover:bg-background-100'}`}>
                    <input
                      type="radio"
                      name="payment_method"
                      value="stripe_card"
                      checked={paymentMethod === 'stripe_card'}
                      onChange={() => changePayment('stripe_card')}
                      className="mt-1"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-foreground-900">Cartão de Crédito</span>
                      <span className="block text-xs text-foreground-500 mt-0.5">
                        Em até 12x, processado com segurança pela Stripe.
                      </span>
                    </span>
                  </label>

                  <label className={`flex items-start gap-3 p-4 rounded-lg border transition-colors cursor-pointer ${paymentMethod === 'stripe_pix' ? 'border-primary-400 bg-primary-50' : 'border-background-200/70 bg-background-50 hover:bg-background-100'}`}>
                    <input
                      type="radio"
                      name="payment_method"
                      value="stripe_pix"
                      checked={paymentMethod === 'stripe_pix'}
                      onChange={() => changePayment('stripe_pix')}
                      className="mt-1"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-foreground-900">PIX (Stripe)</span>
                      <span className="block text-xs text-foreground-500 mt-0.5">
                        Confirmação imediata, processado pela Stripe.
                      </span>
                    </span>
                  </label>
                </div>

                <div className="mt-4 flex items-start gap-3 p-4 bg-secondary-100/70 rounded-lg border border-secondary-200/70">
                  <span className="w-8 h-8 flex items-center justify-center flex-shrink-0 rounded-full bg-secondary-200/80">
                    <i className={`${paymentMethod === 'manual_pix' || paymentMethod === 'manual_boleto' ? 'ri-bank-line' : 'ri-secure-payment-line'} text-secondary-700`}></i>
                  </span>
                  <p className="text-xs text-foreground-600 leading-relaxed">
                    {paymentMethod === 'crediario' ? (
                      <>
                        Seu pedido fica registrado como <strong className="text-foreground-900">venda parcelada</strong> e as{' '}
                        <strong className="text-foreground-900">parcelas a receber</strong> são geradas automaticamente no financeiro.{' '}
                        Acompanhe cada vencimento em <strong className="text-foreground-900">Admin → Financeiro → A Receber</strong>.
                      </>
                    ) : paymentMethod === 'manual_pix' || paymentMethod === 'manual_boleto' ? (
                      <>
                        Seu pedido fica como <strong className="text-foreground-900">Pagamento Pendente</strong> e os{' '}
                        <strong className="text-foreground-900">dados de pagamento</strong> aparecem na próxima tela.{' '}
                        Assim que identificarmos a confirmação, o pedido é atualizado para{' '}
                        <strong className="text-foreground-900">Pago</strong>.
                      </>
                    ) : (
                      <>
                        Você será redirecionado para a página segura da Stripe para concluir o pagamento.
                      </>
                    )}
                  </p>
                </div>
              </div>
            </div>

            <div className="lg:w-80 flex-shrink-0">
              <div className="bg-background-50 border border-background-200/70 rounded-lg p-5 sticky top-24">
                <h3 className="font-heading font-semibold text-foreground-900 text-sm mb-4">Resumo do Pedido</h3>

                <div className="space-y-3 mb-4 max-h-64 overflow-y-auto">
                  {items.map((item) => (
                    <div key={item.motorcycle.id} className="flex gap-3" data-product-shop>
                      <div className="w-12 h-12 rounded-md overflow-hidden flex-shrink-0 bg-background-100">
                        <img
                          src={item.motorcycle.image}
                          alt={item.motorcycle.name}
                          className="w-full h-full object-cover object-top"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-foreground-800 truncate">{item.motorcycle.name}</p>
                        <p className="text-[10px] text-foreground-400">Qtd: {item.quantity}</p>
                        <p className="text-xs font-semibold text-foreground-700 whitespace-nowrap">
                          R$ {formatPrice((item.motorcycle.price * item.quantity))}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="border-t border-background-200/70 pt-3 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-xs text-foreground-500">Subtotal ({totalItems} itens)</span>
                    <span className="text-xs font-semibold text-foreground-800">
                      R$ {formatPrice(subtotal)}
                    </span>
                  </div>
                  <div>
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-xs text-foreground-500">Frete</span>
                      <span className={`text-xs font-semibold ${selectedShipping ? 'text-foreground-800' : 'text-foreground-400'}`}>
                        {selectedShipping
                          ? `R$ ${selectedShipping.price.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
                          : '—'}
                      </span>
                    </div>
                    <ShippingOptions
                      options={shippingOptions}
                      selected={selectedShipping}
                      loading={shippingLoading}
                      error={shippingError}
                      warning={shippingWarning}
                      onSelect={setSelectedShipping}
                    />
                  </div>
                </div>

                <div className="border-t border-background-200/70 pt-3 mt-3 mb-5">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-heading font-bold text-foreground-900">Total</span>
                    <span className="text-lg font-heading font-bold text-foreground-900 whitespace-nowrap">
                      R$ {formatPrice(total)}
                    </span>
                  </div>
                </div>

                <input
                  type="text"
                  name="phone_alt"
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  readOnly
                  className="absolute opacity-0 pointer-events-none"
                  style={{ position: 'absolute', left: '-9999px', top: '-9999px' }}
                />

                {formError && (
                  <div className="bg-accent-50 border border-accent-200 rounded-lg p-3 mb-4">
                    <p className="text-xs text-accent-700">{formError}</p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full px-5 py-3 bg-primary-500 text-background-50 text-sm font-semibold rounded-lg hover:bg-primary-600 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <>
                      <span className="w-4 h-4 flex items-center justify-center animate-spin">
                        <i className="ri-loader-4-line"></i>
                      </span>
                      Redirecionando...
                    </>
                  ) : (
                    <>
                      <span className="w-4 h-4 flex items-center justify-center">
                        <i className="ri-secure-payment-line"></i>
                      </span>
                      Ir para Pagamento
                    </>
                  )}
                </button>

                <p className="text-[10px] text-foreground-400 text-center mt-3">
                  PIX à vista, Boleto parcelado, Cartão de Crédito ou Venda Parcelada (crediário). Pagamentos processados com segurança.
                </p>
              </div>
            </div>
          </form>
        </div>
      </main>

      <Footer />
    </div>
  );
}