/**
 * src/lib/api.ts — ponte fina entre a UI React e os comandos Tauri.
 *
 * Regra do guia §3.2: os comandos Tauri são FINOS e delegam no
 * `radio-core`. Esta camada só empacota os argumentos, chama o
 * `invoke` e devolve o resultado — nenhuma lógica de rádio aqui.
 *
 * Os comandos existem em `src-tauri/src/lib.rs`:
 * - validar_mapa(texto, pasta_base) -> Result<Vec<String>, String>
 * - validar_grade(texto, pasta_base) -> Result<Vec<String>, String>
 *   (com o registro de códigos da pasta base — N2: um item fixo com
 *   código personalizado registado é válido)
 * - ler_mapa(caminho)      -> Result<String, String>
 * - escrever_mapa(caminho, conteudo, pasta_base) -> Result<Vec<String>, String>
 *   (devolve os avisos não-fatais; uma grade BLOCO + itens fixos é
 *   válida — a recusa de "ficheiro misto" (AU-M14) morreu com o A1)
 * - existe_ficheiro(caminho) -> bool (confirmar antes de escrever
 *   por cima — AU-M36)
 * - validar_mapa_com_ficheiros(texto, pasta_base) -> Result<Vec<String>, String>
 * - validar_bloqueios_grade(texto, pasta_base) -> Result<AvisoBloqueio[], String>
 *   (P0-10, G3: vermelho/amarelo/branco/azul da grade de um dia)
 * - listar_ficheiros_registados(pasta_base) -> Result<FicheiroRegistado[], String>
 * - listar_pastas(pasta_base) / guardar_pastas(pasta_base, pastas)
 *   -> listar_pastas devolve { pastas, origem: "ficheiro" | "padrao" };
 *   um pastas.json inválido é erro (AU-A2) e guardar_pastas recusa
 *   escrever por cima dele
 * - listar_codigos(pasta_base) -> Result<CodigoPersonalizado[], String>
 * - validar_codigo(codigo) -> Result<String, String>
 * - guardar_codigo(pasta_base, codigo, codigo_antigo?) / remover_codigo(pasta_base, codigo)
 *   (codigo_antigo é o código em edição — C5: sem ele, mudar o
 *   campo Código ao editar deixava o antigo no registro)
 * - listar_clientes(pasta_base) / guardar_clientes(pasta_base, clientes)
 *   / listar_contratos(pasta_base) / guardar_contratos(pasta_base, contratos)
 *   -> cadastro comercial (OPEC mínimo, P0-11): os JSON vivem no
 *   backend, com a validação canónica do `radio-core`
 * - gerar_mapa_dia(data, pasta_base) -> Result<MapaDiaGerado, String>
 *   (o mapa do dia a partir dos contratos programados, com os
 *   comerciais fundidos no mapa do dia principal — C7; a UI guarda
 *   o texto em `Mapas/` com `escrever_mapa`)
 *
 * Quando a app corre fora do Tauri (ex.: `npm run dev:web` no
 * navegador), o `invoke` falha — nesse caso as funções devolvem o
 * erro de forma explícita em vez de inventarem um resultado.
 */
import { invoke } from "@tauri-apps/api/core";
import type { Cliente, Contrato } from "./comercial";

/** Avisos devolvidos pela validação do `radio-core` (com nº da linha). */
export type AvisoValidacao = string;

/**
 * Valida um mapa comercial com o parser canónico do `radio-core`.
 * Usa o registro de códigos da pasta base (`codigos.json`, quando
 * existe; sem ele, os 3 padrões VH/VHC/HC): um código personalizado
 * registado (ex.: `VHTV`) é aceite (AU-C4). Sem pasta base, usa só
 * os padrões.
 */
export async function validarMapa(texto: string, pastaBase: string): Promise<AvisoValidacao[]> {
  return invoke<AvisoValidacao[]>("validar_mapa", { texto, pastaBase });
}

/** Valida uma grade musical com o parser canónico do `radio-core`
 * (com o registro de códigos da pasta base — N2). */
export async function validarGrade(texto: string, pastaBase: string): Promise<AvisoValidacao[]> {
  return invoke<AvisoValidacao[]>("validar_grade", { texto, pastaBase });
}

/** Lê um ficheiro `.txt` do disco (mapa ou grade). */
export async function lerMapa(caminho: string): Promise<string> {
  return invoke<string>("ler_mapa", { caminho });
}

/**
 * Escreve um ficheiro `.txt` no disco e devolve os avisos do parser.
 * O comando Tauri valida o conteúdo com o parser do `radio-core`
 * ANTES de escrever, com o registro de códigos da pasta base
 * (AU-C4). Os avisos são NÃO-FATAIS (AU-M14): o ficheiro é escrito
 * na mesma e os avisos vêm aqui para a UI os mostrar. Uma grade com
 * blocos e itens fixos é válida (A1) — já não é "conteúdo misto".
 */
export async function escreverMapa(
  caminho: string,
  conteudo: string,
  pastaBase: string,
): Promise<string[]> {
  return invoke<string[]>("escrever_mapa", { caminho, conteudo, pastaBase });
}

/** Diz se um ficheiro já existe no disco (AU-M36: confirmar antes
 * de escrever por cima). */
export async function existeFicheiro(caminho: string): Promise<boolean> {
  return invoke<boolean>("existe_ficheiro", { caminho });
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

/** Um aviso de bloqueio/repetição do `radio-core` (P0-10, G3). */
export interface AvisoBloqueio {
  /** "amarelo" | "vermelho" | "branco" | "azul". */
  cor: string;
  /** Mensagem ao passar o rato (pt-BR). */
  mensagem: string;
  /** Minuto de agenda do item assinalado. */
  minuto_agenda: number;
  /** Título do item assinalado. */
  titulo: string;
}

/**
 * Valida a grade de UM dia contra os bloqueios de repetição
 * (`radio-core/src/schedule.rs`): a mesma música (vermelho), o
 * mesmo artista (amarelo), o código sem ficheiro (branco) e o bloco
 * impossível de preencher sem repetir (azul). A validação AVISA,
 * não impede. O amarelo precisa do artista (ID3) — o núcleo v1 não
 * tem metadados de artista, por isso não dispara nesta versão.
 */
export async function validarBloqueiosGrade(
  texto: string,
  pastaBase: string,
): Promise<AvisoBloqueio[]> {
  return invoke<AvisoBloqueio[]>("validar_bloqueios_grade", { texto, pastaBase });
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

/** Lista de pastas com a origem (AU-A2): "ficheiro" (leu o
 * `pastas.json`) ou "padrao" (não há `pastas.json`; são as 6 padrão).
 * Um `pastas.json` corrompido devolve erro — nunca as padrão em
 * silêncio — para a primeira edição não apagar o original. */
export interface ListaPastas {
  pastas: PastaRegistadaApi[];
  origem: string;
}

/** Lista as pastas registadas (`pastas.json` na pasta base). */
export async function listarPastas(pastaBase: string): Promise<ListaPastas> {
  return invoke<ListaPastas>("listar_pastas", { pastaBase });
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

/** Guarda (cria ou edita) um código e devolve a lista completa.
 * Criar um código que já existe é recusado pelo backend (D1-R3-2)
 * — tal como renomear para um código existente.
 * `codigoAntigo` é o código que estava em edição (quando o operador
 * muda o campo Código ao editar — C5): sem ele, a actualização
 * deixava o código antigo no registro como duplicado. */
export async function guardarCodigo(
  pastaBase: string,
  codigo: CodigoPersonalizado,
  codigoAntigo?: string | null,
): Promise<CodigoPersonalizado[]> {
  return invoke<CodigoPersonalizado[]>("guardar_codigo", {
    pastaBase,
    codigo,
    codigoAntigo: codigoAntigo ?? null,
  });
}

/** Remove um código personalizado e devolve a lista completa. */
export async function removerCodigo(
  pastaBase: string,
  codigo: string,
): Promise<CodigoPersonalizado[]> {
  return invoke<CodigoPersonalizado[]>("remover_codigo", { pastaBase, codigo });
}

// ─── Cadastro comercial (OPEC mínimo, P0-11) ─────────────────────────
//
// Os tipos (`Cliente`, `Contrato`) vivem em `./comercial` — aqui só
// se empacotam os argumentos para os comandos Tauri. A validação é
// a canónica do `radio-core`: um JSON inválido é erro do backend
// (nunca uma lista vazia em silêncio), e a escrita exige sessão de
// Operador/Admin (o mesmo portão dos mapas).

/** Lista os clientes (`clientes.json` na pasta base). */
export async function listarClientes(pastaBase: string): Promise<Cliente[]> {
  return invoke<Cliente[]>("listar_clientes", { pastaBase });
}

/** Guarda a lista inteira de clientes em `clientes.json`. */
export async function guardarClientes(
  pastaBase: string,
  clientes: Cliente[],
): Promise<void> {
  return invoke<void>("guardar_clientes", { pastaBase, clientes });
}

/** Lista os contratos (`contratos.json` na pasta base). */
export async function listarContratos(pastaBase: string): Promise<Contrato[]> {
  return invoke<Contrato[]>("listar_contratos", { pastaBase });
}

/** Guarda a lista inteira de contratos em `contratos.json`. */
export async function guardarContratos(
  pastaBase: string,
  contratos: Contrato[],
): Promise<void> {
  return invoke<void>("guardar_contratos", { pastaBase, contratos });
}

/**
 * O mapa do dia gerado a partir dos contratos, com os comerciais
 * fundidos no mapa do dia principal (C7, bateria v0.2.0-beta.1):
 * `ficheiro` é o nome do mapa do dia a guardar (o principal
 * existente, ou `AAAA-MM-DD.txt` sem principal) — nunca o órfão
 * `comercial-AAAA-MM-DD.txt`; `texto` é o mapa do dia com os
 * comerciais fundidos; `textoComercial` é só os comerciais (a UI
 * compara-o com a pré-visualização); `jaPresentes` são as inserções
 * que já estavam no mapa (saltadas — guardar duas vezes não
 * duplica); `fundidoNoPrincipal` diz se havia mapa principal.
 */
export interface MapaDiaGerado {
  /** Nome do ficheiro do mapa do dia (na pasta `Mapas`). */
  ficheiro: string;
  /** Texto do mapa do dia com os comerciais fundidos. */
  texto: string;
  /** Texto só com os comerciais (`HH:MM <código>`). */
  textoComercial: string;
  /** Nº de inserções geradas. */
  insercoes: number;
  /** Nº de inserções já presentes no mapa principal. */
  jaPresentes: number;
  /** `true` quando os comerciais foram fundidos num mapa principal. */
  fundidoNoPrincipal: boolean;
}

/**
 * Gera o mapa do dia para a data (`AAAA-MM-DD`) a partir dos
 * contratos programados em disco, com os comerciais fundidos no
 * mapa do dia principal (C7). Data inválida → mapa vazio. Só gera —
 * a UI guarda o texto em `Mapas/` com `escrever_mapa`.
 */
export async function gerarMapaDia(
  data: string,
  pastaBase: string,
): Promise<MapaDiaGerado> {
  return invoke<MapaDiaGerado>("gerar_mapa_dia", { data, pastaBase });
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

// ─── Login de operadores (item 0.4, AU-C3/AU-A1/AU-M12/AU-M41) ──────
//
// A app arranca em modo "sem operador": sem sessão, funciona como
// Visitante (só leitura). A sessão vive só em memória no backend —
// NÃO persiste entre arranques: o login é feito a cada arranque.
// O hash da senha nunca sai do backend: a UI só recebe nome, nível
// e o sinalizador `trocarSenha`.

/** Nível de um operador: "admin" | "operador" | "visitante". */
export type NivelOperador = "admin" | "operador" | "visitante";

/** A sessão, tal como o backend a devolve (sem hash). */
export interface SessaoInfo {
  nome: string;
  nivel: NivelOperador;
  /** `true` enquanto a senha for temporária: a troca é obrigatória
   *  antes de operar (ex.: primeiro login do Admin `admin`). */
  trocarSenha: boolean;
}

/** Um operador na lista da tela de login (só ativos; sem hash). */
export interface OperadorLogin {
  nome: string;
  nivel: NivelOperador;
}

/** Um operador para a vista de administração (sem hash). */
export interface OperadorInfo {
  nome: string;
  nivel: NivelOperador;
  ativo: boolean;
  trocarSenha: boolean;
}

/** Rótulo legível do nível. */
export const ROTULO_NIVEL: Record<NivelOperador, string> = {
  admin: "Admin",
  operador: "Operador",
  visitante: "Visitante",
};

/** Operadores ativos para a lista da tela de login. */
export async function listarOperadoresLogin(): Promise<OperadorLogin[]> {
  return invoke<OperadorLogin[]>("listar_operadores_login");
}

/** Autentica um operador e abre a sessão (só em memória). */
export async function iniciarSessaoOperador(
  nome: string,
  senha: string,
): Promise<SessaoInfo> {
  return invoke<SessaoInfo>("iniciar_sessao_operador", { nome, senha });
}

/** A sessão atual (`null` = sem operador, modo Visitante). */
export async function sessaoOperadorAtual(): Promise<SessaoInfo | null> {
  return invoke<SessaoInfo | null>("sessao_operador_atual");
}

/** Termina a sessão (logout): a app volta ao modo Visitante. */
export async function terminarSessaoOperador(): Promise<void> {
  return invoke<void>("terminar_sessao_operador");
}

/** Altera a própria senha (precisa da senha atual). */
export async function alterarSenhaOperador(
  nome: string,
  senhaAtual: string,
  senhaNova: string,
): Promise<SessaoInfo> {
  return invoke<SessaoInfo>("alterar_senha_operador", {
    nome,
    senhaAtual,
    senhaNova,
  });
}

/** Todos os operadores (só Admin): vista de administração. */
export async function listarOperadores(): Promise<OperadorInfo[]> {
  return invoke<OperadorInfo[]>("listar_operadores");
}

/** Cria um operador (só Admin) e devolve a lista atualizada. */
export async function criarOperador(
  nome: string,
  senha: string,
  nivel: NivelOperador,
): Promise<OperadorInfo[]> {
  return invoke<OperadorInfo[]>("criar_operador", { nome, senha, nivel });
}

/** Ativa um operador desativado (só Admin). */
export async function ativarOperador(nome: string): Promise<OperadorInfo[]> {
  return invoke<OperadorInfo[]>("ativar_operador", { nome });
}

/** Desativa um operador (só Admin). */
export async function desativarOperador(nome: string): Promise<OperadorInfo[]> {
  return invoke<OperadorInfo[]>("desativar_operador", { nome });
}

/** Repõe a senha de um operador (só Admin, sem exigir a senha
 *  atual): a senha reposta é temporária e o operador tem de
 *  trocá-la no próximo login. */
export async function reporSenhaOperador(
  nome: string,
  novaSenha: string,
): Promise<void> {
  return invoke<void>("repor_senha_operador", { nome, novaSenha });
}
