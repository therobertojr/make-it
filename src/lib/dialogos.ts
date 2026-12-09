/**
 * src/lib/dialogos.ts — seletor nativo de ficheiro/pasta (AU-A3).
 *
 * Todos os caminhos da app usam o diálogo do sistema
 * (`tauri-plugin-dialog`) em vez de texto digitado à mão: erro de
 * digitação era o modo de falha mais provável do operador novo.
 * O campo de texto continua editável — o botão só evita ter de
 * decorar/escrever o caminho.
 *
 * Sem Tauri (navegador), as funções devolvem `null` sem abrir nada:
 * não há diálogo do sistema fora da app.
 */
import { open, save } from "@tauri-apps/plugin-dialog";
import { estaNoTauri } from "./api";

const FILTRO_TXT = [{ name: "Ficheiro de texto (.txt)", extensions: ["txt"] }];

/** Escolhe uma pasta no diálogo do sistema. `null` = cancelado. */
export async function escolherPasta(
  titulo: string,
  caminhoInicial?: string,
): Promise<string | null> {
  if (!estaNoTauri()) return null;
  const escolhido = await open({
    title: titulo,
    directory: true,
    multiple: false,
    defaultPath: caminhoInicial?.trim() ? caminhoInicial.trim() : undefined,
  });
  return typeof escolhido === "string" ? escolhido : null;
}

/** Escolhe um ficheiro `.txt` no diálogo do sistema. `null` = cancelado. */
export async function escolherFicheiroTxt(
  titulo: string,
  caminhoInicial?: string,
): Promise<string | null> {
  if (!estaNoTauri()) return null;
  const escolhido = await open({
    title: titulo,
    filters: FILTRO_TXT,
    multiple: false,
    defaultPath: caminhoInicial?.trim() ? caminhoInicial.trim() : undefined,
  });
  return typeof escolhido === "string" ? escolhido : null;
}

/**
 * Escolhe onde guardar um ficheiro `.txt` (diálogo "Guardar como").
 * `null` = cancelado. O caminho sugerido vem em `caminhoInicial`.
 */
export async function guardarFicheiroTxt(
  titulo: string,
  caminhoInicial?: string,
): Promise<string | null> {
  if (!estaNoTauri()) return null;
  return save({
    title: titulo,
    filters: FILTRO_TXT,
    defaultPath: caminhoInicial?.trim() ? caminhoInicial.trim() : undefined,
  });
}
