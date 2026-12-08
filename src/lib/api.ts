/**
 * src/lib/api.ts — ponte fina entre a UI React e os comandos Tauri.
 *
 * Regra do guia §3.2: os comandos Tauri são FINOS e delegam no
 * `radio-core`. Esta camada só empacota os argumentos, chama o
 * `invoke` e devolve o resultado — nenhuma lógica de rádio aqui.
 *
 * Os comandos existem em `src-tauri/src/lib.rs`:
 * - validar_mapa(texto)    -> Result<Vec<String>, String>
 * - validar_grade(texto)   -> Result<Vec<String>, String>
 * - ler_mapa(caminho)      -> Result<String, String>
 * - escrever_mapa(caminho, conteudo) -> Result<(), String>
 * - validar_mapa_com_ficheiros(texto, pasta_base) -> Result<Vec<String>, String>
 * - listar_ficheiros_registados(pasta_base) -> Result<FicheiroRegistado[], String>
 * - listar_pastas(pasta_base) / guardar_pastas(pasta_base, pastas)
 * - listar_codigos(pasta_base) -> Result<CodigoPersonalizado[], String>
 * - validar_codigo(codigo) -> Result<String, String>
 * - guardar_codigo(pasta_base, codigo) / remover_codigo(pasta_base, codigo)
 *
 * Quando a app corre fora do Tauri (ex.: `npm run dev:web` no
 * navegador), o `invoke` falha — nesse caso as funções devolvem o
 * erro de forma explícita em vez de inventarem um resultado.
 */
import { invoke } from "@tauri-apps/api/core";

/** Avisos devolvidos pela validação do `radio-core` (com nº da linha). */
export type AvisoValidacao = string;

/** Valida um mapa comercial com o parser canónico do `radio-core`. */
export async function validarMapa(texto: string): Promise<AvisoValidacao[]> {
  return invoke<AvisoValidacao[]>("validar_mapa", { texto });
}

/** Valida uma grade musical com o parser canónico do `radio-core`. */
export async function validarGrade(texto: string): Promise<AvisoValidacao[]> {
  return invoke<AvisoValidacao[]>("validar_grade", { texto });
}

/** Lê um ficheiro `.txt` do disco (mapa ou grade). */
export async function lerMapa(caminho: string): Promise<string> {
  return invoke<string>("ler_mapa", { caminho });
}

/**
 * Escreve um ficheiro `.txt` no disco.
 * O comando Tauri valida o conteúdo com o parser do `radio-core`
 * ANTES de escrever, para nunca gravar um ficheiro inválido por cima
 * de um mapa que está no ar.
 */
export async function escreverMapa(caminho: string, conteudo: string): Promise<void> {
  return invoke<void>("escrever_mapa", { caminho, conteudo });
}

/**
 * Valida um mapa comercial contra os ficheiros no disco: além dos
 * avisos do parser, lista cada item cujo ficheiro não existe nas
 * pastas da rádio ("em falta" antes de ir ao ar) — e cada item cujo
 * ficheiro registado está fora da validade à hora atual.
 */
export async function validarMapaComFicheiros(
  texto: string,
  pastaBase: string,
): Promise<AvisoValidacao[]> {
  return invoke<AvisoValidacao[]>("validar_mapa_com_ficheiros", { texto, pastaBase });
}

// ─── Ficheiros registados (`registos.json`) ──────────────────────────
//
// Leitura do cadastro central de ficheiros (tipo, código único,
// validade), o mesmo que o Gestor do Play It! edita. O Make It!
// só consulta: o cadastro edita-se no Gestor (ou no Registrar).
// `valido_de`/`valido_ate` são segundos desde a época Unix (UTC);
// `null` = sem limite.

/** Um ficheiro registado, tal como vive em `registos.json`. */
export interface FicheiroRegistado {
  ficheiro: string;
  nome: string;
  /** "comercial" | "vinheta" | "locucao" | "musica" | "trilha" | "texto" */
  tipo: string;
  codigo?: string | null;
  sha256?: string | null;
  md5?: string | null;
  duracao_ms?: number | null;
  /** Segundos desde a época Unix (UTC). */
  registado_em: number;
  /** Segundos desde a época Unix (UTC); `null` = sem limite. */
  valido_de?: number | null;
  /** Segundos desde a época Unix (UTC); `null` = sem limite. */
  valido_ate?: number | null;
}

/** Todos os ficheiros registados (`registos.json` na pasta base). */
export async function listarFicheirosRegistados(
  pastaBase: string,
): Promise<FicheiroRegistado[]> {
  return invoke<FicheiroRegistado[]>("listar_ficheiros_registados", { pastaBase });
}

/** Uma pasta registada (a mesma forma que `lib/txt.ts`). */
export interface PastaRegistadaApi {
  codigo: string;
  nome: string;
  caminho: string;
  tipo: string;
  /** Nome do ícone escolhido na pasta `Icones` (opcional, do Gestor). */
  icone?: string | null;
  /** Linha de comando (só para pastas do tipo `comando`). */
  comando?: string | null;
}

/** Lista as pastas registadas (`pastas.json` na pasta base). */
export async function listarPastas(pastaBase: string): Promise<PastaRegistadaApi[]> {
  return invoke<PastaRegistadaApi[]>("listar_pastas", { pastaBase });
}

/** Guarda as pastas registadas em `pastas.json` na pasta base. */
export async function guardarPastas(
  pastaBase: string,
  pastas: PastaRegistadaApi[],
): Promise<void> {
  return invoke<void>("guardar_pastas", { pastaBase, pastas });
}

// ─── Cadastro de Códigos ────────────────────────────────────────────────

export type TipoCodigo =
  | "Vinheta"
  | "VinhetaHora"
  | "HoraCerta"
  | "Comercial"
  | "Musica"
  | "Trilha"
  | "Texto"
  | "PastaSorteio";

export type ModoResolucao = "FicheiroExato" | "SorteioNaPasta" | "SequencialNaPasta";

/** Um código personalizado (tal como vive em `codigos.json`). */
export interface CodigoPersonalizado {
  codigo: string;
  descricao: string;
  tipo: TipoCodigo;
  pasta: string;
  padrao_arquivo?: string | null;
  modo: ModoResolucao;
}

/** Os 3 códigos padrão, que nunca se editam nem removem. O código
 * `TEMP` (temperatura) foi descontinuado em 08/12/2026 e saiu desta
 * lista — continua reservado no radio-core para não poder ser recriado. */
export const CODIGOS_PADRAO: CodigoPersonalizado[] = [
  { codigo: "VH", descricao: "Vinheta de hora / vinheta genérica", tipo: "Vinheta", pasta: "Vinhetas", modo: "SorteioNaPasta" },
  { codigo: "VHC", descricao: "Vinheta de hora certa", tipo: "VinhetaHora", pasta: "Vinhetas", modo: "SorteioNaPasta" },
  { codigo: "HC", descricao: "Hora certa (voz)", tipo: "HoraCerta", pasta: "HoraCerta", modo: "FicheiroExato" },
];

/** Todos os códigos conhecidos: os 3 padrões + os personalizados. */
export async function listarCodigos(pastaBase: string): Promise<CodigoPersonalizado[]> {
  return invoke<CodigoPersonalizado[]>("listar_codigos", { pastaBase });
}

/** Valida um código e devolve-o normalizado (maiúsculas). */
export async function validarCodigo(codigo: string): Promise<string> {
  return invoke<string>("validar_codigo", { codigo });
}

/** Guarda (cria ou substitui) um código e devolve a lista completa. */
export async function guardarCodigo(
  pastaBase: string,
  codigo: CodigoPersonalizado,
): Promise<CodigoPersonalizado[]> {
  return invoke<CodigoPersonalizado[]>("guardar_codigo", { pastaBase, codigo });
}

/** Remove um código personalizado e devolve a lista completa. */
export async function removerCodigo(
  pastaBase: string,
  codigo: string,
): Promise<CodigoPersonalizado[]> {
  return invoke<CodigoPersonalizado[]>("remover_codigo", { pastaBase, codigo });
}

/**
 * Diz se a app está a correr dentro do Tauri (e não no navegador).
 * Útil para mostrar uma mensagem honesta em `npm run dev:web`:
 * ler/escrever ficheiros e validar com o `radio-core` só existem
 * dentro do Tauri.
 */
export function estaNoTauri(): boolean {
  return "__TAURI_INTERNALS__" in window || "__TAURI__" in window;
}
