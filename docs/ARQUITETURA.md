# Arquitetura — Make It!

> Como o Make It! está organizado, porquê, e o que cada camada pode
> e não pode fazer. Pressupõe a leitura do `guia-design-automacao-radio.md`
> §3 (decisão de stack) e §5 (Make It!).

---

## Índice

1. [Visão geral](#1-visão-geral)
2. [Camadas](#2-camadas)
3. [Os 4 comandos Tauri](#3-os-4-comandos-tauri)
4. [O .txt é o contrato — escrita não-destrutiva](#4-o-txt-é-o-contrato--escrita-não-destrutiva)
5. [O parser canónico vs. a pré-visualização em TS](#5-o-parser-canónico-vs-a-pré-visualização-em-ts)
6. [Estado e persistência](#6-estado-e-persistência)
7. [Decisões de design](#7-decisões-de-design)
8. [O que o Make It! NÃO faz](#8-o-que-o-make-it-não-faz)
9. [Como evoluir sem partir o contrato](#9-como-evoluir-sem-partir-o-contrato)

---

## 1. Visão geral

```text
┌────────────────────────────────────────────────────────────────┐
│  UI — React 18 + TypeScript + Vite (src/)                      │
│   App.tsx (abas)                                               │
│   ├─ EditorGrade.tsx   (calendário seg–dom, blocos, metas)     │
│   ├─ EditorMapa.tsx    (breaks HH:MM, drag & drop simples)     │
│   ├─ CadastroPastas.tsx (pastas + códigos curtos)              │
│   └─ Validacao.tsx     (problemas antes de publicar)           │
│   lib/api.ts  (invoke)  ·  lib/txt.ts (funções puras de .txt)  │
├────────────────────────────────────────────────────────────────┤
│  IPC Tauri — 4 comandos finos (src-tauri/src/lib.rs)           │
│   validar_mapa · validar_grade · ler_mapa · escrever_mapa      │
├────────────────────────────────────────────────────────────────┤
│  radio-core (crate externa, Rust puro, sem Tauri)              │
│   map_parser::{parse_map, parse_grade_blocks, MapFile,          │
│                MapItemKind, ParseError}                        │
│   schedule::{Block, BlockMode} · track::Track                  │
├────────────────────────────────────────────────────────────────┤
│  Disco                                                         │
│   Pastas de áudio (a verdade) · Mapas/*.txt · Grades/*.txt     │
│   pastas.json · radio.db (SQLite, no Play It! / Record It!)    │
└────────────────────────────────────────────────────────────────┘
```

O desenho copia o guia §3.2, camada a camada. A diferença para o
Play It! é que aqui não há motor de áudio: não há `cpal`, não há
callback, não há ring buffer. O Make It! é uma app de edição de
texto estruturado — o risco de "engasgar o ar" não existe, porque
esta app nunca toca nada.

## 2. Camadas

### 2.1 UI — React/TypeScript/Vite (`src/`)

**Responsabilidade:** desenhar estado e recolher intenções do
operador. Só isto.

- `src/App.tsx` — as 4 abas e o estado partilhado (blocos da grade,
  texto do mapa, pastas registadas). É o único sítio onde o estado
  das abas se encontra.
- `src/components/EditorGrade.tsx` — calendário seg–dom, blocos por
  hora, metas por estilo, bloqueio de repetição (como regra do
  bloco), pré-visualização do `.txt` gerado.
- `src/components/EditorMapa.tsx` — editor do mapa comercial em dois
  modos (tabela estruturada e texto direto) sobre o mesmo texto,
  drag & drop simplificado para reordenar breaks.
- `src/components/CadastroPastas.tsx` — registar pasta com
  nome/código curto, listar e remover.
- `src/components/Validacao.tsx` — junta os problemas do mapa, da
  grade e do `radio-core` numa só lista, antes de publicar.
- `src/lib/txt.ts` — funções puras em TypeScript para gerar e ler o
  `.txt` (pré-visualização). Ver §5: **não** é o parser canónico.
- `src/lib/api.ts` — a ponte `invoke()` para os 4 comandos Tauri.
  Nenhuma lógica de rádio aqui.

**Regras da UI:**

- Nunca ler/escrever ficheiros diretamente (não há `fs` no
  navegador): tudo passa pelos comandos Tauri.
- Nunca decidir sozinha se um mapa vai ao ar: a decisão é do parser
  do `radio-core`, chamado por `validar_mapa` / `validar_grade`.
- Modo dark por defeito (`src/styles.css`, só variáveis CSS, sem
  framework de CSS) — estúdio com pouca luz.

### 2.2 Comandos Tauri — IPC fino (`src-tauri/src/lib.rs`)

**Responsabilidade:** ser a ponte entre a UI e o core (e o disco).
Quatro comandos, e só quatro:

| Comando | Assinatura | O que faz |
|---|---|---|
| `validar_mapa` | `(texto: String) -> Result<Vec<String>, String>` | `parse_map` do core; devolve avisos com nº da linha |
| `validar_grade` | `(texto: String) -> Result<Vec<String>, String>` | `parse_grade_blocks` do core; devolve avisos com nº da linha |
| `ler_mapa` | `(caminho: String) -> Result<String, String>` | `std::fs::read_to_string`, sem transformar nada |
| `escrever_mapa` | `(caminho: String, conteudo: String) -> Result<(), String>` | valida com o parser ANTES de escrever; recusa gravar conteúdo inválido |

**Regras desta camada (guia §3.2):**

- Sem lógica de rádio além de delegar. Se um comando precisar de
  "pensar" sobre rádio, esse pensamento vive no `radio-core`.
- `escrever_mapa` valida antes de escrever: nunca se substitui um
  mapa que está no ar por um ficheiro inválido.
- Os erros são `String` legível pelo operador (ex.: "Não foi
  possível ler o ficheiro ..."), não códigos internos.

### 2.3 radio-core — o núcleo partilhado (crate externa)

O `radio-core` é Rust puro, sem Tauri, sem SO (guia §3.2, regra 1).
É o mesmo crate que o Play It! e o Record It! usam — por isso o
parser é **o mesmo código nos três módulos**: um mapa válido no
Make It! é válido no Play It!, e vice-versa.

O contrato exato (nomes, sem inventar outros) está no README.md §7:

```rust
radio_core::map_parser::{parse_map, parse_grade_blocks, MapFile, MapItemKind, ParseError}
radio_core::schedule::{Block, BlockMode}
radio_core::track::Track
```

A dependência é declarada no `src-tauri/Cargo.toml` por `git`
(produção) ou por `path` (desenvolvimento local) — ver
`docs/INSTALACAO.md` §5.

### 2.4 Disco — pastas, `.txt`, `pastas.json`, SQLite

| Dado | Onde vive | Quem é a verdade |
|---|---|---|
| Áudio (músicas, spots, vinhetas) | Pastas registadas | A pasta. O índice (SQLite) é só uma cópia. |
| Mapa comercial do dia | `Mapas/AAAA-MM-DD-<dia>.txt` | O ficheiro `.txt`. |
| Grade musical semanal | `Grades/Semanal/<dia>.txt` | O ficheiro `.txt`. |
| Pastas registadas | `pastas.json` + SQLite `folders` (guia §7) | O `pastas.json` legível (espelho); o SQLite é o índice. |
| Execução (o que foi ao ar) | `play_log` (SQLite, Play It!) | O log. O Make It! não escreve aqui. |

## 3. Os 4 comandos Tauri

Fluxo de uma validação (ex.: o operador carrega em "Validar com o
radio-core" no editor do mapa):

```text
EditorMapa.tsx
  → api.validarMapa(texto)            (src/lib/api.ts)
    → invoke("validar_mapa", {texto}) (Tauri IPC)
      → validar_mapa(texto)           (src-tauri/src/lib.rs)
        → radio_core::map_parser::parse_map(&texto)
      ← Result<Vec<String>, String>
    ← avisos (ou erro)
  → mostra os avisos na UI
```

Fluxo de uma gravação:

```text
EditorMapa.tsx
  → api.escreverMapa(caminho, conteudo)
    → invoke("escrever_mapa", {caminho, conteudo})
      → parse_map OU parse_grade_blocks (conforme o conteúdo)
      → se inválido: Err, ficheiro antigo intacto
      → se válido: std::fs::write(caminho, conteudo)
```

Não há mais comandos porque não há mais nada que a UI precise de
pedir ao sistema: listar ficheiros de uma pasta, resolver código →
ficheiro e verificar repetições são os próximos comandos — e ficam
para a fatia seguinte, quando o `radio-core` os expuser (ver
README.md §10).

## 4. O `.txt` é o contrato — escrita não-destrutiva

O requisito R5 (Make It! opcional) impõe uma regra de escrita: o
Make It! lê e escreve os `.txt` **sem os reformatar destrutivamente**
(guia §5.1, regra 5 do parser). Concretamente:

1. **Comentários são preservados.** Uma linha `# ...` lida do disco
   volta para o disco exatamente igual.
2. **A ordem é preservada.** As linhas ficam pela ordem em que
   estavam; um horário pode repetir-se e a ordem das linhas é a
   ordem de execução.
3. **Só se reescreve o que o operador editou.** O editor trabalha
   sobre um modelo de linhas (`LinhaMapa` em `src/lib/txt.ts`:
   `comentario` | `vazia` | `break`) e `gerarMapaTxt()` cospe o
   texto com os comentários intactos.
4. **Ida e volta sem perda.** Teste do parser nº 5
   (`docs/FORMATO-TXT.md` §5): um `.txt` escrito pelo Make It! é
   lido pelo parser sem alterações.

Isto é o que distingue o Make It! de um "exportador": ele edita o
ficheiro do operador, não gera um ficheiro novo por cima dele.

## 5. O parser canónico vs. a pré-visualização em TS

Há **dois** leitores de `.txt` neste repositório — de propósito, e
com papéis diferentes:

| | Parser canónico (Rust) | Pré-visualização (TS) |
|---|---|---|
| Onde | `radio-core` → comandos Tauri | `src/lib/txt.ts` |
| Papel | **Decide** se o ficheiro é válido | Mostra avisos imediatos enquanto o operador digita; gera o `.txt` a partir do estado dos editores |
| Usado para | Validar antes de publicar; `escrever_mapa` recusa conteúdo inválido | Pré-visualização da grade/mapa; validação rápida na UI |
| Se discordarem | **O Rust tem razão.** A UI nunca publica com base só na pré-visualização. | — |

Esta duplicação é consciente e está documentada no topo de
`src/lib/txt.ts`. A alternativa — pôr a UI a chamar o parser Rust
a cada tecla — seria lenta e quebraria o modo navegador
(`npm run dev:web`), onde não há Tauri. A pré-visualização é
deliberadamente simples (linha a linha, sem resolver ficheiros) e
nunca finge ser o parser.

## 6. Estado e persistência

**Hoje:**

- O estado da app vive em memória no `App.tsx` (blocos, texto do
  mapa) e as pastas registadas vivem no `pastas.json` da pasta base,
  via os comandos Tauri `listar_pastas` / `guardar_pastas`
  (`CadastroPastas.tsx`) — o mesmo ficheiro que o Play It! lê.
- O `EditorGrade` e o `EditorMapa` escrevem ficheiros `.txt` reais:
  a grade em `Grades/Grade-Semanal/<dia>.txt` e o mapa em
  `Mapas/<data>-<dia>.txt` (via `escrever_mapa`).

**Destino (guia §7):**

- Grade semanal → `Grades/Grade-Semanal/<dia>.txt` (via `escrever_mapa`) — feito.
- Mapa do dia → `Mapas/<data>-<dia>.txt` (via `escrever_mapa`) — feito.
- Pastas registadas → `pastas.json` legível, partilhado com o Play It! — feito.
- Nada disto é formato binário proprietário: tudo é legível por
  humanos e editável no Bloco de Notas.

Ver README.md §10, itens 5 e 6 (já implementados).

## 7. Decisões de design

| Decisão | Porquê | Alternativa descartada |
|---|---|---|
| Tauri 2 + React/TS + Vite | Binário leve, startup rápido, WebView nativo; a equipa produz UI web mais depressa (guia §3.1) | Electron (200–300 MB em idle, risco de engasgo); Qt (iteração mais lenta com IA) |
| `radio-core` como dependência `git` | Um só parser para os 3 módulos; o core evolui sem se tocar nos apps | Copiar o parser para cada app (diverge em semanas) |
| 4 comandos Tauri, e só 4 | IPC fino (guia §3.2): a UI pede, o core decide | Comandos "inteligentes" no Tauri (lógica de rádio fora do core) |
| CSS puro em `styles.css` | Zero dependências de CSS; tema claro por omissão com variáveis (ver `src/lib/tema.ts`); build rápido | Tailwind (mais uma ferramenta para instalar e aprender; pode entrar depois sem mudar a arquitetura) |
| Estado local funcional nos editores | Os editores têm de funcionar sem backend: o operador monta a grade no primeiro arranque | Exigir SQLite desde o dia 1 (bloqueia o teste da UI enquanto o core não existe) |
| `pastas.json` para as pastas (via comandos Tauri) | Formato legível, partilhado com o Play It!; a troca por SQLite é localizada num só componente | Guardar as pastas num ficheiro sem formato definido |
| Sem testes de frontend nesta versão | Nenhum runner configurado; os testes do parser (o que é lei) vivem no core | Inventar uma suite de testes apressada que ninguém mantém |

## 8. O que o Make It! NÃO faz

(Guia §5.3 — e é importante que continue a não fazer.)

- **Financeiro, faturamento, boletos e comissões** (módulo financeiro
  do sistema comercial — fase 2 ou sistema à parte).
- **Geração automática com IA de grade "mágica" sem regras
  explícitas.** O sorteio é determinístico e auditável: mesma
  semente + mesmas regras = mesma grade.
- **Exigir internet ou conta.** Tudo local.
- **Tocar áudio.** Não há motor de áudio aqui; a pré-escuta (CUE) é
  do Play It!.
- **Editar áudio.** A edição de pontos (início/fim, fade, intro) é
  não-destrutiva e vive no Play It! (metadados em SQLite, nunca
  reescrita do ficheiro original).
- **Decidir o layout `.exp` do ECAD.** Isso é do Record It! — e o
  layout tem de ser confirmado com o ECAD antes de se codificar o
  que quer que seja.

## 9. Como evoluir sem partir o contrato

1. **Mudança de gramática:** atualiza a cópia canônica
   (`radio-core/docs/FORMATO-TXT.md`, ver `docs/FORMATO-TXT.md`)
   **no mesmo commit** que o código — e roda os testes do parser
   (casos da cópia canônica, §5). O exemplo 06:00–08:00 do mapa de exemplo
   (§2.3 da cópia canônica) tem de continuar a passar.
2. **Novo comando Tauri:** só se a UI precisar mesmo dele; o comando
   delega no core, não implementa lógica. Atualizar `src/lib/api.ts`
   e `src-tauri/src/lib.rs` no mesmo commit.
3. **Nova verificação de validação:** primeiro no core (onde é lei),
   depois na aba Validação (onde se mostra). Nunca só na UI.
4. **Novo campo no `.txt`:** é uma mudança de gramática — ver o
   ponto 1. Não se acrescenta sintaxe sem atualizar a gramática.
5. **Dependência nova (`Cargo.toml` / `package.json`):** auditar
   antes de aceitar — sem telemetria, sem dependência de nuvem
   escondida (guia §8.5, `AGENTS.md` §5).
