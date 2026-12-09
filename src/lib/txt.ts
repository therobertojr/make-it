/**
 * src/lib/txt.ts — funções puras em TypeScript para o formato `.txt`.
 *
 * ATENÇÃO — duas responsabilidades diferentes, não confundir:
 *
 * 1. O parser CANÓNICO é o do `radio-core` (Rust), exposto ao frontend
 *    pelos comandos Tauri em `src/lib/api.ts` (`validar_mapa` /
 *    `validar_grade`). É ele que decide se um ficheiro é válido.
 *
 * 2. As funções deste ficheiro existem só para a PRÉ-VISUALIZAÇÃO e
 *    para a edição confortável no navegador: gerar o `.txt` a partir
 *    do estado dos editores e fazer uma leitura básica (linha a linha)
 *    para mostrar avisos imediatos enquanto o operador digita.
 *    NUNCA usam estas funções para decidir sozinhas se um mapa vai
 *    ao ar — antes de publicar, correr sempre `validar_mapa` /
 *    `validar_grade` (comando Tauri, parser do `radio-core`).
 *
 * Regra de ouro da escrita: NUNCA reformatar destrutivamente.
 * Comentários (`# ...`) e a ordem das linhas são preservados NO
 * EDITOR DE MAPA: o modelo de dados guarda as linhas tal como
 * estão no ficheiro (comentário, linha vazia ou break) e só
 * reescreve as linhas que o operador editou.
 * NA GRADE, NÃO: `parseGradeTxt` / `gerarGradeTxt` trabalham só
 * com blocos e itens fixos — os comentários (`# ...`) e as linhas
 * vazias do ficheiro PERDEM-SE na volta abrir → guardar (N4, 3ª
 * bateria; limitação conhecida, a corrigir guardando os comentários
 * no estado do editor como o core faz em `Grade.comentarios`).
 * Quem precisa de notas na grade, guarde uma cópia do `.txt`.
 *
 * Gramática completa: docs/FORMATO-TXT.md (e, na raiz do projeto,
 * docs/formato-mapa-txt.md). Em caso de conflito, a gramática vence.
 */

/** Dias da semana, na ordem em que a grade semanal os guarda. */
export const DIAS_SEMANA = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"] as const;
export type DiaSemana = (typeof DIAS_SEMANA)[number];

export const NOME_DIA: Record<DiaSemana, string> = {
  seg: "Segunda-feira",
  ter: "Terça-feira",
  qua: "Quarta-feira",
  qui: "Quinta-feira",
  sex: "Sexta-feira",
  sab: "Sábado",
  dom: "Domingo",
};

/** Códigos reservados do mapa comercial (ver docs/FORMATO-TXT.md §2.2). */
export const CODIGOS_RESERVADOS = ["VH", "VHC", "HC", "TEMP"] as const;

/** Códigos personalizados dos exemplos (Cadastro de Códigos): são os
 * códigos conhecidos quando a app corre sem Tauri (modo de exemplo),
 * para a pré-visualização não os marcar como desconhecidos. Com
 * Tauri, os códigos conhecidos vêm de `codigos.json` (via
 * `listarCodigos`) e substituem esta lista. */
export const CODIGOS_EXEMPLO = ["VHTV", "VHTVP1", "VHTVP2", "VHTI"] as const;

/** Diz se um item é um código personalizado conhecido (registado em
 * `codigos.json` ou, sem Tauri, um dos códigos de exemplo). */
export function ehCodigoPersonalizadoConhecido(item: string, codigosConhecidos: readonly string[]): boolean {
  const limpo = item.trim().toUpperCase();
  return codigosConhecidos.some((c) => c.toUpperCase() === limpo);
}

/** Regras de sorteio de um bloco musical (ver docs/FORMATO-TXT.md §3.1). */
export const REGRAS_BLOCO = [
  "sorteio",
  "sequencial",
  "sem_repetir_2h",
  "sem_repetir_artista_1h",
] as const;
export type RegraBloco = (typeof REGRAS_BLOCO)[number];

/** Modos de relógio operacional de um bloco (A2 — ver
 * docs/FORMATO-TXT.md §2.6/§3.1): `fixo` corta o item anterior à
 * hora, `descarte` espera o item terminar, `bloqueado` não se edita
 * no ar. No `.txt` escrevem-se `FIXO` / `DESCARTE` / `LOCKED`. */
export const MODOS_BLOCO = ["normal", "fixo", "descarte", "bloqueado"] as const;
export type ModoBloco = (typeof MODOS_BLOCO)[number];

/** Lê um modo do `.txt` (`FIXO`, `DESCARTE`, `LOCKED`, `bloqueado`,
 * … — como o `BlockMode::de_texto` do radio-core). `null` quando
 * desconhecido. */
export function modoBlocoDeTexto(texto: string): ModoBloco | null {
  switch (texto.trim().toLowerCase()) {
    case "normal":
      return "normal";
    case "fixo":
      return "fixo";
    case "descarte":
      return "descarte";
    case "locked":
    case "bloqueado":
      return "bloqueado";
    default:
      return null;
  }
}

/** Escreve um modo no `.txt` (forma canónica do FORMATO-TXT.md). */
export function modoBlocoParaTexto(modo: ModoBloco): string {
  switch (modo) {
    case "fixo":
      return "FIXO";
    case "descarte":
      return "DESCARTE";
    case "bloqueado":
      return "LOCKED";
    default:
      return "normal";
  }
}

export interface Problema {
  /** Nível: "erro" impede a publicação; "aviso" pede revisão. */
  nivel: "erro" | "aviso";
  /** Nº da linha no ficheiro (começa em 1). 0 = problema sem linha. */
  linha: number;
  mensagem: string;
}

/** Uma linha do ficheiro `.txt`, tal como está guardada no disco. */
export type LinhaMapa =
  | { tipo: "comentario"; texto: string }
  | { tipo: "vazia" }
  | { tipo: "break"; horario: string; itens: string[] };

/** Um bloco da grade musical semanal. */
export interface BlocoGrade {
  id: string;
  dia: DiaSemana;
  inicio: string; // "HH:MM"
  fim: string; // "HH:MM"
  /** Código curto da pasta, ex.: MUS_FM — é a chave do editor.
   * No ficheiro `.txt`, o `PASTA=` leva o NOME da pasta (ex.:
   * `PASTA=Musicas_FM`), como manda a gramática (§5.1 do
   * FORMATO-TXT.md): o motor resolve o nome dentro da pasta base.
   * `gerarGradeTxt` converte o código no nome ao escrever e
   * `parseGradeTxt` converte o nome no código ao ler (com a lista
   * de pastas registadas). Sem a lista, escreve-se o código como
   * antes — e a Validação assinala-o como pasta não registada. */
  pasta: string; // código curto da pasta, ex.: MUS_FM
  regra: RegraBloco;
  /** Modo de relógio operacional (A2): normal por padrão. Um bloco
   * noturno (início > fim, ex.: 22:00–06:00) pode ter qualquer modo. */
  modo: ModoBloco;
  /** Metas por estilo, ex.: { sertanejo: 40, pop: 30, mpb: 30 } (em %). */
  metas: Record<string, number>;
}

/**
 * Um item fixo da grade musical (A1): uma linha `HH:MM item, item, ...`
 * da grade (ex.: `06:05 MUS:1234`), com controlo total do operador —
 * ver docs/FORMATO-TXT.md §3.2. Ao contrário dos blocos (sorteio por
 * regras), o item fixo toca exatamente esse ficheiro a essa hora.
 * O editor preserva estes itens na volta abrir → guardar: `parseGradeTxt`
 * devolve-os e `gerarGradeTxt` escreve-os de volta, na ordem cronológica.
 */
export interface ItemFixoGrade {
  id: string;
  dia: DiaSemana;
  horario: string; // "HH:MM"
  itens: string[]; // ex.: ["MUS:1234", "VH"]
}

/** Tipos de pasta — os mesmos que o Gestor do Play It! escreve em
 * `pastas.json` (ver Gestor: músicas, vinhetas, comerciais, trilhas,
 * locuções, hora certa, textos, pausa e comando). A temperatura foi
 * descontinuada em 08/12/2026 e saiu desta lista; pastas antigas de
 * temperatura mostram-se como "Temperatura (descontinuada)".
 * As 3 últimas (locucao/pausa/comando) não têm áudio de sorteio:
 * locução comporta-se como música, pausa insere silêncio e comando
 * guarda uma linha de comando — ver o comportamento no Gestor.
 * Manter esta lista igual à do Gestor: se o Make It! voltar a
 * guardar um `pastas.json` sem estes tipos, os dados perdem-se. */
export type TipoPasta =
  | "musica"
  | "vinheta"
  | "comercial"
  | "trilha"
  | "locucao"
  | "hora_certa"
  | "texto"
  | "pausa"
  | "comando";

/** Uma pasta registada (espelho do que o guia §7 guarda em `pastas.json`). */
export interface PastaRegistada {
  codigo: string; // curto, ex.: MUS_FM, VIN, COM
  nome: string;
  caminho: string;
  tipo: TipoPasta;
  /** Nome do ícone escolhido na pasta `Icones` (opcional, do Gestor). */
  icone?: string | null;
  /** Linha de comando (só para pastas do tipo `comando`). */
  comando?: string | null;
}

const REGEX_HORARIO = /^([01]?\d|2[0-3]):[0-5]\d$/;

// ─── Código curto ⇄ nome da pasta (PASTA=) ──────────────────────────
//
// A gramática (§5.1 do FORMATO-TXT.md) manda `PASTA=<nome>`: o motor
// resolve o NOME da pasta dentro da pasta base (`base.join(nome)`).
// O editor trabalha com o código curto (`MUS_FM`) — estas funções
// convertem nos dois sentidos, com a lista de pastas registadas.
// Sem a lista (ou sem a pasta base), `gerarGradeTxt` escreve o
// código como antes; a Validação assinala-o como pasta não
// registada — nada se perde em silêncio.

/** Normaliza separadores (`\` → `/`) e retira barras no fim. */
function normalizarCaminho(caminho: string): string {
  return caminho.replace(/\\/g, "/").replace(/\/+$/, "");
}

/**
 * Nome da pasta relativo à pasta base (o que vai para o `PASTA=`):
 * o `caminho` registado sem o prefixo da pasta base (ex.:
 * `C:/Radio/Musicas_FM` com base `C:/Radio` → `Musicas_FM`;
 * `Vinhetas/Verao` relativo fica como está). Sem a pasta base, usa
 * só o último segmento — os chamadores passam sempre a pasta base,
 * por isso isto é só um fallback.
 */
export function nomeRelativoPasta(caminho: string, pastaBase?: string): string {
  const normalizado = normalizarCaminho(caminho);
  const base = (pastaBase ?? "").trim();
  if (base !== "") {
    const baseNormalizada = normalizarCaminho(base);
    if (normalizado.toLowerCase().startsWith(`${baseNormalizada.toLowerCase()}/`)) {
      return normalizado.slice(baseNormalizada.length + 1);
    }
  }
  const partes = normalizado.split("/");
  return partes[partes.length - 1] ?? normalizado;
}

/** Procura uma pasta registada pelo código curto (exacto e, se
 * falhar, sem distinguir maiúsculas/minúsculas). */
function pastaPorCodigo(
  codigo: string,
  pastas: readonly PastaRegistada[],
): PastaRegistada | undefined {
  return (
    pastas.find((p) => p.codigo === codigo) ??
    pastas.find((p) => p.codigo.toUpperCase() === codigo.toUpperCase())
  );
}

/**
 * Nome da pasta para o `PASTA=` da grade, a partir do código curto
 * do editor. Sem a lista de pastas (ou sem a pasta), devolve o
 * código como está — o comportamento antigo.
 */
export function nomePastaParaGrade(
  codigo: string,
  pastas?: readonly PastaRegistada[],
  pastaBase?: string,
): string {
  if (!pastas) return codigo;
  const pasta = pastaPorCodigo(codigo, pastas);
  if (!pasta) return codigo;
  return nomeRelativoPasta(pasta.caminho, pastaBase);
}

/**
 * Código curto do editor a partir do nome que vem no `PASTA=` da
 * grade (`Musicas_FM` → `MUS_FM`). Devolve `null` quando o nome não
 * corresponde a nenhuma pasta registada — nesse caso o `parseGradeTxt`
 * guarda o nome como está e a Validação assinala-o como pasta não
 * registada.
 */
export function codigoPastaDeNome(
  nome: string,
  pastas?: readonly PastaRegistada[],
  pastaBase?: string,
): string | null {
  if (!pastas) return null;
  const alvo = nome.trim();
  for (const pasta of pastas) {
    if (nomeRelativoPasta(pasta.caminho, pastaBase) === alvo) return pasta.codigo;
  }
  const alvoMinusculo = alvo.toLowerCase();
  for (const pasta of pastas) {
    if (nomeRelativoPasta(pasta.caminho, pastaBase).toLowerCase() === alvoMinusculo) {
      return pasta.codigo;
    }
  }
  return null;
}

/** Normaliza "6:00" para "06:00". Devolve null se o horário for inválido. */
export function normalizarHorario(valor: string): string | null {
  const texto = valor.trim();
  if (!REGEX_HORARIO.test(texto)) return null;
  const [h, m] = texto.split(":");
  return `${h.padStart(2, "0")}:${m}`;
}

/** Diz se um item é um código reservado (VH, VHC, HC, TEMP). */
export function ehCodigoReservado(item: string): boolean {
  return (CODIGOS_RESERVADOS as readonly string[]).includes(item.trim().toUpperCase());
}

/** Diz se um item é um código numérico de comercial (ex.: "55", "03"). */
export function ehCodigoNumerico(item: string): boolean {
  return /^\d+$/.test(item.trim());
}

/**
 * Diz se um item tem prefixo conhecido (MUS: / TRILHA: / TEXTO:).
 * MUS: está marcado como [proposta] na gramática — ver docs/FORMATO-TXT.md.
 */
export function ehItemPrefixado(item: string): boolean {
  return /^(MUS|TRILHA|TEXTO):.+$/i.test(item.trim());
}

/**
 * Diz se um item é um `MUS:<código>-R` (refrão): o sufixo `-R`
 * ainda não é suportado e é erro de validação (NF-DOC-4 — o parser
 * canónico do `radio-core` rejeita-o da mesma forma).
 */
export function ehRefraoNaoSuportado(item: string): boolean {
  return /^MUS:.+-R$/i.test(item.trim());
}

/**
 * Leitura BÁSICA de um mapa comercial (pré-visualização).
 * Não substitui o parser do `radio-core`: ignora pormenores de
 * validação que só o parser canónico conhece e nunca decide sozinha
 * se o ficheiro vai ao ar.
 *
 * `codigosConhecidos` são os códigos personalizados registados em
 * `codigos.json` (AU-C4): sem eles, a pré-visualização marcava como
 * desconhecido um código que o Cadastro de Códigos acabou de criar.
 * Sem Tauri, usar `CODIGOS_EXEMPLO`.
 */
export function parseMapaTxt(
  texto: string,
  codigosConhecidos: readonly string[] = [],
): { linhas: LinhaMapa[]; problemas: Problema[] } {
  const linhas: LinhaMapa[] = [];
  const problemas: Problema[] = [];
  const brutas = texto.replace(/\r\n/g, "\n").split("\n");
  // O "" final do split é o terminador da última linha (ficheiro que
  // acaba em "\n"), não uma linha vazia real. Sem isto, gerarMapaTxt()
  // acrescentava uma linha em branco a cada gravação.
  if (brutas.length > 0 && brutas[brutas.length - 1] === "") brutas.pop();

  brutas.forEach((bruta, indice) => {
    const numero = indice + 1;
    const linha = bruta.trim();
    if (linha === "") {
      linhas.push({ tipo: "vazia" });
      return;
    }
    if (linha.startsWith("#")) {
      linhas.push({ tipo: "comentario", texto: bruta });
      return;
    }
    const partes = linha.split(/\s+/, 2);
    if (partes.length < 2) {
      problemas.push({
        nivel: "erro",
        linha: numero,
        mensagem: `Linha sem horário ou sem itens: "${linha}". Formato esperado: "HH:MM item, item, ..."`,
      });
      // Guarda a linha como comentário para não a perder na escrita.
      linhas.push({ tipo: "comentario", texto: bruta });
      return;
    }
    const horario = normalizarHorario(partes[0]);
    if (horario === null) {
      problemas.push({
        nivel: "erro",
        linha: numero,
        mensagem: `Horário inválido: "${partes[0]}". Use HH:MM (ex.: 06:00).`,
      });
      linhas.push({ tipo: "comentario", texto: bruta });
      return;
    }
    const resto = bruta.slice(bruta.indexOf(partes[1])).trim();
    const itens = resto
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item !== "");
    if (itens.length === 0) {
      problemas.push({ nivel: "erro", linha: numero, mensagem: `Break das ${horario} sem itens.` });
    }
    itens.forEach((item) => {
      if (item.trim().toUpperCase() === "TEMP") {
        problemas.push({
          nivel: "erro",
          linha: numero,
          mensagem: `Código TEMP descontinuado: a leitura de temperatura foi removida a pedido da emissora (08/12/2026); retire TEMP do mapa.`,
        });
      } else if (ehRefraoNaoSuportado(item)) {
        problemas.push({
          nivel: "erro",
          linha: numero,
          mensagem: `Refrão (-R) ainda não suportado: "${item}" é erro de validação — retire o sufixo -R (ex.: MUS:1234).`,
        });
      } else if (
        !ehCodigoReservado(item) &&
        !ehCodigoNumerico(item) &&
        !ehItemPrefixado(item) &&
        !ehCodigoPersonalizadoConhecido(item, codigosConhecidos)
      ) {
        problemas.push({
          nivel: "erro",
          linha: numero,
          mensagem: `Código desconhecido: "${item}". Códigos válidos: número de comercial, VH, VHC, HC, MUS:, TRILHA:, TEXTO: ou um código personalizado registado no Cadastro de Códigos.`,
        });
      }
    });
    linhas.push({ tipo: "break", horario, itens });
  });

  return { linhas, problemas };
}

/**
 * Gera o texto do mapa comercial a partir das linhas guardadas.
 * Preserva comentários e linhas vazias exatamente como estavam;
 * os breaks são escritos como "HH:MM item, item, ...".
 */
export function gerarMapaTxt(linhas: LinhaMapa[]): string {
  return (
    linhas
      .map((linha) => {
        if (linha.tipo === "comentario") return linha.texto;
        if (linha.tipo === "vazia") return "";
        return `${linha.horario} ${linha.itens.join(", ")}`;
      })
      .join("\n") + "\n"
  );
}

/**
 * Diz se um comentário é um marcador de fusão OPEC
 * (`# fundido: HH:MM CODIGO`) — a linha que a fusão escreve
 * imediatamente antes da linha de itens que recebeu o comercial.
 * É o mesmo formato que o backend lê em `marcador_fundido`
 * (make-it/src-tauri/src/lib.rs): `# fundido:`, horário válido e
 * um código não vazio.
 */
export function ehMarcadorFundido(texto: string): boolean {
  const resto = texto.trim().replace(/^#\s*fundido:\s*/, "");
  if (resto === texto.trim()) return false;
  const partes = resto.split(/\s+/);
  if (partes.length < 2) return false;
  return normalizarHorario(partes[0]) !== null && partes[1].trim() !== "";
}

/**
 * Remove um break do mapa e os marcadores `# fundido:` órfãos que
 * o precedem (O2-R3-1b, 3.ª ronda).
 *
 * A tabela do EditorMapa não mostra as linhas de comentário, por
 * isso apagar um break deixava o marcador da fusão a apontar para
 * nada — e na fusão seguinte a busca global (agora corrigida para
 * partir do marcador) já não o alcançava, mas o marcador órfão
 * ficava no ficheiro e confundia a leitura. Os marcadores saem
 * junto com a linha: são as linhas de comentário `# fundido:`
 * IMEDIATAMENTE antes do break (vários códigos no mesmo break
 * deixam vários marcadores seguidos antes da mesma linha). Um
 * comentário que não seja marcador, uma linha vazia ou outro break
 * param a remoção — nunca se apaga mais do que o break e os seus
 * marcadores.
 */
export function removerBreakComMarcadoresFundidos(linhas: LinhaMapa[], indiceBreak: number): LinhaMapa[] {
  const inicio = inicioMarcadoresFundidos(linhas, indiceBreak);
  return linhas.filter((_, i) => i < inicio || i > indiceBreak);
}

/**
 * Índice do primeiro marcador `# fundido:` do bloco de marcadores
 * IMEDIATAMENTE antes do break (O2-R4-1, 4.ª ronda). Vários códigos
 * no mesmo break deixam vários marcadores seguidos antes da mesma
 * linha; um comentário que não seja marcador, uma linha vazia ou
 * outro break param a contagem. É a mesma regra do
 * `removerBreakComMarcadoresFundidos` — a invariante do O2-R3-1 é
 * que o marcador fica sempre imediatamente antes da sua linha.
 */
export function inicioMarcadoresFundidos(linhas: LinhaMapa[], indiceBreak: number): number {
  let inicio = indiceBreak;
  while (inicio > 0) {
    const anterior = linhas[inicio - 1];
    if (anterior?.tipo === "comentario" && ehMarcadorFundido(anterior.texto)) {
      inicio -= 1;
    } else {
      break;
    }
  }
  return inicio;
}

/**
 * Move um break e os marcadores `# fundido:` que o precedem como
 * UM bloco (O2-R4-1, 4.ª ronda). Antes, o `aoSoltar` do EditorMapa
 * movia só a linha do break e os marcadores ficavam para trás: o
 * marcador passava a preceder outra linha e, ao desprogramar o
 * código, a fusão descartava-o sem remover o item — o spot
 * desprogramado continuava no mapa e ia ao ar.
 *
 * A semântica de destino é a do arrastar antigo: para baixo, o
 * bloco fica DEPOIS do break de destino; para cima, fica ANTES
 * dele (e dos marcadores dele). Índices fora do intervalo, ou que
 * não apontem para breaks, devolvem as linhas sem mexer.
 */
export function moverBreakComMarcadoresFundidos(
  linhas: LinhaMapa[],
  indiceOrigem: number,
  indiceDestino: number,
): LinhaMapa[] {
  if (indiceOrigem === indiceDestino) return [...linhas];
  const origem = linhas[indiceOrigem];
  const destino = linhas[indiceDestino];
  if (origem?.tipo !== "break" || destino?.tipo !== "break") return [...linhas];
  const inicioOrigem = inicioMarcadoresFundidos(linhas, indiceOrigem);
  const bloco = linhas.slice(inicioOrigem, indiceOrigem + 1);
  const resto = linhas.filter((_, i) => i < inicioOrigem || i > indiceOrigem);
  const indiceDestinoResto = resto.indexOf(destino);
  if (indiceDestinoResto === -1) return [...linhas];
  // Para baixo: depois do break de destino (os marcadores dele
  // ficam antes dele, por isso não se mexem). Para cima: antes do
  // break de destino E dos marcadores dele.
  const inserirEm =
    indiceOrigem < indiceDestino
      ? indiceDestinoResto + 1
      : inicioMarcadoresFundidos(resto, indiceDestinoResto);
  return [...resto.slice(0, inserirEm), ...bloco, ...resto.slice(inserirEm)];
}

/**
 * Reescreve a hora de UM marcador `# fundido: HH:MM CODIGO`,
 * preservando o código e o resto do texto. Devolve o texto sem
 * mexer quando a hora nova é inválida.
 */
export function reescreverHorarioMarcadorFundido(texto: string, novoHorario: string): string {
  const normalizado = normalizarHorario(novoHorario);
  if (normalizado === null) return texto;
  return texto.replace(/^(\s*#\s*fundido:\s*)\S+(\s+.*)$/, `$1${normalizado}$2`);
}

/**
 * Muda a hora de um break e reescreve a mesma hora nos marcadores
 * `# fundido:` que o precedem (O2-R4-1, 4.ª ronda). Antes, o
 * `editarHorario` do EditorMapa mudava só a hora do break e o
 * marcador ficava com a hora antiga: a fusão descartava-o e
 * inseria uma linha nova à hora antiga — o spot ia ao ar duas
 * vezes (ou o fantasma ficava à hora nova, se desprogramado).
 * Reescrever os marcadores imediatamente anteriores também cura
 * um descolamento pré-existente, se o marcador ainda estiver
 * colado à linha.
 */
export function editarHorarioBreakComMarcadoresFundidos(
  linhas: LinhaMapa[],
  indiceBreak: number,
  novoHorario: string,
): LinhaMapa[] {
  const inicio = inicioMarcadoresFundidos(linhas, indiceBreak);
  return linhas.map((linha, i) => {
    if (i === indiceBreak && linha.tipo === "break") return { ...linha, horario: novoHorario };
    if (i >= inicio && i < indiceBreak && linha.tipo === "comentario" && ehMarcadorFundido(linha.texto)) {
      return { ...linha, texto: reescreverHorarioMarcadorFundido(linha.texto, novoHorario) };
    }
    return linha;
  });
}

/**
 * Validação rápida do mapa (pré-visualização no editor).
 * NÃO verifica ficheiros em falta no disco — isso precisa do acesso
 * ao sistema de ficheiros e é feito pelo comando Tauri `validar_mapa`
 * (TODO: o `radio-core` ainda não expõe a resolução código → ficheiro;
 * ver README.md § "O que ficou como esqueleto / TODO").
 *
 * `codigosConhecidos` são os códigos personalizados registados
 * (AU-C4) — ver `parseMapaTxt`.
 */
export function validarMapaTxt(texto: string, codigosConhecidos: readonly string[] = []): Problema[] {
  const { problemas } = parseMapaTxt(texto, codigosConhecidos);
  return problemas;
}

/** Leitura BÁSICA de uma grade semanal (linhas BLOCO + itens fixos).
 * `codigosConhecidos` são os códigos personalizados registados
 * (AU-C4) — ver `parseMapaTxt`.
 *
 * Com a lista de `pastas` (e a `pastaBase`), o nome que vem no
 * `PASTA=` converte-se no código curto do editor (ver
 * `codigoPastaDeNome`); sem ela, o nome fica como está e a
 * Validação assinala-o como pasta não registada.
 *
 * A1: as linhas de itens fixos (`06:05 MUS:1234`, docs/FORMATO-TXT.md
 * §3.2) são devolvidas em `itensFixos` — nunca largadas em silêncio.
 * Linhas que não são BLOCO nem item válido dão erro em `problemas`.
 *
 * O `dia` é o dia a atribuir aos blocos e itens lidos (por omissão
 * `"seg"`): o `.txt` da grade não traz o dia — ele vem do NOME do
 * ficheiro (ver `diaDoFicheiro`). Quem chama passa o dia do
 * ficheiro, para abrir `ter.txt` não carregar a terça como segunda
 * (C6, bateria v0.2.0-beta.1). */
export function parseGradeTxt(
  texto: string,
  codigosConhecidos: readonly string[] = [],
  pastas?: readonly PastaRegistada[],
  pastaBase?: string,
  dia: DiaSemana = "seg",
): { blocos: BlocoGrade[]; itensFixos: ItemFixoGrade[]; problemas: Problema[] } {
  const blocos: BlocoGrade[] = [];
  const itensFixos: ItemFixoGrade[] = [];
  const problemas: Problema[] = [];
  const brutas = texto.replace(/\r\n/g, "\n").split("\n");

  brutas.forEach((bruta, indice) => {
    const numero = indice + 1;
    const linha = bruta.trim();
    if (linha === "" || linha.startsWith("#")) return;
    const matchBloco = linha.match(
      /^BLOCO\s+(\d{1,2}:\d{2})-(\d{1,2}:\d{2})\s*\|\s*PASTA=([A-Za-z0-9_./\\-]+)(.*)$/,
    );
    if (matchBloco) {
      const inicio = normalizarHorario(matchBloco[1]);
      const fim = normalizarHorario(matchBloco[2]);
      if (inicio === null || fim === null) {
        problemas.push({ nivel: "erro", linha: numero, mensagem: `Horário de bloco inválido: "${linha}".` });
        return;
      }
      // Segmentos opcionais em qualquer ordem (como o parser do
      // radio-core): REGRA=, MODO=, META=.
      let regra: RegraBloco = "sorteio";
      let modo: ModoBloco = "normal";
      const metas: Record<string, number> = {};
      const resto = (matchBloco[4] ?? "").trim();
      if (resto !== "") {
        const segmentos = resto.split("|").map((s) => s.trim()).filter(Boolean);
        for (const segmento of segmentos) {
          const matchSegmento = segmento.match(/^(REGRA|MODO|META)=(.+)$/);
          if (!matchSegmento) {
            problemas.push({ nivel: "erro", linha: numero, mensagem: `Segmento desconhecido no bloco: "${segmento}".` });
            continue;
          }
          const [, chave, valor] = matchSegmento;
          if (chave === "REGRA") {
            const candidata = valor.trim() as RegraBloco;
            if ((REGRAS_BLOCO as readonly string[]).includes(candidata)) {
              regra = candidata;
            } else {
              problemas.push({ nivel: "erro", linha: numero, mensagem: `Regra desconhecida: "${valor.trim()}".` });
            }
          } else if (chave === "MODO") {
            const candidato = modoBlocoDeTexto(valor.trim());
            if (candidato !== null) {
              modo = candidato;
            } else {
              problemas.push({ nivel: "erro", linha: numero, mensagem: `Modo desconhecido: "${valor.trim()}". Use normal, FIXO, DESCARTE ou LOCKED.` });
            }
          } else {
            valor.split(",").forEach((par) => {
              const [estilo, valorMeta] = par.split(":").map((p) => p.trim());
              const numeroMeta = Number.parseInt((valorMeta ?? "").replace("%", ""), 10);
              if (estilo && !Number.isNaN(numeroMeta)) metas[estilo] = numeroMeta;
            });
          }
        }
      }
      blocos.push({
        id: `bloco-${numero}`,
        dia,
        inicio,
        fim,
        // O `.txt` traz o NOME da pasta; o editor guarda o código
        // curto (ver `codigoPastaDeNome`). Sem a lista de pastas,
        // o nome fica como está.
        pasta: codigoPastaDeNome(matchBloco[3], pastas, pastaBase) ?? matchBloco[3],
        regra,
        modo,
        metas,
      });
      return;
    }
    // Item fixo da grade (ex.: "06:05 MUS:1234") — aceite e guardado
    // em `itensFixos` (A1): o editor preserva-o na volta abrir → guardar.
    const matchItem = linha.match(/^(\d{1,2}:\d{2})\s+(.+)$/);
    if (matchItem) {
      const horario = normalizarHorario(matchItem[1]);
      if (horario === null) {
        problemas.push({ nivel: "erro", linha: numero, mensagem: `Horário inválido: "${matchItem[1]}". Use HH:MM (ex.: 06:05).` });
        return;
      }
      const itens = matchItem[2]
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== "");
      if (itens.length === 0) {
        problemas.push({ nivel: "erro", linha: numero, mensagem: `Item fixo das ${horario} sem itens.` });
        return;
      }
      itens.forEach((item) => {
        if (item.trim().toUpperCase() === "TEMP") {
          problemas.push({
            nivel: "erro",
            linha: numero,
            mensagem: `Código TEMP descontinuado: a leitura de temperatura foi removida a pedido da emissora (08/12/2026); retire TEMP da grade.`,
          });
        } else if (ehRefraoNaoSuportado(item)) {
          problemas.push({
            nivel: "erro",
            linha: numero,
            mensagem: `Refrão (-R) ainda não suportado: "${item}" é erro de validação — retire o sufixo -R (ex.: MUS:1234).`,
          });
        } else if (
          !ehCodigoReservado(item) &&
          !ehCodigoNumerico(item) &&
          !ehItemPrefixado(item) &&
          !ehCodigoPersonalizadoConhecido(item, codigosConhecidos)
        ) {
          problemas.push({ nivel: "erro", linha: numero, mensagem: `Código desconhecido: "${item}".` });
        }
      });
      itensFixos.push({ id: `item-fixo-${numero}`, dia, horario, itens });
      return;
    }
    problemas.push({
      nivel: "erro",
      linha: numero,
      mensagem: `Linha não reconhecida: "${linha}". Use "BLOCO HH:MM-HH:MM | PASTA=... | REGRA=..." ou "HH:MM MUS:código".`,
    });
  });

  return { blocos, itensFixos, problemas };
}

/**
 * Gera o texto da grade de UM dia a partir dos blocos e dos itens fixos
 * do editor. Blocos e itens fixos saem por ordem cronológica (em caso
 * de empate, o bloco primeiro) — a volta abrir → guardar preserva os
 * itens fixos (A1).
 *
 * Com a lista de `pastas` (e a `pastaBase`), o `PASTA=` escreve o
 * NOME da pasta (gramática §5.1 — é o que o motor resolve no ar);
 * sem ela, escreve o código curto do editor, como antes. */
export function gerarGradeTxt(
  dia: DiaSemana,
  blocos: BlocoGrade[],
  itensFixos: ItemFixoGrade[] = [],
  pastas?: readonly PastaRegistada[],
  pastaBase?: string,
): string {
  const cabecalho = [
    `# Grade musical — ${NOME_DIA[dia].toLowerCase()}`,
    `# BLOCO HH:MM-HH:MM | PASTA=<nome> | REGRA=<regra> | META=<estilo>:<n> | MODO=<modo>`,
    `# REGRA: sorteio | sequencial | sem_repetir_2h | sem_repetir_artista_1h`,
    `# MODO: normal | FIXO | DESCARTE | LOCKED (sem MODO=, o bloco é normal)`,
    ``,
  ];
  type LinhaGerada = { tempo: string; blocoPrimeiro: boolean; texto: string };
  const linhas: LinhaGerada[] = [];
  blocos
    .filter((bloco) => bloco.dia === dia)
    .forEach((bloco) => {
      const metas = Object.entries(bloco.metas)
        .map(([estilo, valor]) => `${estilo}:${valor}%`)
        .join(",");
      const meta = metas ? ` | META=${metas}` : "";
      const modo = bloco.modo && bloco.modo !== "normal" ? ` | MODO=${modoBlocoParaTexto(bloco.modo)}` : "";
      linhas.push({
        tempo: bloco.inicio,
        blocoPrimeiro: true,
        texto: `BLOCO ${bloco.inicio}-${bloco.fim} | PASTA=${nomePastaParaGrade(bloco.pasta, pastas, pastaBase)} | REGRA=${bloco.regra}${meta}${modo}`,
      });
    });
  itensFixos
    .filter((item) => item.dia === dia)
    .forEach((item) => {
      linhas.push({
        tempo: item.horario,
        blocoPrimeiro: false,
        texto: `${item.horario} ${item.itens.join(", ")}`,
      });
    });
  linhas.sort((a, b) => {
    const porTempo = a.tempo.localeCompare(b.tempo);
    if (porTempo !== 0) return porTempo;
    if (a.blocoPrimeiro === b.blocoPrimeiro) return 0;
    return a.blocoPrimeiro ? -1 : 1;
  });
  return [...cabecalho, ...linhas.map((l) => l.texto)].join("\n") + "\n";
}

// N1 (3a bateria): detetarConteudoMisto e ehLinhaBloco foram
// removidos — classificavam qualquer linha HH:MM como "linha de
// mapa", por isso uma grade valida BLOCO + itens fixos era
// detetada como mista e o EditorMapa bloqueava-a, quando o
// backend (parser canonico) aceita o mesmo conteudo. A decisao
// de o que e valido e do parser canonico, nao de uma funcao TS.

/** Converte "HH:MM" em minutos desde as 00:00 ("24:00" vale 1440). */
export function horarioParaMinutos(horario: string): number | null {
  const normalizado = normalizarHorario(horario);
  if (normalizado === null && horario !== "24:00") return null;
  if (horario === "24:00") return 24 * 60;
  const [h, m] = (normalizado as string).split(":").map(Number);
  return h * 60 + m;
}

/** Converte minutos desde as 00:00 em "HH:MM" (1440 vale "24:00"). */
export function minutosParaHorario(minutos: number): string {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Dia da semana (seg..dom) de uma data. */
export function diaDaSemana(data: Date): DiaSemana {
  return DIAS_SEMANA[(data.getDay() + 6) % 7];
}

/**
 * Dia da semana a partir do NOME de um ficheiro de grade/mapa
 * (C6, bateria v0.2.0-beta.1): `ter.txt` → `ter`,
 * `2026-12-08-ter.txt` → `ter`, `Mapas/2026-12-09-qua.txt` →
 * `qua`. O2-N4 (2.ª ronda): um nome só de data
 * (`AAAA-MM-DD.txt`) também diz o dia — o dia da semana
 * calcula-se a partir da DATA no nome, em UTC (o dia é o da
 * data, não o do relógio local). Nomes sem dia nem data
 * (`08.txt`, `mapa.txt`, ou um nome à escolha do operador)
 * devolvem `null` — aí o dia continua a ser o seleccionado na
 * UI, porque o ficheiro não diz qual é.
 */
export function diaDoFicheiro(caminho: string): DiaSemana | null {
  const nome = caminho
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .pop() ?? "";
  const semExtensao = nome.replace(/\.txt$/i, "");
  // `<dia>` ou `AAAA-MM-DD-<dia>`.
  const partes = semExtensao.split("-");
  const candidato = partes[partes.length - 1]?.toLowerCase() ?? "";
  if ((DIAS_SEMANA as readonly string[]).includes(candidato)) {
    return candidato as DiaSemana;
  }
  // O2-N4: só a data (`AAAA-MM-DD`) — o dia da semana é o dessa
  // data, calculado em UTC para o fuso local não o trocar. Data
  // inválida (ex.: `2026-13-40`) → `null`.
  const data = /^(\d{4})-(\d{2})-(\d{2})$/.exec(semExtensao);
  if (data) {
    const ano = Number(data[1]);
    const mes = Number(data[2]);
    const diaMes = Number(data[3]);
    const dt = new Date(Date.UTC(ano, mes - 1, diaMes));
    if (
      dt.getUTCFullYear() === ano &&
      dt.getUTCMonth() === mes - 1 &&
      dt.getUTCDate() === diaMes
    ) {
      return DIAS_SEMANA[(dt.getUTCDay() + 6) % 7];
    }
  }
  return null;
}

/** Junta a pasta base a um caminho relativo (sem duplicar a barra). */
function juntarCaminho(pastaBase: string, relativo: string): string {
  const base = pastaBase.trim().replace(/[/\\]+$/, "");
  return `${base}/${relativo}`;
}

/**
 * Caminho por omissão da grade de um dia (AU-M20, DOC-M8):
 * `<pasta base>/Grades/Grade-Semanal/<dia>.txt` (ex.:
 * `Grades/Grade-Semanal/seg.txt`) — é o segundo sítio onde o
 * Play It! procura a grade do dia (`sugerir_grade_do_dia`, em
 * play-it/src-tauri/src/agendador.rs: procura em `Grades/` e
 * depois em `Grades/Grade-Semanal/`). O nome antigo,
 * `Grades/Semanal/`, nunca era procurado pelo Play It!: uma grade
 * publicada aí ficava invisível no ar.
 */
export function caminhoGradePadrao(pastaBase: string, dia: DiaSemana): string {
  return juntarCaminho(pastaBase, `Grades/Grade-Semanal/${dia}.txt`);
}

/**
 * Caminho por omissão do mapa do dia (AU-M20):
 * `<pasta base>/Mapas/<AAAA-MM-DD>-<dia>.txt` (ex.: `Mapas/2026-12-08-seg.txt`).
 * A data é a do PC do operador, por omissão hoje.
 */
export function caminhoMapaPadrao(pastaBase: string, data: Date = new Date()): string {
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, "0");
  const diaMes = String(data.getDate()).padStart(2, "0");
  return juntarCaminho(pastaBase, `Mapas/${ano}-${mes}-${diaMes}-${diaDaSemana(data)}.txt`);
}

/**
 * Deteta buracos (intervalos sem cobertura) no dia (AU-M17).
 *
 * O dia é 00:00–24:00: um buraco no início (primeiro bloco depois
 * das 00:00) e um buraco no fim (último bloco antes das 24:00)
 * também são assinalados — antes, só se comparavam blocos
 * consecutivos e uma grade 06:00–22:00 parecia completa.
 *
 * Um bloco noturno (fim ≤ início, travessia da meia-noite — AU-A13)
 * cobre [início, 24:00) e [00:00, fim); um bloco vazio (fim =
 * início) não cobre nada. Sobreposições são fundidas antes de
 * procurar os buracos.
 */
/**
 * Encontra os buracos (intervalos sem cobertura) de um dia, a partir
 * dos blocos. N5 (3ª bateria): um dia SÓ com itens fixos (sem blocos)
 * é uma grade válida — NÃO é um buraco de 24 h. Sem blocos mas com
 * itens fixos, não há buracos a reportar (os intervalos entre os
 * itens fixos não são "buracos de bloco": o ar entre eles é
 * emergência/silêncio, não falta de grade). Um dia sem blocos nem
 * itens fixos continua a dar o buraco 00:00–24:00.
 */
export function encontrarBuracos(blocos: BlocoGrade[], itensFixos: ItemFixoGrade[] = []): Array<{ inicio: string; fim: string }> {
  if (blocos.length === 0 && itensFixos.length > 0) return [];
  const intervalos: Array<[number, number]> = [];
  for (const bloco of blocos) {
    const inicio = horarioParaMinutos(bloco.inicio);
    const fim = horarioParaMinutos(bloco.fim);
    if (inicio === null || fim === null) continue;
    if (fim > inicio) {
      intervalos.push([inicio, fim]);
    } else if (fim < inicio) {
      intervalos.push([inicio, 24 * 60]);
      intervalos.push([0, fim]);
    }
  }
  intervalos.sort((a, b) => a[0] - b[0]);
  const fundidos: Array<[number, number]> = [];
  for (const [inicio, fim] of intervalos) {
    const ultimo = fundidos[fundidos.length - 1];
    if (ultimo && inicio <= ultimo[1]) {
      ultimo[1] = Math.max(ultimo[1], fim);
    } else {
      fundidos.push([inicio, fim]);
    }
  }
  const buracos: Array<{ inicio: string; fim: string }> = [];
  let cursor = 0;
  for (const [inicio, fim] of fundidos) {
    if (inicio > cursor) {
      buracos.push({ inicio: minutosParaHorario(cursor), fim: minutosParaHorario(inicio) });
    }
    cursor = Math.max(cursor, fim);
  }
  if (cursor < 24 * 60) {
    buracos.push({ inicio: minutosParaHorario(cursor), fim: "24:00" });
  }
  return buracos;
}

/**
 * Deteta sobreposições entre blocos do mesmo dia (M3).
 *
 * Compara em minutos — nunca strings — com a mesma expansão de
 * travessia da meia-noite que o `encontrarBuracos` já usa: um bloco
 * noturno (fim ≤ início) cobre [início, 24:00) e [00:00, fim); um
 * bloco vazio (fim = início) não cobre nada. Antes, a comparação de
 * strings não detetava `22:00–06:00` vs `23:00–23:30` nem vs
 * `05:00–07:00` (ambos davam `[]`). Cada par sobreposto aparece uma
 * só vez, mesmo que se sobreponha nos dois lados da meia-noite.
 */
export function encontrarSobreposicoes(blocos: BlocoGrade[]): Array<{ a: BlocoGrade; b: BlocoGrade }> {
  const expandido = blocos.map((bloco) => {
    const inicio = horarioParaMinutos(bloco.inicio);
    const fim = horarioParaMinutos(bloco.fim);
    const intervalos: Array<[number, number]> = [];
    if (inicio !== null && fim !== null) {
      if (fim > inicio) {
        intervalos.push([inicio, fim]);
      } else if (fim < inicio) {
        intervalos.push([inicio, 24 * 60]);
        intervalos.push([0, fim]);
      }
    }
    return { bloco, intervalos };
  });
  const resultado: Array<{ a: BlocoGrade; b: BlocoGrade }> = [];
  for (let i = 0; i < expandido.length; i++) {
    for (let j = i + 1; j < expandido.length; j++) {
      const sobrepoe = expandido[i].intervalos.some(([a0, a1]) =>
        expandido[j].intervalos.some(([b0, b1]) => a0 < b1 && b0 < a1),
      );
      if (sobrepoe) resultado.push({ a: expandido[i].bloco, b: expandido[j].bloco });
    }
  }
  return resultado;
}
