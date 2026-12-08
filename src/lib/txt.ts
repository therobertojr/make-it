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
 * Comentários (`# ...`) e a ordem das linhas são preservados: o
 * modelo de dados guarda as linhas tal como estão no ficheiro
 * (comentário, linha vazia ou break) e só reescreve as linhas que
 * o operador editou.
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

/** Regras de sorteio de um bloco musical (ver docs/FORMATO-TXT.md §3.1). */
export const REGRAS_BLOCO = [
  "sorteio",
  "sequencial",
  "sem_repetir_2h",
  "sem_repetir_artista_1h",
] as const;
export type RegraBloco = (typeof REGRAS_BLOCO)[number];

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
  /** Metas por estilo, ex.: { sertanejo: 40, pop: 30, mpb: 30 } (em %). */
  metas: Record<string, number>;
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
 * Leitura BÁSICA de um mapa comercial (pré-visualização).
 * Não substitui o parser do `radio-core`: ignora pormenores de
 * validação que só o parser canónico conhece e nunca decide sozinha
 * se o ficheiro vai ao ar.
 */
export function parseMapaTxt(texto: string): { linhas: LinhaMapa[]; problemas: Problema[] } {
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
      } else if (!ehCodigoReservado(item) && !ehCodigoNumerico(item) && !ehItemPrefixado(item)) {
        problemas.push({
          nivel: "erro",
          linha: numero,
          mensagem: `Código desconhecido: "${item}". Códigos válidos: número de comercial, VH, VHC, HC, MUS:, TRILHA: ou TEXTO:.`,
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
 */
export function validarMapaTxt(texto: string): Problema[] {
  const { problemas } = parseMapaTxt(texto);
  return problemas;
}

/** Leitura BÁSICA de uma grade semanal (linhas BLOCO + itens MUS:). */
export function parseGradeTxt(texto: string): { blocos: BlocoGrade[]; problemas: Problema[] } {
  const blocos: BlocoGrade[] = [];
  const problemas: Problema[] = [];
  const brutas = texto.replace(/\r\n/g, "\n").split("\n");

  brutas.forEach((bruta, indice) => {
    const numero = indice + 1;
    const linha = bruta.trim();
    if (linha === "" || linha.startsWith("#")) return;
    const matchBloco = linha.match(
      /^BLOCO\s+(\d{1,2}:\d{2})-(\d{1,2}:\d{2})\s*\|\s*PASTA=([A-Za-z0-9_]+)(?:\s*\|\s*REGRA=([a-z0-9_]+))?(?:\s*\|\s*META=(.+))?$/,
    );
    if (matchBloco) {
      const inicio = normalizarHorario(matchBloco[1]);
      const fim = normalizarHorario(matchBloco[2]);
      if (inicio === null || fim === null) {
        problemas.push({ nivel: "erro", linha: numero, mensagem: `Horário de bloco inválido: "${linha}".` });
        return;
      }
      const regra = (matchBloco[4] ?? "sorteio") as RegraBloco;
      if (!(REGRAS_BLOCO as readonly string[]).includes(regra)) {
        problemas.push({ nivel: "erro", linha: numero, mensagem: `Regra desconhecida: "${regra}".` });
      }
      const metas: Record<string, number> = {};
      if (matchBloco[5]) {
        matchBloco[5].split(",").forEach((par) => {
          const [estilo, valor] = par.split(":").map((p) => p.trim());
          const numeroMeta = Number.parseInt((valor ?? "").replace("%", ""), 10);
          if (estilo && !Number.isNaN(numeroMeta)) metas[estilo] = numeroMeta;
        });
      }
      blocos.push({
        id: `bloco-${numero}`,
        dia: "seg", // o dia vem do nome do ficheiro (seg.txt); ver gerarGradeTxt.
        inicio,
        fim,
        pasta: matchBloco[3],
        regra: (REGRAS_BLOCO as readonly string[]).includes(regra) ? regra : "sorteio",
        metas,
      });
      return;
    }
    // Item fixo da grade (ex.: "06:05 MUS:1234") — aceite, sem validação de bloco.
    const matchItem = linha.match(/^(\d{1,2}:\d{2})\s+(.+)$/);
    if (matchItem) {
      matchItem[2]
        .split(",")
        .map((item) => item.trim())
        .forEach((item) => {
          if (!ehCodigoReservado(item) && !ehCodigoNumerico(item) && !ehItemPrefixado(item)) {
            problemas.push({ nivel: "erro", linha: numero, mensagem: `Código desconhecido: "${item}".` });
          }
        });
      return;
    }
    problemas.push({
      nivel: "erro",
      linha: numero,
      mensagem: `Linha não reconhecida: "${linha}". Use "BLOCO HH:MM-HH:MM | PASTA=... | REGRA=..." ou "HH:MM MUS:código".`,
    });
  });

  return { blocos, problemas };
}

/** Gera o texto da grade de UM dia a partir dos blocos do editor. */
export function gerarGradeTxt(dia: DiaSemana, blocos: BlocoGrade[]): string {
  const cabecalho = [
    `# Grade musical — ${NOME_DIA[dia].toLowerCase()}`,
    `# BLOCO HH:MM-HH:MM | PASTA=<nome> | REGRA=<regra> | META=<estilo>:<n>`,
    `# REGRA: sorteio | sequencial | sem_repetir_2h | sem_repetir_artista_1h`,
    ``,
  ];
  const doDia = blocos
    .filter((bloco) => bloco.dia === dia)
    .sort((a, b) => a.inicio.localeCompare(b.inicio));
  const corpo = doDia.map((bloco) => {
    const metas = Object.entries(bloco.metas)
      .map(([estilo, valor]) => `${estilo}:${valor}%`)
      .join(",");
    const meta = metas ? ` | META=${metas}` : "";
    return `BLOCO ${bloco.inicio}-${bloco.fim} | PASTA=${bloco.pasta} | REGRA=${bloco.regra}${meta}`;
  });
  return [...cabecalho, ...corpo].join("\n") + "\n";
}

/** Deteta buracos (intervalos sem cobertura) entre blocos ordenados. */
export function encontrarBuracos(blocos: BlocoGrade[]): Array<{ inicio: string; fim: string }> {
  const ordenados = [...blocos].sort((a, b) => a.inicio.localeCompare(b.inicio));
  const buracos: Array<{ inicio: string; fim: string }> = [];
  for (let i = 0; i + 1 < ordenados.length; i++) {
    if (ordenados[i].fim < ordenados[i + 1].inicio) {
      buracos.push({ inicio: ordenados[i].fim, fim: ordenados[i + 1].inicio });
    }
  }
  return buracos;
}

/** Deteta sobreposições entre blocos do mesmo dia. */
export function encontrarSobreposicoes(blocos: BlocoGrade[]): Array<{ a: BlocoGrade; b: BlocoGrade }> {
  const ordenados = [...blocos].sort((a, b) => a.inicio.localeCompare(b.inicio));
  const resultado: Array<{ a: BlocoGrade; b: BlocoGrade }> = [];
  for (let i = 0; i + 1 < ordenados.length; i++) {
    if (ordenados[i].fim > ordenados[i + 1].inicio) {
      resultado.push({ a: ordenados[i], b: ordenados[i + 1] });
    }
  }
  return resultado;
}
