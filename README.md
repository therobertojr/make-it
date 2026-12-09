# Make It! — Grade musical e mapa comercial de rádio

> **Editor opcional de grade musical e mapa comercial.** O Make It! é a
> parte "Make" do sistema de automação de rádio (Play It! + Make It! +
> Record It!), para uso interno numa emissora, offline, em Windows 10/11
> e Linux (Ubuntu/Debian primeiro).
>
> **A frase mais importante deste README:** o Make It! é **opcional**.
> O Play It! lê mapas e grades em ficheiros `.txt` puros. Se o Make It!
> não estiver instalado — ou se o computador do ar for outro — o operador
> monta tudo no Bloco de Notas, exatamente como no sistema anterior.
> O Make It! é só um editor mais confortável do mesmo ficheiro.

---

## Índice

1. [O que é](#1-o-que-é)
2. [Para que serve](#2-para-que-serve)
3. [Por que é opcional](#3-por-que-é-opcional)
4. [Arquitetura em 30 segundos](#4-arquitetura-em-30-segundos)
5. [Mapa de pastas](#5-mapa-de-pastas)
6. [O contrato `.txt`](#6-o-contrato-txt)
7. [Dependência do radio-core](#7-dependência-do-radio-core)
8. [Como correr](#8-como-correr)
9. [Documentação completa](#9-documentação-completa)
10. [O que ficou por fazer (e o que já foi feito)](#10-o-que-ficou-por-fazer-e-o-que-já-foi-feito)
11. [Regras que este repositório segue](#11-regras-que-este-repositório-segue)

---

## 1. O que é

O Make It! é uma aplicação de secretária (Tauri 2 + React/TypeScript)
que ajuda o operador (ou o OPEC — a pessoa que vende e agenda os
comerciais) a montar duas coisas:

- **A grade musical da semana** — que músicas tocam, em que blocos
  de horas, em cada dia (segunda a domingo), com metas por estilo
  (ex.: 40% sertanejo, 30% pop, 30% MPB) e regras de bloqueio de
  repetição (não repetir a mesma música em 2 horas, não repetir o
  mesmo artista em 1 hora).
- **O mapa comercial do dia** — que comerciais vão ao ar, a que horas,
  em que ordem, com vinhetas e hora certa à volta. É o "OPEC do dia":
  o que foi vendido vai para o ar sem passar por planilha.

Tudo isto já existia antes do Make It!: noutro sistema de automação,
um módulo faz a grade musical e outro faz o mapa comercial e o OPEC;
noutro, o gestor comercial faz o comercial; noutro ainda, o cadastro
de pastas e as programações externas (Discotecário / OPEC) já
trabalham no formato que o player precisa — "a pasta é a verdade".
O Make It! copia esse vocabulário: o operador não reaprende rádio.

## 2. Para que serve

| Tarefa do dia a dia | Onde se faz no Make It! | O que sai daqui |
|---|---|---|
| Registar a pasta de músicas, vinhetas, comerciais, trilhas, hora certa e textos | Aba **Cadastro de pastas** | Cada pasta ganha um código curto (`MUS_FM`, `VIN`, `COM`) que a grade e o mapa usam |
| Montar a grade musical de segunda a domingo | Aba **Grade musical** | Um ficheiro `.txt` por dia (`Grades/Semanal/seg.txt` … `dom.txt`) |
| Montar o mapa comercial do dia | Aba **Mapa comercial** | Um ficheiro `.txt` por dia (`Mapas/2026-12-08-seg.txt`) |
| Ver se está tudo certo antes de ir ao ar | Aba **Validação** | Lista de problemas: ficheiros em falta, códigos desconhecidos, repetições, buracos na grade |

## 3. Por que é opcional

Isto é um requisito do projeto (guia §1, **R5**) e não um detalhe:

> **R5 — Make It! opcional.** O Play It! lê mapas/grades em `.txt`
> puro. Se o Make It! não estiver instalado, o operador monta tudo no
> Bloco de Notas — exatamente como no sistema anterior.

Na prática, isto significa três coisas:

1. **O ficheiro `.txt` é a especificação; a interface é opcional.**
   A gramática vive na cópia canônica, em
   `radio-core/docs/FORMATO-TXT.md` (ver `docs/FORMATO-TXT.md`,
   que aponta para ela). O parser do `radio-core` lê esse
   ficheiro; o Make It! só o edita.
2. **Ida e volta sem perda.** Um `.txt` escrito pelo Make It! tem de
   ser lido pelo parser sem alterações — e um `.txt` escrito à mão no
   Bloco de Notas tem de abrir no Make It! sem se perder nada. Por
   isso o editor **preserva comentários e ordem**: nunca reformata
   destrutivamente (ver `docs/ARQUITETURA.md` §4).
3. **Se esta app desaparecer, a emissora continua no ar.** Os mapas e
   as grades continuam em `Mapas/` e `Grades/` como texto legível.
   Nada fica preso dentro de um formato binário proprietário.

## 4. Arquitetura em 30 segundos

```text
┌─────────────────────────────────────────────────────────┐
│  UI — React 18 + TypeScript + Vite (src/)               │  ← só desenha estado
├─────────────────────────────────────────────────────────┤
│  Comandos Tauri FINOS (src-tauri/src/lib.rs)            │  ← sem lógica de rádio
│   validar_mapa · validar_grade · ler_mapa · escrever_mapa
├─────────────────────────────────────────────────────────┤
│  radio-core (Rust puro, crate externa)                  │
│   map_parser::{parse_map, parse_grade_blocks, ...}      │  ← o parser canónico
├─────────────────────────────────────────────────────────┤
│  Disco: pastas de áudio (a verdade) + .txt (mapas/grades)
└─────────────────────────────────────────────────────────┘
```

Regras (guia §3.2, não-negociáveis):

1. O `radio-core` nunca importa Tauri nem chama API de SO diretamente.
2. Os comandos Tauri são finos: delegam no core. Sem lógica de rádio
   na camada Tauri além de delegar.
3. Estado persistido em ficheiros `.txt`/`.json` legíveis por humanos
   (e SQLite no Play It! / Record It!). Nunca um formato binário
   proprietário como única fonte da grade.
4. Runtime 100% offline: nenhuma chamada de rede, nenhuma telemetria.

O detalhe completo está em `docs/ARQUITETURA.md`.

## 5. Mapa de pastas

```text
make-it/
├── README.md                    ← este ficheiro
├── LICENSE                      ← MIT
├── .gitignore
├── package.json                 ← React 18, TypeScript 5, Vite 5, Tauri CLI 2
├── vite.config.ts               ← Vite (porta 1420 em dev)
├── tsconfig.json                ← TypeScript estrito
├── index.html                   ← ponto de entrada da UI (pt-BR)
├── src/
│   ├── main.tsx                 ← arranque do React
│   ├── App.tsx                  ← abas: Grade | Mapa | Pastas | Códigos | Validação
│   ├── styles.css               ← tema claro por omissão, personalizável (só CSS, sem framework)
│   ├── components/
│   │   ├── EditorGrade.tsx      ← calendário seg–dom, blocos, metas, repetição
│   │   ├── EditorMapa.tsx       ← mapa comercial: linhas HH:MM, drag & drop simples
│   │   ├── CadastroPastas.tsx   ← registar pasta com nome/código curto
│   │   ├── SeletorTema.tsx      ← seletor de tema + personalização de cores
│   │   ├── Icone.tsx            ← ícones em linha, estilo Material Symbols
│   │   └── Validacao.tsx        ← lista de problemas antes de publicar
│   └── lib/
│       ├── api.ts               ← invoke() aos 4 comandos Tauri
│       ├── tema.ts              ← temas embutidos + personalizado, localStorage
│       └── txt.ts               ← funções puras em TS (gerar/ler .txt p/ pré-visualização)
├── src-tauri/
│   ├── Cargo.toml               ← tauri 2, serde, serde_json, radio-core (git)
│   ├── tauri.conf.json          ← identifier com.therobertojr.makeit; .msi + .deb/.AppImage
│   └── src/
│       ├── main.rs              ← só chama make_it_lib::run()
│       └── lib.rs               ← os 4 comandos Tauri (delegam no core)
├── fixtures/
│   ├── README.md
│   ├── mapas/
│   │   ├── 2026-12-08-seg.txt           ← mapa de exemplo 06:00–08:00
│   │   └── exemplo-dia-completo.txt     ← dia inteiro de breaks (06:00–22:00)
│   └── grades/
│       └── seg.txt                      ← grade de segunda-feira em blocos
├── docs/
│   ├── INSTALACAO.md            ← pré-requisitos e instalação passo a passo
│   ├── EXECUCAO.md              ← correr em dev/produção, gerar instalador, primeiro uso
│   ├── ARQUITETURA.md           ← camadas, decisões e contratos
│   ├── FORMATO-TXT.md           ← gramática completa do .txt (copiada/adaptada)
│   └── TEMA.md                  ← sistema de design (Material Design 3)
└── .github/
    └── workflows/
        └── ci.yml               ← CI: ubuntu-latest + windows-latest
```

## 6. O contrato `.txt`

Um mapa comercial é texto puro, uma linha por break:

```text
# Comentário — linha que começa com # é ignorada
06:00 VH, 55, 23, VH, 62, 12, VH, 42, VHC, HC
06:15 VH, 45, HC, 18, 03, VHC, HC
08:00 VH, 23, 62, 12, 42, 55, VHC, HC
```

Às 08h00 o sistema toca uma vinheta `VH`, os comerciais `23`, `62`,
`12`, `42`, `55` e a vinheta de hora certa `VHC` junto com `HC`. **O
código numérico é a chave; a pasta registada resolve código →
ficheiro** (o comercial `55` é o ficheiro `0055 - Cliente X.mp3`
dentro da pasta de comerciais).

Uma grade musical é texto puro, um bloco por linha:

```text
BLOCO 06:00-09:00 | PASTA=Musicas_FM | REGRA=sem_repetir_artista_1h | META=sertanejo:40%,pop:30%,mpb:30%
BLOCO 09:00-12:00 | PASTA=Musicas_FM | REGRA=sorteio
```

A gramática completa — incluindo a tabela de códigos `VH` / `VHC` /
`HC`, os prefixos `MUS:` / `TRILHA:` / `TEXTO:` e as regras do
parser — está na cópia canônica, em
[`radio-core/docs/FORMATO-TXT.md`](https://github.com/therobertojr/radio-core/blob/main/docs/FORMATO-TXT.md)
(no disco: `../radio-core/docs/FORMATO-TXT.md`). Leia esse documento
antes de mexer em qualquer linha de código que toque no `.txt`.

> Os códigos `VH` / `VHC` / `HC` são os códigos usados na emissora,
> confirmados em 08/12/2026. O código `TEMP` (temperatura) foi
> descontinuado em 08/12/2026 — continua reservado, mas já não
> resolve; mapas com `TEMP` dão um aviso de validação. Os códigos são
> personalizáveis: criam-se na tela **Cadastro de Códigos** do Make
> It! (ver a cópia canônica, §2.5). Se a emissora usar códigos
> diferentes, atualizar a cópia canônica primeiro — e só depois o
> código.

## 7. Dependência do radio-core

O Make It! depende do crate `radio-core`, construído em paralelo
pelos outros agentes do projeto. O contrato é este — **use exatamente
estes nomes** (o core está em
`~/workspace/radio-automacao/repos/radio-core/`):

- Crate `radio_core`
- `map_parser::{parse_map, parse_grade_blocks, MapFile, MapItemKind, ParseError}`
- `schedule::{Block, BlockMode}`
- `track::Track`

No `src-tauri/Cargo.toml` a dependência está declarada por `git`:

```toml
radio-core = { git = "https://github.com/therobertojr/radio-core", branch = "main" }
```

**Alternativa local (recomendada durante o desenvolvimento):** quando
os 4 repositórios (`radio-core`, `play-it`, `make-it`, `record-it`)
estiverem lado a lado em `~/workspace/radio-automacao/repos/`, troque
a linha no `src-tauri/Cargo.toml` por:

```toml
radio-core = { path = "../radio-core" }
```

Isto faz o Cargo usar o código local em vez de ir ao GitHub — mais
rápido, funciona offline e permite mexer no core e no Make It! ao
mesmo tempo. Volte à versão `git` quando for empacotar uma release
(ver `docs/INSTALACAO.md` §4). **Nunca** faça commit com as duas
linhas ativas ao mesmo tempo; é uma ou a outra.

## 8. Como correr

Pré-requisitos: Rust (via rustup), Node.js 20+, Git e FFmpeg; no
Linux, as dependências de sistema do Tauri. Passo a passo completo em
`docs/INSTALACAO.md`.

```bash
# 1. Clonar os 4 repos lado a lado (ver docs/INSTALACAO.md §4)
git clone https://github.com/therobertojr/make-it

# 2. Instalar dependências do frontend
npm ci

# 3. Correr em desenvolvimento (abre a janela do Tauri)
npm run dev

# 4. Só o frontend, no navegador (sem ler/gravar ficheiros)
npm run dev:web

# 5. Verificar tipos + build do frontend
npm run typecheck
npm run build

# 6. Testes Rust + gerar o instalador
cargo test --manifest-path src-tauri/Cargo.toml
npm run build:tauri
```

O script npm `tauri` (`"tauri": "tauri"` no `package.json`) é o
atalho que o CI usa para gerar o instalador (`npm run tauri build`).

O primeiro uso passo a passo (cadastrar pasta → montar grade seg–dom
→ montar mapa comercial → validar → publicar o `.txt` na pasta
`Mapas/` do Play It!) está em `docs/EXECUCAO.md` §5.

## 9. Documentação completa

| Documento | Conteúdo |
|---|---|
| `docs/INSTALACAO.md` | Pré-requisitos Windows 10/11 e Linux Ubuntu/Debian, comandos exatos, como clonar os 4 repos lado a lado, como trocar a dependência `radio-core` de `git` para `path` |
| `docs/EXECUCAO.md` | Rodar em dev, rodar em produção, gerar instalador (.msi / .deb / .AppImage), primeiro uso passo a passo, solução de problemas comuns |
| `docs/ARQUITETURA.md` | Camadas, decisões de design, contratos, o que a UI pode e não pode fazer |
| `docs/FORMATO-TXT.md` | Gramática completa do `.txt` (mapa comercial + grade musical), com exemplos e casos de teste do parser |
| `docs/TEMA.md` | Sistema de design da suíte (Material Design 3): papéis de cor, tipografia, forma, elevação, componentes e ícones — tokens para os outros módulos reutilizarem |
| `fixtures/README.md` | O que são os ficheiros de exemplo e o que nunca entra na pasta `fixtures/` |

Documentos do projeto (na raiz, fora deste repositório):

- `guia-design-automacao-radio.md` — o guia de design. **Em caso de
  conflito, o guia vence.** (§§3, 5 e 11 são os mais relevantes aqui.)
- `AGENTS.md` — regras para agentes que trabalham no projeto.
- `radio-core/docs/FORMATO-TXT.md` — a gramática canónica do `.txt`
  (este repo só tem um apontador em `docs/FORMATO-TXT.md`).

## 10. O que ficou por fazer (e o que já foi feito)

A app abre, os editores funcionam e os comandos Tauri delegam no
core. O que faltava no início está listado aqui — os itens já
implementados estão marcados como tal (nada disto foi escondido).

| # | O que falta | Onde | O que acontece hoje |
|---|---|---|---|
| 1 | **Assinaturas do `radio-core`** | `src-tauri/src/lib.rs` | Confirmado: o core existe e é público (`github.com/therobertojr/radio-core`); o contrato está verificado em tempo de compilação (`_verificar_contrato`). |
| 2 | **Avisos por item em `validar_mapa` / `validar_grade` — implementado** | `src-tauri/src/lib.rs` | `validar_mapa` / `validar_grade` devolvem a lista de avisos (cada aviso inclui o nº da linha); um mapa/grade sem avisos devolve uma lista vazia — e não um erro. Os avisos do parser são não-fatais por desenho (AU-M14): o ficheiro é escrito e a UI mostra os avisos. |
| 3 | **Verificação de ficheiros em falta — implementado** | `src/components/Validacao.tsx`, `src-tauri/src/lib.rs` | A aba de Validação verifica os ficheiros em falta no disco quando há pasta base (comando `validar_mapa_com_ficheiros`, que resolve código → ficheiro no `radio-core`); os itens sem ficheiro aparecem nos avisos. Sem pasta base, a verificação de ficheiros fica por fazer. |
| 4 | **Verificação de repetições (música/artista)** | `src/components/Validacao.tsx` | Precisa do índice do acervo (ID3 + pasta). Hoje, o bloqueio de repetição só existe como regra escrita no bloco; o sorteio que a aplica vive no Play It!. |
| 5 | **Persistência das pastas registadas — implementado** | `src/components/CadastroPastas.tsx` | As pastas vivem no `pastas.json` da pasta base, via os comandos Tauri `listar_pastas` / `guardar_pastas` (AU-A2) — o mesmo ficheiro que o Play It! lê e escreve. Um `pastas.json` corrompido devolve `Err` (nunca as pastas-padrão por cima do original). |
| 6 | **Persistência da grade e do mapa — implementado** | `src/App.tsx`, `src/components/EditorGrade.tsx` | "Guardar grade" escreve o `.txt` do dia em `Grades/Grade-Semanal/<dia>.txt` (com "Guardar como…" para outro caminho) e "Abrir grade do dia" lê-o de volta; o mapa grava-se em `Mapas/<data>-<dia>.txt` (via `escrever_mapa`, com validação e confirmação antes de escrever por cima). |
| 7 | **Drag & drop de comerciais para dentro do break** | `src/components/EditorMapa.tsx` | Hoje o drag & drop só reordena linhas. Arrastar um comercial da lista de pastas para dentro de um break ainda não existe. |
| 8 | **Cadastro de clientes/contratos (OPEC)** | — | Fora da versão 1: clientes, contratos, vigência, nº de inserções/dia e relatório de veiculação prevista vs. contratada (guia §5.2). Financeiro/faturamento fica fora do v1 (guia §5.3). |
| 9 | **Testes automatizados do frontend** | — | Não há `npm test` neste repo (não foi configurado nenhum runner). Os testes Rust correm com `cargo test` (ver CI). Adicionar testes de `src/lib/txt.ts` (casos da cópia canônica da gramática, §5) é o primeiro passo. |
| 10 | **Build verificado no CI** | — | O `cargo test` e o `npm run build` correm no CI (GitHub Actions, Windows + Linux) e estão verdes. Ver `docs/INSTALACAO.md` §8. |

## 11. Regras que este repositório segue

- **Segue o `guia-design-automacao-radio.md`.** Em caso de conflito,
  o guia vence.
- **Nunca inventar uma API:** os nomes do `radio-core` usados aqui
  são os do contrato (§7). Se faltar alguma coisa no core, fica um
  `TODO` documentado — nunca se inventa uma função com outro nome.
- **O `.txt` é o contrato; a GUI é opcional.** Qualquer mudança de
  gramática atualiza a cópia canônica (`radio-core/docs/FORMATO-TXT.md`)
  no mesmo commit — e os testes do parser.
- **Tudo offline:** nenhuma chamada de rede no runtime, nenhuma
  telemetria, nenhum download em build sem avisar.
- **Não destruir o acervo:** este módulo não edita áudio. Ponto.
- **Tema claro por omissão, personalizável por operador (Material
  Design 3):** temas embutidos (Claro, Escuro, Estúdio, Alto
  contraste) + papéis Material próprios (primária, secundária,
  terciária, superfície, variante de superfície, texto, erro/"no ar")
  no seletor do cabeçalho. Tokens documentados em `docs/TEMA.md`
  (papéis de cor, tipografia, forma, elevação, componentes, ícones)
  para os outros módulos da suíte reutilizarem. O tema ativo
  guarda-se em `localStorage` (chave `make-it:tema`); não há backend
  de configuração neste app. Ver `src/lib/tema.ts`.
- **Nunca subir áudio real:** o `.gitignore` bloqueia `.mp3`, `.wav`,
  `.flac`, `.ogg`, `.opus`, `.m4a`, `.mp4`, `.wma` e `.aac`. Os
  fixtures são só `.txt`.

---

*Make It! 0.1.0 — versão de testes (pré-lançamento). Projeto de automação de rádio (Play It! +
Make It! + Record It!), uso interno na emissora. Criador: Roberto Oliveira de Lima Junior. Licença MIT.*
