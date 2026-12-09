/**
 * src/lib/comercial.ts — cadastro comercial (OPEC mínimo, P0-11):
 * clientes, contratos e programação por calendário.
 *
 * Espelha os módulos `clientes.rs` / `contratos.rs` do `radio-core`
 * (mesmos campos, mesmas regras, mesmos ficheiros JSON na pasta
 * base — `clientes.json` e `contratos.json`). A validação dos
 * cadastros é a canónica do Rust e corre no backend, nos comandos
 * Tauri dedicados (`listar/guardar_clientes`, `listar/guardar_contratos`):
 * a persistência já não passa por `ler_mapa` / `escrever_mapa`
 * (que validam o conteúdo como mapa/grade e devolviam avisos de
 * parser ao guardar JSON).
 *
 * A geração do mapa do dia (`gerarMapaDia` / `formatarMapaDia`)
 * continua espelhada aqui em TypeScript, mas SÓ como pré-visualização:
 * a pré-visualização corre sobre os contratos em memória (incluindo
 * edições ainda não guardadas) e tem de funcionar sem Tauri
 * (`npm run dev:web`). A geração canónica vive no Rust e é ela que
 * a tela "Programar contrato" usa ao guardar (`gerarMapaDia` em
 * `./api`, que lê os contratos em disco): se o texto do backend
 * diferir da pré-visualização, a gravação aborta com erro em vez de
 * guardar um mapa que o operador não viu.
 */
import {
  guardarClientes as guardarClientesBackend,
  guardarContratos as guardarContratosBackend,
  listarClientes,
  listarContratos,
} from "./api";

/** Os 15 campos do cadastro de clientes (§3.2 C1). */
export interface Cliente {
  /** Id interno (`"CLI-0001"`, …) — não é o código do mapa. */
  id: string;
  nome: string;
  local_cobranca: string;
  razao_social: string;
  contato: string;
  classe: string;
  endereco: string;
  telefones: string;
  fax: string;
  bairro: string;
  email: string;
  cep: string;
  cidade: string;
  uf: string;
  cnpj: string;
  inscricao_estadual: string;
}

/** Um cliente novo, sem id (o id é atribuído ao guardar). */
export type ClienteNovo = Omit<Cliente, "id">;

export function clienteVazio(): ClienteNovo {
  return {
    nome: "",
    local_cobranca: "",
    razao_social: "",
    contato: "",
    classe: "",
    endereco: "",
    telefones: "",
    fax: "",
    bairro: "",
    email: "",
    cep: "",
    cidade: "",
    uf: "",
    cnpj: "",
    inscricao_estadual: "",
  };
}

/** Paridade dos dias a programar (dias do mês). */
export type Paridade = "todos" | "pares" | "impares";

export const ROTULO_PARIDADE: Record<Paridade, string> = {
  todos: "Todos os dias",
  pares: "Só dias pares",
  impares: "Só dias ímpares",
};

/** Uma programação de um contrato (calendário). */
export interface ProgramacaoContrato {
  /** Primeiro dia do período (`AAAA-MM-DD`). */
  data_inicio: string;
  /** Último dia do período (`AAAA-MM-DD`, incluído). */
  data_fim: string;
  /** Nº de inserções por dia ("Lançar") = nº de horários. */
  insercoes_por_dia: number;
  /** Dias da semana, 0 = domingo … 6 = sábado. */
  dias_semana: boolean[];
  paridade: Paridade;
  /** Horários do dia (`HH:MM`), ordenados. */
  horarios: string[];
}

/** Um contrato do cadastro comercial (§3.2 C2). */
export interface Contrato {
  /**
   * ID do contrato — é o código que vai para o mapa do dia e o
   * código do(s) spot(s) registado(s) em `registos.json` (ex.: o
   * contrato `"55"` usa os spots registados com o código `"55"`;
   * o resolvedor sorteia entre eles — o rodízio de comerciais).
   * Único entre os contratos.
   */
  id: string;
  /** Id do cliente (`Cliente.id`). */
  cliente_id: string;
  titulo: string;
  categoria: string;
  /** Início da validade (`AAAA-MM-DD`). */
  valido_de: string;
  /** Fim da validade (`AAAA-MM-DD`, incluído). */
  valido_ate: string;
  agente: string;
  agencia: string;
  ramo: string;
  /** Total de inserções contratadas. */
  total_insercoes: number;
  programacao: ProgramacaoContrato[];
}

export function contratoVazio(clienteId: string): Omit<Contrato, "programacao"> {
  return {
    id: "",
    cliente_id: clienteId,
    titulo: "",
    categoria: "",
    valido_de: "",
    valido_ate: "",
    agente: "",
    agencia: "",
    ramo: "",
    total_insercoes: 0,
  };
}

// ─── Datas (`AAAA-MM-DD`, sem depender do fuso do PC) ───────────────

export const DIAS_SEMANA_CURTO = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

/** `true` se a string é uma data `AAAA-MM-DD` de calendário real. */
export function dataValida(data: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data.trim());
  if (!m) return false;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1) return false;
  const bissexto = (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
  const diasNoMes = [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
  return dia <= diasNoMes;
}

/** Dia da semana de uma data: 0 = domingo … 6 = sábado (UTC, para
 * o fuso do PC não deslocar o dia). */
export function diaDaSemana(data: string): number {
  const [ano, mes, dia] = data.split("-").map(Number);
  return new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
}

/** Dia do mês (1–31) de uma data `AAAA-MM-DD`. */
export function diaDoMes(data: string): number {
  return Number(data.split("-")[2]);
}

/** A data de hoje em `AAAA-MM-DD` (hora local da emissora). */
export function hojeISO(): string {
  const agora = new Date();
  const ano = agora.getFullYear();
  const mes = String(agora.getMonth() + 1).padStart(2, "0");
  const dia = String(agora.getDate()).padStart(2, "0");
  return `${ano}-${mes}-${dia}`;
}

/** Avança uma data `AAAA-MM-DD` um dia (calendário real, UTC). */
export function proximoDia(data: string): string {
  const [ano, mes, dia] = data.split("-").map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia + 1));
  const a = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${a}-${m}-${dd}`;
}

/** `true` se a string é um horário `HH:MM` (00:00–23:59). */
export function horaValida(hora: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(hora.trim());
  if (!m) return false;
  return Number(m[1]) <= 23 && Number(m[2]) <= 59;
}

// ─── Validação (espelho das regras do Rust) ─────────────────────────

/** Códigos reservados — não podem ser ID de contrato. */
const CODIGOS_RESERVADOS = ["VH", "VHC", "HC", "TEMP"];

/**
 * Valida um ID de contrato com as regras de código de ficheiro
 * (`A–Z0–9`, máx. 10 caracteres, sem reservados) e devolve-o
 * normalizado, ou a mensagem de erro. Os zeros à esquerda dos
 * numéricos são ignorados (`"0055"` é o mesmo ID que `"55"`).
 */
export function validarIdContrato(id: string): { id?: string; erro?: string } {
  const normalizado = id.trim().toUpperCase();
  if (normalizado === "") return { erro: "O ID do contrato não pode estar vazio." };
  if (normalizado.length > 10) {
    return { erro: `O ID ${JSON.stringify(normalizado)} tem mais de 10 caracteres.` };
  }
  if (!/^[A-Z0-9]+$/.test(normalizado)) {
    return {
      erro: `O ID ${JSON.stringify(normalizado)} é inválido: só são permitidas letras A–Z e dígitos 0–9, sem espaços nem símbolos.`,
    };
  }
  if (CODIGOS_RESERVADOS.includes(normalizado)) {
    return {
      erro: `O ID ${JSON.stringify(normalizado)} é reservado (VH / VHC / HC / TEMP) e não pode ser usado num contrato.`,
    };
  }
  if (/^\d+$/.test(normalizado)) {
    const semZeros = normalizado.replace(/^0+/, "");
    return { id: semZeros === "" ? "0" : semZeros };
  }
  return { id: normalizado };
}

/** Valida os dados de um contrato (sem a programação). Devolve a
 * mensagem de erro ou `null` quando está válido. */
export function validarContrato(
  contrato: Omit<Contrato, "programacao">,
  contratos: Contrato[],
  aEditarId?: string,
): string | null {
  const { id, erro } = validarIdContrato(contrato.id);
  if (erro) return erro;
  const duplicado = contratos.some(
    (c) => c.id === id && c.id !== aEditarId,
  );
  if (duplicado) {
    return `Já existe um contrato com o ID ${JSON.stringify(id)} (o ID é o código que vai para o mapa — tem de ser único). Escolha outro ID.`;
  }
  if (contrato.cliente_id.trim() === "") return "O contrato tem de pertencer a um cliente.";
  if (contrato.titulo.trim() === "") return "O título do contrato não pode estar vazio.";
  if (!dataValida(contrato.valido_de)) {
    return `A data ${JSON.stringify(contrato.valido_de)} é inválida: use o formato AAAA-MM-DD (ex.: 2026-12-01).`;
  }
  if (!dataValida(contrato.valido_ate)) {
    return `A data ${JSON.stringify(contrato.valido_ate)} é inválida: use o formato AAAA-MM-DD (ex.: 2026-12-31).`;
  }
  if (contrato.valido_ate < contrato.valido_de) {
    return "A validade termina antes de começar: o fim tem de ser igual ou posterior ao início.";
  }
  if (!Number.isInteger(contrato.total_insercoes) || contrato.total_insercoes < 1) {
    return "O total de inserções contratadas tem de ser pelo menos 1.";
  }
  return null;
}

/** Valida uma programação (espelho de `ProgramacaoContrato::nova`).
 * Devolve a programação normalizada (horários ordenados, sem
 * duplicados) ou a mensagem de erro. */
export function validarProgramacao(
  prog: ProgramacaoContrato,
  contrato?: Contrato,
): { programacao?: ProgramacaoContrato; erro?: string } {
  if (!dataValida(prog.data_inicio) || !dataValida(prog.data_fim)) {
    return { erro: "As datas da programação são inválidas: use o formato AAAA-MM-DD." };
  }
  if (prog.data_fim < prog.data_inicio) {
    return {
      erro: "A programação termina antes de começar: a data de fim tem de ser igual ou posterior à de início.",
    };
  }
  if (!Number.isInteger(prog.insercoes_por_dia) || prog.insercoes_por_dia < 1) {
    return { erro: "O nº de inserções por dia («Lançar») tem de ser pelo menos 1." };
  }
  if (!prog.dias_semana.some(Boolean)) {
    return { erro: "Escolha pelo menos um dia da semana (Dom–Sáb) para programar o contrato." };
  }
  for (const h of prog.horarios) {
    if (!horaValida(h)) {
      return { erro: `O horário ${JSON.stringify(h)} é inválido: use o formato HH:MM (ex.: 07:00).` };
    }
  }
  const horarios = [...new Set(prog.horarios.map((h) => h.trim()))].sort();
  if (horarios.length !== prog.insercoes_por_dia) {
    return {
      erro: `Escolheu ${horarios.length} horário(s), mas o "Lançar" é ${prog.insercoes_por_dia} inserção(ões) por dia: o nº de horários tem de ser igual ao nº de inserções por dia.`,
    };
  }
  if (contrato && (prog.data_inicio < contrato.valido_de || prog.data_fim > contrato.valido_ate)) {
    return {
      erro: `A programação (${prog.data_inicio} a ${prog.data_fim}) sai da validade do contrato (${contrato.valido_de} a ${contrato.valido_ate}): programe só dentro da vigência.`,
    };
  }
  return { programacao: { ...prog, horarios } };
}

// ─── Geração do mapa do dia (espelho de `contratos.rs`) ─────────────

/** Uma inserção do mapa do dia. */
export interface InsercaoMapa {
  hora: string;
  codigo: string;
  contrato_id: string;
  titulo: string;
}

/** `true` se a programação cobre a data (período + dia da semana +
 * paridade). */
export function programacaoCobreData(prog: ProgramacaoContrato, data: string): boolean {
  if (data < prog.data_inicio || data > prog.data_fim) return false;
  if (!prog.dias_semana[diaDaSemana(data)]) return false;
  const dia = diaDoMes(data);
  if (prog.paridade === "pares") return dia % 2 === 0;
  if (prog.paridade === "impares") return dia % 2 === 1;
  return true;
}

/** `true` se o contrato está dentro da validade na data. */
export function contratoVigenteEm(contrato: Contrato, data: string): boolean {
  return data >= contrato.valido_de && data <= contrato.valido_ate;
}

/**
 * Gera as inserções do mapa do dia para a data: recolhe as
 * inserções programadas de todos os contratos activos nessa data
 * (validade + período + dia da semana + par/ímpar), ordenadas por
 * hora (em caso de empate, por código).
 */
export function gerarMapaDia(data: string, contratos: Contrato[]): InsercaoMapa[] {
  if (!dataValida(data)) return [];
  const insercoes: InsercaoMapa[] = [];
  for (const contrato of contratos) {
    if (!contratoVigenteEm(contrato, data)) continue;
    for (const prog of contrato.programacao) {
      if (!programacaoCobreData(prog, data)) continue;
      for (const hora of prog.horarios) {
        insercoes.push({ hora, codigo: contrato.id, contrato_id: contrato.id, titulo: contrato.titulo });
      }
    }
  }
  insercoes.sort((a, b) => (a.hora < b.hora ? -1 : a.hora > b.hora ? 1 : a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0));
  return insercoes;
}

/** Nº de dias do período cobertos por uma programação. */
export function diasCobertos(prog: ProgramacaoContrato): number {
  let total = 0;
  let data = prog.data_inicio;
  for (;;) {
    if (programacaoCobreData(prog, data)) total += 1;
    if (data === prog.data_fim) break;
    data = proximoDia(data);
  }
  return total;
}

/** Nº total de inserções programadas de um contrato (para comparar
 * com o total contratado). */
export function insercoesProgramadas(contrato: Contrato): number {
  return contrato.programacao.reduce(
    (soma, prog) => soma + diasCobertos(prog) * prog.horarios.length,
    0,
  );
}

/**
 * Formata as inserções do dia como ficheiro `.txt` do mapa
 * comercial: uma linha por inserção (`"HH:MM <código>"`), com um
 * comentário de cabeçalho com a data.
 */
export function formatarMapaDia(data: string, insercoes: InsercaoMapa[]): string {
  let texto = `# Mapa comercial — ${data} (gerado pelo Make It! a partir dos contratos programados)\n`;
  for (const insercao of insercoes) {
    texto += `${insercao.hora} ${insercao.codigo}\n`;
  }
  return texto;
}

/**
 * Nome do ficheiro órfão do mapa comercial do dia
 * (`comercial-AAAA-MM-DD.txt`) — o nome que o Make It! escrevia
 * antes da fusão (C7, bateria v0.2.0-beta.1). Já NÃO se usa para
 * guardar: "Guardar mapa do dia" escreve o mapa do dia (o principal
 * existente, ou `AAAA-MM-DD.txt`). Mantém-se para reconhecer os
 * ficheiros órfãos que já existam no disco — o Play It! ainda os
 * sugere como último recurso na ordem de busca do mapa do dia.
 */
export function nomeFicheiroMapaDia(data: string): string {
  return `comercial-${data}.txt`;
}

// ─── Persistência (clientes.json / contratos.json na pasta base) ────
//
// Comandos Tauri dedicados (`listar/guardar_clientes`,
// `listar/guardar_contratos`): o JSON vive no backend, com a
// validação canónica do `radio-core`. Ficheiro inexistente → lista
// vazia; ficheiro inválido → erro do backend (nunca uma lista vazia
// em silêncio). Sem Tauri (navegador), não há persistência em
// ficheiro: as telas trabalham só em memória.

/** Lê o cadastro de clientes. */
export async function carregarClientes(pastaBase: string): Promise<Cliente[]> {
  return listarClientes(pastaBase);
}

/** Guarda o cadastro de clientes em `clientes.json`. */
export async function guardarClientes(pastaBase: string, clientes: Cliente[]): Promise<void> {
  return guardarClientesBackend(pastaBase, clientes);
}

/** Lê o cadastro de contratos. */
export async function carregarContratos(pastaBase: string): Promise<Contrato[]> {
  return listarContratos(pastaBase);
}

/** Guarda o cadastro de contratos em `contratos.json`. */
export async function guardarContratos(pastaBase: string, contratos: Contrato[]): Promise<void> {
  return guardarContratosBackend(pastaBase, contratos);
}

/** Próximo id de cliente livre (`"CLI-0001"`, `"CLI-0002"`, …). */
export function proximoIdCliente(clientes: Cliente[]): string {
  let max = 0;
  for (const c of clientes) {
    const m = /^CLI-(\d+)$/.exec(c.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `CLI-${String(max + 1).padStart(4, "0")}`;
}

/** Nº de contratos de um cliente. */
export function contratosDoCliente(contratos: Contrato[], clienteId: string): Contrato[] {
  return contratos.filter((c) => c.cliente_id === clienteId);
}
