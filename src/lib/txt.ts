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
 * A1: as linhas de itens fixos (`06:05 MUS:1234`, docs/FORMATO-TXT.md
 * §3.2) são devolvidas em `itensFixos` — nunca largadas em silêncio.
 * Linhas que não são BLOCO nem item válido dão erro em `problemas`. */
export function parseGradeTxt(
  texto: string,
  codigosConhecidos: readonly string[] = [],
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
      /^BLOCO\s+(\d{1,2}:\d{2})-(\d{1,2}:\d{2})\s*\|\s*PASTA=([A-Za-z0-9_]+)(.*)$/,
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
        dia: "seg", // o dia vem do nome do ficheiro (seg.txt); ver gerarGradeTxt.
        inicio,
        fim,
        pasta: matchBloco[3],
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
      itensFixos.push({ id: `item-fixo-${numero}`, dia: "seg", horario, itens });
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
 * itens fixos (A1). */
export function gerarGradeTxt(dia: DiaSemana, blocos: BlocoGrade[], itensFixos: ItemFixoGrade[] = []): string {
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
        texto: `BLOCO ${bloco.inicio}-${bloco.fim} | PASTA=${bloco.pasta} | REGRA=${bloco.regra}${meta}${modo}`,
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
