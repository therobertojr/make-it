/**
 * src/lib/tema.ts — sistema de temas do Make It! (Material Design 3).
 *
 * Referência: Material Design 3 / Material You (m3.material.io).
 * O tema é só variáveis CSS (`src/styles.css`): papéis de cor
 * Material (`--primary`, `--surface`, `--error`, …), escala de
 * tipografia, formas e elevação. A app nunca escreve cores fixas
 * nos componentes — tudo passa por `var(--...)`.
 *
 * Papéis de cor (M3, esquemas claro/escuro):
 * - primary / on-primary / primary-container / on-primary-container
 * - secondary / tertiary (e respetivos containers)
 * - surface / surface-variant / surface-container* / on-surface /
 *   on-surface-variant
 * - outline / outline-variant
 * - error / on-error / error-container / on-error-container
 * - no-ar: papel próprio do playout (vermelho "no ar" / erro, estudo
 *   visual §3.1) — por defeito é igual a `error`; o vermelho é
 *   reservado a "no ar"/erro e o verde a "ok/próximo", nunca como
 *   cor decorativa.
 *
 * Cor de semente: azul #2563EB (não o roxo #6750A4 do M3 de base).
 * O M3 permite qualquer cor de semente; o azul foi escolhido pelo
 * estudo visual §3.1 (acento funcional único) e para não haver
 * "roxo/azul neon em tudo".
 *
 * Temas embutidos: Claro (padrão), Escuro, Estúdio e Alto contraste.
 * Personalização: o operador escolhe os PAPÉIS Material (primária,
 * secundária, terciária, superfície, variante de superfície, texto
 * sobre a superfície, erro/"no ar") — não cores avulsas sem nome.
 * Os containers e os "on-*" derivam-se dos papéis (ver
 * `temaPersonalizado`); cada mudança aplica-se logo
 * (pré-visualização imediata) e "Repor padrões" volta ao Claro.
 *
 * Persistência: só `localStorage` (chave `make-it:tema`). Não há
 * backend de configuração neste app — o tema é por operador e por
 * máquina, guardado no WebView do Tauri (ou no navegador, em
 * `npm run dev:web`). O `main.tsx` aplica o tema guardado antes do
 * primeiro render, para não haver flash do tema errado.
 *
 * Tokens documentados para a suíte em `docs/TEMA.md`. O Play It!
 * ainda não tem `tema.ts` próprio (08/12/2026); quando o tiver, os
 * nomes dos papéis e o formato guardado (`{ id, personalizado? }`)
 * foram desenhados para serem os mesmos.
 */

/** Os papéis Material que o operador pode personalizar. */
export interface CoresPersonalizadas {
  /** Papel `primary` — seleção, foco, botões preenchidos. */
  primaria: string;
  /** Papel `secondary` — elementos secundários. */
  secundaria: string;
  /** Papel `tertiary` — destaques terciários (ex.: temperatura). */
  terciaria: string;
  /** Papel `surface` — fundo da aplicação. */
  superficie: string;
  /** Papel `surface-variant` — fundo dos painéis/campos. */
  varianteSuperficie: string;
  /** Papel `on-surface` — texto principal. */
  sobreSuperficie: string;
  /** Papel `error` — erro e "no ar". */
  erro: string;
}

/** Um tema completo: as variáveis CSS que `styles.css` consome. */
export interface Tema {
  id: string;
  nome: string;
  /** Descrição curta, mostrada no seletor. */
  descricao: string;
  /** true = tema claro (color-scheme light nos controlos nativos). */
  claro: boolean;
  /** Variáveis CSS (sem o prefixo `--`). */
  cores: Record<string, string>;
}

// ─── Utilitários de cor (para derivar containers e "on-*") ──────────

function hexParaRgb(hex: string): [number, number, number] {
  const limpo = hex.replace("#", "");
  const v = Number.parseInt(limpo.length === 3 ? limpo.split("").map((c) => c + c).join("") : limpo, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function rgbParaHex(r: number, g: number, b: number): string {
  const p = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
  return `#${p(r)}${p(g)}${p(b)}`;
}

/** Mistura duas cores: t=0 devolve `a`, t=1 devolve `b`. */
export function misturar(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexParaRgb(a);
  const [r2, g2, b2] = hexParaRgb(b);
  return rgbParaHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/** Luminância relativa (WCAG) de uma cor, 0–1. */
export function luminancia(hex: string): number {
  const canal = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = hexParaRgb(hex);
  return 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(b);
}

/** Preto ou branco — o que tiver mais contraste sobre `fundo`. */
export function corSobre(fundo: string): string {
  const l = luminancia(fundo);
  const contrasteBranco = 1.05 / (l + 0.05);
  const contrastePreto = (l + 0.05) / 0.05;
  return contrasteBranco > contrastePreto ? "#FFFFFF" : "#000000";
}

// ─── Cores por tipo de pasta/item (estudo visual §3.4) ───────────────
// Faixa lateral de 4 px + chip de texto, nunca a linha inteira
// saturada. O texto da linha fica sempre escuro (ou claro no escuro).

const CORES_TIPO_CLARO: Record<string, string> = {
  "cor-musica": "#D97706",
  "cor-comercial": "#15803D",
  "cor-vinheta": "#2563EB",
  "cor-trilha": "#EA580C",
  "cor-locucao": "#0D9488",
  "cor-hora": "#475569",
  "cor-temperatura": "#0891B2",
  "cor-texto": "#7C3AED",
  "cor-pausa": "#6B7280",
  "cor-comando": "#6B7280",
};

const CORES_TIPO_ESCURO: Record<string, string> = {
  "cor-musica": "#F59E0B",
  "cor-comercial": "#4ADE80",
  "cor-vinheta": "#60A5FA",
  "cor-trilha": "#FB923C",
  "cor-locucao": "#2DD4BF",
  "cor-hora": "#94A3B8",
  "cor-temperatura": "#22D3EE",
  "cor-texto": "#A78BFA",
  "cor-pausa": "#9CA3AF",
  "cor-comando": "#9CA3AF",
};

/** Aliases antigos (`--bg`, `--texto`, …) para o CSS existente. */
function aliases(cores: Record<string, string>): Record<string, string> {
  return {
    bg: cores.surface,
    "bg-elevado": cores["surface-container-low"],
    "bg-campo": cores["surface-container-low"],
    "fundo-codigo": cores["surface-container"],
    borda: cores["outline-variant"],
    texto: cores["on-surface"],
    "texto-secundario": cores["on-surface-variant"],
    "texto-desabilitado": misturar(cores["on-surface"], cores.surface, 0.55),
    acento: cores.primary,
    "acento-texto": cores["on-primary"],
    "no-ar": cores.error,
    verde: cores["cor-comercial"] ?? "#15803D",
    vermelho: cores.error,
    laranja: cores["cor-trilha"] ?? "#EA580C",
    azul: cores.primary,
  };
}

/** Tema Claro — o padrão (M3 esquema claro; estudo visual §3.1). */
export const TEMA_CLARO: Tema = {
  id: "claro",
  nome: "Claro",
  descricao: "Padrão — fundo claro, como os programas de automação clássicos.",
  claro: true,
  cores: {
    primary: "#2563EB",
    "on-primary": "#FFFFFF",
    "primary-container": "#D9E6FF",
    "on-primary-container": "#0A2E6E",
    secondary: "#52606D",
    "on-secondary": "#FFFFFF",
    "secondary-container": "#D4E3EE",
    "on-secondary-container": "#0E2A3A",
    tertiary: "#0D7A6E",
    "on-tertiary": "#FFFFFF",
    "tertiary-container": "#BFE9E2",
    "on-tertiary-container": "#00201C",
    surface: "#F2F3F5",
    "surface-variant": "#E4E7EB",
    "on-surface": "#1A1D21",
    "on-surface-variant": "#5A636C",
    "surface-container-lowest": "#FFFFFF",
    "surface-container-low": "#FFFFFF",
    "surface-container": "#EFF1F3",
    "surface-container-high": "#E9ECEF",
    "surface-container-highest": "#E2E5E9",
    outline: "#D9DEE3",
    "outline-variant": "#E4E7EB",
    error: "#DC2626",
    "on-error": "#FFFFFF",
    "error-container": "#FDECEA",
    "on-error-container": "#7A0C0C",
    ...CORES_TIPO_CLARO,
  },
};
Object.assign(TEMA_CLARO.cores, aliases(TEMA_CLARO.cores));

/** Tema Escuro — opção por operador, nunca o padrão (M3 esquema escuro). */
export const TEMA_ESCURO: Tema = {
  id: "escuro",
  nome: "Escuro",
  descricao: "Fundo escuro, para estúdios com pouca luz.",
  claro: false,
  cores: {
    primary: "#8AB4FF",
    "on-primary": "#00358F",
    "primary-container": "#00458F",
    "on-primary-container": "#D9E6FF",
    secondary: "#A9C7D8",
    "on-secondary": "#0B3445",
    "secondary-container": "#2C4A5A",
    "on-secondary-container": "#D4E3EE",
    tertiary: "#6FD3C4",
    "on-tertiary": "#003731",
    "tertiary-container": "#00504A",
    "on-tertiary-container": "#BFE9E2",
    surface: "#121417",
    "surface-variant": "#22262B",
    "on-surface": "#E8EAED",
    "on-surface-variant": "#A8B0B8",
    "surface-container-lowest": "#0C0E10",
    "surface-container-low": "#1A1D21",
    "surface-container": "#22262B",
    "surface-container-high": "#2A2F34",
    "surface-container-highest": "#343A41",
    outline: "#343A41",
    "outline-variant": "#2A2F34",
    error: "#FFB4AB",
    "on-error": "#690005",
    "error-container": "#93000A",
    "on-error-container": "#FFDAD6",
    ...CORES_TIPO_ESCURO,
  },
};
Object.assign(TEMA_ESCURO.cores, aliases(TEMA_ESCURO.cores));
// No escuro, o "no ar" mantém-se vermelho vivo (estudo §3.1), não o rosa do M3.
TEMA_ESCURO.cores["no-ar"] = "#E5484D";
TEMA_ESCURO.cores.vermelho = "#E5484D";

/** Tema Estúdio — escuro quente, com primária âmbar (o "amarelo no ar" clássico). */
export const TEMA_ESTUDIO: Tema = {
  id: "estudio",
  nome: "Estúdio",
  descricao: "Escuro quente, de estúdio — acento âmbar.",
  claro: false,
  cores: {
    primary: "#F2B705",
    "on-primary": "#1A1A1A",
    "primary-container": "#5C4300",
    "on-primary-container": "#FFE08A",
    secondary: "#C9A86A",
    "on-secondary": "#2A1F00",
    "secondary-container": "#4A3A14",
    "on-secondary-container": "#F0DFB2",
    tertiary: "#8FBF9F",
    "on-tertiary": "#0A2E1B",
    "tertiary-container": "#1E4A2E",
    "on-tertiary-container": "#CDEED6",
    surface: "#191614",
    "surface-variant": "#2A251F",
    "on-surface": "#EDE6DA",
    "on-surface-variant": "#B0A696",
    "surface-container-lowest": "#100E0C",
    "surface-container-low": "#211D19",
    "surface-container": "#2A251F",
    "surface-container-high": "#332D24",
    "surface-container-highest": "#3D352C",
    outline: "#3D352C",
    "outline-variant": "#2A251F",
    error: "#FFB4AB",
    "on-error": "#690005",
    "error-container": "#93000A",
    "on-error-container": "#FFDAD6",
    ...CORES_TIPO_ESCURO,
  },
};
Object.assign(TEMA_ESTUDIO.cores, aliases(TEMA_ESTUDIO.cores));
TEMA_ESTUDIO.cores["no-ar"] = "#EF5350";
TEMA_ESTUDIO.cores.vermelho = "#EF5350";

/** Tema Alto contraste — preto sobre branco, bordas pretas, para monitores fracos. */
export const TEMA_ALTO_CONTRASTE: Tema = {
  id: "alto-contraste",
  nome: "Alto contraste",
  descricao: "Preto sobre branco, máximo contraste.",
  claro: true,
  cores: {
    primary: "#0038FF",
    "on-primary": "#FFFFFF",
    "primary-container": "#DCE6FF",
    "on-primary-container": "#001A66",
    secondary: "#1A1A1A",
    "on-secondary": "#FFFFFF",
    "secondary-container": "#E2E2E2",
    "on-secondary-container": "#000000",
    tertiary: "#005F56",
    "on-tertiary": "#FFFFFF",
    "tertiary-container": "#C8E6E0",
    "on-tertiary-container": "#00201C",
    surface: "#FFFFFF",
    "surface-variant": "#F2F2F2",
    "on-surface": "#000000",
    "on-surface-variant": "#1A1A1A",
    "surface-container-lowest": "#FFFFFF",
    "surface-container-low": "#FFFFFF",
    "surface-container": "#F2F2F2",
    "surface-container-high": "#E8E8E8",
    "surface-container-highest": "#DEDEDE",
    outline: "#000000",
    "outline-variant": "#595959",
    error: "#C80000",
    "on-error": "#FFFFFF",
    "error-container": "#FFDAD6",
    "on-error-container": "#410002",
    ...CORES_TIPO_CLARO,
  },
};
Object.assign(TEMA_ALTO_CONTRASTE.cores, aliases(TEMA_ALTO_CONTRASTE.cores));

export const TEMAS_EMBUTIDOS: Tema[] = [TEMA_CLARO, TEMA_ESCURO, TEMA_ESTUDIO, TEMA_ALTO_CONTRASTE];

export const TEMA_PADRAO: Tema = TEMA_CLARO;

export const ID_TEMA_PERSONALIZADO = "personalizado";

/** O que fica guardado em `localStorage` (chave `make-it:tema`). */
export interface TemaGuardado {
  /** id de um tema embutido, ou "personalizado". */
  id: string;
  /** Só quando id = "personalizado": os papéis escolhidos. */
  personalizado?: CoresPersonalizadas;
}

const CHAVE_ARMAZENAMENTO = "make-it:tema";

/**
 * Constrói o tema personalizado a partir dos papéis escolhidos.
 * Os containers derivam-se do papel + superfície (tinta a 15%) e os
 * "on-*" escolhem-se por contraste (preto ou branco) — a mesma
 * lógica do Material You a partir de uma cor de semente.
 */
export function temaPersonalizado(cores: CoresPersonalizadas): Tema {
  const escuro = luminancia(cores.superficie) < 0.4;
  const tipos = escuro ? CORES_TIPO_ESCURO : CORES_TIPO_CLARO;
  const c: Record<string, string> = {
    primary: cores.primaria,
    "on-primary": corSobre(cores.primaria),
    "primary-container": misturar(cores.primaria, cores.superficie, 0.85),
    "on-primary-container": misturar(cores.primaria, "#000000", 0.45),
    secondary: cores.secundaria,
    "on-secondary": corSobre(cores.secundaria),
    "secondary-container": misturar(cores.secundaria, cores.superficie, 0.85),
    "on-secondary-container": misturar(cores.secundaria, "#000000", 0.45),
    tertiary: cores.terciaria,
    "on-tertiary": corSobre(cores.terciaria),
    "tertiary-container": misturar(cores.terciaria, cores.superficie, 0.85),
    "on-tertiary-container": misturar(cores.terciaria, "#000000", 0.45),
    surface: cores.superficie,
    "surface-variant": cores.varianteSuperficie,
    "on-surface": cores.sobreSuperficie,
    "on-surface-variant": misturar(cores.sobreSuperficie, cores.superficie, 0.35),
    "surface-container-lowest": misturar(cores.superficie, cores.sobreSuperficie, 0.02),
    "surface-container-low": misturar(cores.superficie, cores.sobreSuperficie, 0.04),
    "surface-container": misturar(cores.superficie, cores.sobreSuperficie, 0.08),
    "surface-container-high": misturar(cores.superficie, cores.sobreSuperficie, 0.12),
    "surface-container-highest": misturar(cores.superficie, cores.sobreSuperficie, 0.16),
    outline: misturar(cores.sobreSuperficie, cores.superficie, 0.55),
    "outline-variant": misturar(cores.sobreSuperficie, cores.superficie, 0.8),
    error: cores.erro,
    "on-error": corSobre(cores.erro),
    "error-container": misturar(cores.erro, cores.superficie, 0.85),
    "on-error-container": misturar(cores.erro, "#000000", 0.45),
    ...tipos,
  };
  Object.assign(c, aliases(c));
  return {
    id: ID_TEMA_PERSONALIZADO,
    nome: "Personalizado",
    descricao: "Papéis Material escolhidos pelo operador.",
    claro: !escuro,
    cores: c,
  };
}

/** Os papéis atuais de um tema (para encher os seletores de cor). */
export function coresPersonalizadasDe(tema: Tema): CoresPersonalizadas {
  return {
    primaria: tema.cores.primary,
    secundaria: tema.cores.secondary,
    terciaria: tema.cores.tertiary,
    superficie: tema.cores.surface,
    varianteSuperficie: tema.cores["surface-variant"],
    sobreSuperficie: tema.cores["on-surface"],
    erro: tema.cores.error,
  };
}

/** Lê o tema guardado; sem nada guardado (ou guardado inválido), devolve o Claro. */
export function carregarTema(): Tema {
  try {
    const guardado = window.localStorage.getItem(CHAVE_ARMAZENAMENTO);
    if (!guardado) return TEMA_PADRAO;
    const lido = JSON.parse(guardado) as TemaGuardado;
    if (lido.id === ID_TEMA_PERSONALIZADO && lido.personalizado) {
      return temaPersonalizado(lido.personalizado);
    }
    return TEMAS_EMBUTIDOS.find((t) => t.id === lido.id) ?? TEMA_PADRAO;
  } catch {
    return TEMA_PADRAO;
  }
}

/** Guarda o tema ativo em `localStorage`. */
export function guardarTema(tema: Tema, personalizado?: CoresPersonalizadas): void {
  try {
    const aGuardar: TemaGuardado =
      tema.id === ID_TEMA_PERSONALIZADO
        ? { id: ID_TEMA_PERSONALIZADO, personalizado: personalizado ?? coresPersonalizadasDe(tema) }
        : { id: tema.id };
    window.localStorage.setItem(CHAVE_ARMAZENAMENTO, JSON.stringify(aGuardar));
  } catch {
    // Sem armazenamento local: o tema vive só nesta sessão.
  }
}

/** Aplica um tema: escreve as variáveis CSS na raiz do documento. */
export function aplicarTema(tema: Tema): void {
  const raiz = document.documentElement;
  raiz.setAttribute("data-tema", tema.id);
  raiz.style.colorScheme = tema.claro ? "light" : "dark";
  for (const [nome, valor] of Object.entries(tema.cores)) {
    raiz.style.setProperty(`--${nome}`, valor);
  }
}
