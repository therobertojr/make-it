# TEMA — Sistema de design da suíte (Material Design 3)

> Referência: **Material Design 3 / Material You** — <https://m3.material.io>
> (cores, tipografia, forma, elevação, componentes e ícones).
> Este documento é a fonte dos tokens para os 3 módulos da suíte
> (Play It!, Make It!, Record It!): quem implementar o tema noutro
> módulo copia estes papéis, esta escala e estas formas — a suíte
> tem de parecer uma só família.
>
> "Pele" Material sobre a lógica de playout do estudo visual
> (`research_notes/visuais-automacao-radio-20261208-2015/report.md`,
> §3): superfícies claras, divisores de 1 px, densidade compacta,
> o vermelho só para "no ar"/erro e o verde só para "ok/próximo".
> Nada de gradientes chamativos, nada de roxo/azul neon em tudo,
> nada de cards flutuantes com sombra exagerada.

## 1. Papéis de cor (M3 color roles)

Os componentes nunca usam cores fixas — usam papéis. Os papéis
vivem como variáveis CSS (`--primary`, `--surface`, …) e o tema
ativo escreve-as na raiz do documento (`src/lib/tema.ts`,
`aplicarTema`). Mudar de tema = trocar os valores dos papéis.

### 1.1 Cor de semente

**Azul `#2563EB`** — não o roxo `#6750A4` do M3 de base. O M3
permite qualquer cor de semente; o azul foi escolhido pelo estudo
visual (§3.1: acento funcional único, só para seleção/foco) e
para o visual não parecer "roxo de IA".

### 1.2 Esquema claro (padrão) e esquema escuro

| Papel | Claro | Escuro | Notas |
|---|---|---|---|
| `primary` | `#2563EB` | `#8AB4FF` | Seleção, foco, botões filled |
| `on-primary` | `#FFFFFF` | `#00358F` | Texto sobre `primary` |
| `primary-container` | `#D9E6FF` | `#00458F` | Fundos tónicos |
| `on-primary-container` | `#0A2E6E` | `#D9E6FF` | Texto sobre o container |
| `secondary` | `#52606D` | `#A9C7D8` | Elementos secundários |
| `on-secondary` | `#FFFFFF` | `#0B3445` | |
| `secondary-container` | `#D4E3EE` | `#2C4A5A` | Botões tonal |
| `on-secondary-container` | `#0E2A3A` | `#D4E3EE` | |
| `tertiary` | `#0D7A6E` | `#6FD3C4` | Destaques terciários |
| `on-tertiary` | `#FFFFFF` | `#003731` | |
| `tertiary-container` | `#BFE9E2` | `#00504A` | |
| `on-tertiary-container` | `#00201C` | `#BFE9E2` | |
| `surface` | `#F2F3F5` | `#121417` | Fundo da app |
| `surface-variant` | `#E4E7EB` | `#22262B` | Campos, trilhos |
| `on-surface` | `#1A1D21` | `#E8EAED` | Texto principal |
| `on-surface-variant` | `#5A636C` | `#A8B0B8` | Texto secundário |
| `surface-container-lowest` | `#FFFFFF` | `#0C0E10` | |
| `surface-container-low` | `#FFFFFF` | `#1A1D21` | Painéis e campos |
| `surface-container` | `#EFF1F3` | `#22262B` | Código, hover |
| `surface-container-high` | `#E9ECEF` | `#2A2F34` | |
| `surface-container-highest` | `#E2E5E9` | `#343A41` | |
| `outline` | `#D9DEE3` | `#343A41` | Bordas de botões/campos |
| `outline-variant` | `#E4E7EB` | `#2A2F34` | Divisores, bordas de cards |
| `error` | `#DC2626` | `#FFB4AB` | Erro |
| `on-error` | `#FFFFFF` | `#690005` | |
| `error-container` | `#FDECEA` | `#93000A` | Fundo de erro |
| `on-error-container` | `#7A0C0C` | `#FFDAD6` | Texto sobre o fundo de erro |

### 1.3 Papel próprio: `no-ar`

O playout precisa de um vermelho "no ar" que **não** é o rosa
`#FFB4AB` do M3 escuro: no escuro, `--no-ar` é `#E5484D`
(Estúdio: `#EF5350`); no claro é igual a `error` (`#DC2626`).
Regra: vermelho só para "no ar"/erro, verde só para "ok/próximo".

### 1.4 Cores por tipo (estudo §3.4)

Faixa lateral de 4 px + chip de texto — nunca a linha inteira
saturada; o tipo repete-se sempre em texto (daltonismo). O texto
da linha fica escuro no claro e claro no escuro.

| Tipo | Claro | Escuro |
|---|---|---|
| Música | `#D97706` | `#F59E0B` |
| Comercial | `#15803D` | `#4ADE80` |
| Vinheta | `#2563EB` | `#60A5FA` |
| Trilha | `#EA580C` | `#FB923C` |
| Locução | `#0D9488` | `#2DD4BF` |
| Hora certa | `#475569` | `#94A3B8` |
| Temperatura | `#0891B2` | `#22D3EE` |
| Texto ao vivo | `#7C3AED` | `#A78BFA` |
| Pausa / comando | `#6B7280` | `#9CA3AF` |

### 1.5 Temas embutidos

| Tema | Descrição |
|---|---|
| **Claro** (padrão) | Esquema claro acima. O padrão — nunca o escuro. |
| **Escuro** | Esquema escuro acima. Opção por operador. |
| **Estúdio** | Escuro quente (`surface #191614`), primária âmbar `#F2B705` (o "amarelo no ar" clássico). |
| **Alto contraste** | Preto sobre branco, bordas pretas, primária `#0038FF`, erro `#C80000`. |

### 1.6 Personalização (papéis, não cores avulsas)

O operador escolhe 7 papéis no seletor do cabeçalho
(`src/components/SeletorTema.tsx`): `primary`, `secondary`,
`tertiary`, `surface`, `surface-variant`, `on-surface`,
`error` (erro / "no ar"). Os containers derivam-se do papel +
superfície (tinta a 15%) e os "on-*" escolhem-se por contraste
(preto ou branco, o de maior rácio WCAG) — a mesma lógica do
Material You a partir de uma cor de semente
(`src/lib/tema.ts`: `misturar`, `luminancia`, `corSobre`,
`temaPersonalizado`). Cada mudança aplica-se logo; "Repor
padrões" volta ao Claro. Persistência: `localStorage`
(`make-it:tema`, `{ id, personalizado? }`) — sem backend de
configuração neste app.

## 2. Tipografia (M3 type scale)

Fonte de sistema sem serifa (nada de rede: sem Roboto externo).
Números tabulares (`font-variant-numeric: tabular-nums`) em todos
os tempos, relógios e durações.

| Papel M3 | Uso aqui | Tamanho / peso |
|---|---|---|
| `title-large` | `h1` (título da app) | 22 px / 500 |
| `title-medium` | `h2` (título de painel) | 16 px / 500 |
| `title-small` | `h3` (subtítulo) | 14 px / 500 |
| `body-medium` | Texto base | 14 px / 400 |
| `body-small` | Tabelas, dicas | 13 px / 400 |
| `label-large` | Botões | 14 px / 500 |
| `label-small` | Rótulos de painel, cabeçalhos de tabela | 11 px / 500, caixa alta, `letter-spacing: 0.04em` |

## 3. Forma (M3 shape scale)

Uma só escala, em toda a suíte:

| Token | Valor | Uso |
|---|---|---|
| `--raio-xs` (extra-small) | 4 px | Campos de texto, listas densas, código |
| `--raio-s` (small) | 8 px | Botões (o M3 permite personalizar a forma; 8 px mantém a densidade de secretária em vez do pill) |
| `--raio-m` (medium) | 12 px | Cards/painéis |
| `--raio-l` (large) | 16 px | Painéis grandes, diálogos |
| Chips | pill (`999px`) | M3 chip |

## 4. Elevação (M3)

Só o nível 1, suave (`0 1px 2px rgba(0,0,0,0.08), 0 1px 3px 1px
rgba(0,0,0,0.06)`), e só em menus/diálogos/hover. Os cards são
**outlined** (borda de 1 px `outline-variant`, raio 12 px), sem
sombra — a elevação não substitui a borda.

## 5. Componentes

| Componente | Estilo M3 aplicado |
|---|---|
| Botão filled | `primary` + `on-primary` (`.primario` / `.botao-primario`) |
| Botão tonal | `secondary-container` + `on-secondary-container` (`.botao-tonal`) |
| Botão outlined | Borda `outline`, texto `primary` (`.botao-contorno`, botão por omissão) |
| Botão text | Sem borda, texto `primary` (`.botao-texto`) |
| Botão de perigo | Borda e texto `error` (`.perigo`) |
| Chip por tipo | Pill, borda `outline`, faixa lateral 4 px com a cor do tipo (`.chip-tipo`) |
| Card | Outlined, raio 12 px (`.painel`) |
| Campo de texto | Outlined, raio 4 px, foco com `outline` de 2 px em `primary` |
| Abas | Primary tabs: texto + indicador de 3 px sob a aba ativa (`.abas`) |
| Interruptor | Switch M3: trilho 48×28, pino 20 px, ligado = `primary` (`.interruptor`) |
| Etiquetas (erro/aviso/ok) | Pill, fundo `error`/laranja/verde (`.etiqueta`) |
| Ícones | `src/components/Icone.tsx` (ver §6) |

FAB: só onde fizer sentido — nesta app não há nenhuma ação
flutuante, por isso não há FAB. Não inventar um.

## 6. Ícones (estilo Material Symbols)

`src/components/Icone.tsx`: SVG em linha (viewBox 24×24,
preenchidos, `currentColor`), no estilo dos Material Symbols —
sem emojis, sem ficheiros externos, sem rede. Conjunto atual:
`adicionar`, `guardar`, `remover`, `editar`, `copiar`, `abrir`,
`calendario`, `lista`, `pasta`, `codigo`, `validacao`,
`verificar`, `aviso`, `erro`, `paleta`, `relógio`, `procurar`,
`fechar`, `play`, `pausa`, `avancar`, `volume`, `loop`,
`cadeado`, `musica`, `descarregar`. Tamanhos M3: 18/20/24 px.
Referência: <https://fonts.google.com/icons>.

## 7. Densidade (estudo visual, com pele M3)

- Linhas de tabela 13 px, uma linha por item, colunas compactas
  (hora, título, duração). Rótulos 11 px caixa alta.
- A fila/programação é a maior área; "No ar" e "Próximo" sempre
  no topo; log de executados adjacente à fila — a lógica de
  playout não muda, só a pele.
- Sem espaço em branco "respirável" de app web: painéis
  justapostos com divisores de 1 px, como no estudo §2.

## 8. Como reutilizar noutro módulo

1. Copiar `src/lib/tema.ts` (papéis + `aplicarTema` +
   `carregarTema`/`guardarTema`) e adaptar a chave de
   `localStorage` (`<app>:tema`).
2. Copiar os tokens de `src/styles.css` (`:root` — papéis, forma,
   elevação) e as classes de componentes da §5.
3. Copiar `src/components/Icone.tsx` e `SeletorTema.tsx`.
4. Manter a cor de semente `#2563EB` e o Claro como padrão.
