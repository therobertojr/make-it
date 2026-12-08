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
 * Diz se a app está a correr dentro do Tauri (e não no navegador).
 * Útil para mostrar uma mensagem honesta em `npm run dev:web`:
 * ler/escrever ficheiros e validar com o `radio-core` só existem
 * dentro do Tauri.
 */
export function estaNoTauri(): boolean {
  return "__TAURI_INTERNALS__" in window || "__TAURI__" in window;
}
