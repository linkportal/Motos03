import { API_BASE_MOTOS, garantirPasseDesenvolvimento, headersAcessoAdmin } from '@/lib/acessoDesenvolvimento';
import { headersSessaoUsuario } from '@/lib/sessaoUsuario';

/**
 * Cliente de dados do Motos03 sobre a API Neon (Worker `motos03`).
 *
 * Substitui o uso direto do Supabase nas telas antigas, com a mesma
 * forma de chamada que elas já usavam:
 *   apiNeon.from('tabela').select('*').eq('store_code', brand).order('name')
 *   apiNeon.from('tabela').insert({...}).select('id').single()
 *   apiNeon.from('settings').upsert({...}, { onConflict: 'key' })
 *   apiNeon.functions.invoke('admin-finance', { body: { action: 'list' } })
 *
 * Por baixo: POST /api/dados/:tabela e POST /api/invoke/:funcao.
 * Credenciais que vão junto: passe de desenvolvimento/token Admin da
 * sessão (headersAcessoAdmin) e a sessão do login atual
 * (headersSessaoUsuario) — a API decide o que cada um pode ler/gravar.
 * Erro nunca lança: volta { data: null, error: { message } }, igual
 * ao cliente antigo, para as telas tratarem do mesmo jeito.
 */

export interface ErroApiNeon {
  message: string;
  status?: number;
  details?: string;
}

export interface ResultadoApiNeon<T = any> {
  data: T;
  error: ErroApiNeon | null;
  count?: number | null;
}

async function chamarApi(
  caminho: string,
  corpo: Record<string, unknown>,
): Promise<{ dados: any; erro: ErroApiNeon | null; status: number }> {
  try {
    await garantirPasseDesenvolvimento();
    const sessao = await headersSessaoUsuario();
    const r = await fetch(API_BASE_MOTOS + caminho, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headersAcessoAdmin(),
        ...sessao,
      },
      body: JSON.stringify(corpo),
    });
    const dados = await r.json().catch(() => null);
    if (!r.ok) {
      const msg =
        (dados && (dados.erro || dados.error)) ||
        `API Motos03 HTTP ${r.status}`;
      return { dados: null, erro: { message: String(msg), status: r.status }, status: r.status };
    }
    return { dados, erro: null, status: r.status };
  } catch (e) {
    return {
      dados: null,
      erro: {
        message:
          'Não consegui falar com a API do Motos03 (' + API_BASE_MOTOS + '): ' +
          (e instanceof Error ? e.message : String(e)),
      },
      status: 0,
    };
  }
}

interface Filtro {
  col: string;
  op: string;
  val: unknown;
}

class ConsultaNeon implements PromiseLike<ResultadoApiNeon> {
  private tabela: string;
  private acao: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
  private colunas = '*';
  private querCount = false;
  private head = false;
  private filtros: Filtro[] = [];
  private ordens: { col: string; ascending: boolean }[] = [];
  private limite?: number;
  private payload?: unknown;
  private conflito?: string;
  private unico: 'single' | 'maybeSingle' | null = null;

  constructor(tabela: string) {
    this.tabela = tabela;
  }

  select(colunas = '*', opcoes?: { count?: string; head?: boolean }) {
    if (this.acao === 'select') {
      this.colunas = colunas;
      if (opcoes?.count) this.querCount = true;
      if (opcoes?.head) this.head = true;
    }
    // insert/update/delete(...).select('id') só pede a linha de volta,
    // que a API já devolve sempre.
    return this;
  }

  insert(dados: unknown) {
    this.acao = 'insert';
    this.payload = dados;
    return this;
  }

  update(dados: unknown) {
    this.acao = 'update';
    this.payload = dados;
    return this;
  }

  delete() {
    this.acao = 'delete';
    return this;
  }

  upsert(dados: unknown, opcoes?: { onConflict?: string }) {
    this.acao = 'upsert';
    this.payload = dados;
    this.conflito = opcoes?.onConflict;
    return this;
  }

  eq(col: string, val: unknown) { this.filtros.push({ col, op: 'eq', val }); return this; }
  neq(col: string, val: unknown) { this.filtros.push({ col, op: 'neq', val }); return this; }
  gt(col: string, val: unknown) { this.filtros.push({ col, op: 'gt', val }); return this; }
  gte(col: string, val: unknown) { this.filtros.push({ col, op: 'gte', val }); return this; }
  lt(col: string, val: unknown) { this.filtros.push({ col, op: 'lt', val }); return this; }
  lte(col: string, val: unknown) { this.filtros.push({ col, op: 'lte', val }); return this; }
  in(col: string, val: unknown[]) { this.filtros.push({ col, op: 'in', val }); return this; }
  ilike(col: string, val: string) { this.filtros.push({ col, op: 'ilike', val }); return this; }
  like(col: string, val: string) { this.filtros.push({ col, op: 'like', val }); return this; }
  is(col: string, val: unknown) { this.filtros.push({ col, op: 'is', val }); return this; }

  order(col: string, opcoes?: { ascending?: boolean }) {
    this.ordens.push({ col, ascending: opcoes?.ascending !== false });
    return this;
  }

  limit(n: number) {
    this.limite = n;
    return this;
  }

  single() {
    this.unico = 'single';
    return this;
  }

  maybeSingle() {
    this.unico = 'maybeSingle';
    return this;
  }

  private async executar(): Promise<ResultadoApiNeon> {
    const corpo: Record<string, unknown> = { acao: this.acao };
    if (this.acao === 'select') {
      corpo.columns = this.colunas;
      corpo.filtros = this.filtros;
      if (this.ordens.length) corpo.ordens = this.ordens;
      if (this.limite) corpo.limit = this.limite;
      if (this.querCount) corpo.count = true;
      if (this.head) corpo.head = true;
    } else if (this.acao === 'insert' || this.acao === 'upsert') {
      corpo.dados = this.payload;
      if (this.conflito) corpo.conflito = this.conflito;
    } else {
      // update/delete: filtros viram match (igualdade)
      corpo.dados = this.payload;
      const match: Record<string, unknown> = {};
      for (const f of this.filtros) if (f.op === 'eq') match[f.col] = f.val;
      corpo.match = match;
    }
    const { dados, erro } = await chamarApi('/api/dados/' + this.tabela, corpo);
    if (erro) return { data: null, error: erro, count: null };
    if (this.querCount || this.head) {
      const rows = dados && Array.isArray(dados.rows) ? dados.rows : [];
      return {
        data: this.head ? null : rows,
        error: null,
        count: dados && typeof dados.count === 'number' ? dados.count : rows.length,
      };
    }
    const linhas = Array.isArray(dados) ? dados : dados == null ? [] : [dados];
    if (this.unico) {
      if (!linhas.length) {
        return this.unico === 'maybeSingle'
          ? { data: null, error: null }
          : { data: null, error: { message: 'Registro não encontrado.' } };
      }
      return { data: linhas[0], error: null };
    }
    // insert/update/delete sem .select() no cliente antigo devolvia
    // data null; as telas que usam a linha chamam .select().single().
    if (this.acao !== 'select') return { data: linhas, error: null };
    return { data: linhas, error: null };
  }

  then<TResult1 = ResultadoApiNeon, TResult2 = never>(
    onfulfilled?: ((value: ResultadoApiNeon) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.executar().then(onfulfilled, onrejected);
  }
}

export const apiNeon = {
  from(tabela: string) {
    return new ConsultaNeon(tabela);
  },
  functions: {
    async invoke(
      nome: string,
      opcoes?: { body?: Record<string, unknown> },
    ): Promise<ResultadoApiNeon> {
      const { dados, erro } = await chamarApi(
        '/api/invoke/' + nome,
        opcoes?.body || {},
      );
      if (erro) {
        // context.data carrega o corpo do erro, como as telas leem.
        const error = {
          ...erro,
          context: { data: { error: erro.message }, status: erro.status },
        } as ErroApiNeon & { context: unknown };
        return { data: null, error };
      }
      return { data: dados, error: null };
    },
  },
};

export default apiNeon;
