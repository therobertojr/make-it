//! Make It! — camada Tauri (IPC fino).
//!
//! Regra do guia §3.2: os comandos Tauri são FINOS e delegam no
//! `radio-core`. Não há lógica de rádio nesta camada: validar, ler e
//! escrever passam pelo parser canónico do core (ou pelo sistema de
//! ficheiros, no caso de ler/escrever), e a UI só recebe o resultado.
//!
//! Contratos usados do `radio_core` (nomes EXATOS — ver README.md):
//! - `radio_core::map_parser::{parse_map, parse_grade_blocks}`
//! - `radio_core::map_parser::{MapFile, MapItemKind, ParseError}`
//! - `radio_core::schedule::{Block, BlockMode}`
//! - `radio_core::track::Track`
//!
//! TODO (confirmar quando o `radio-core` aterrar — ver README.md §
//! "O que ficou como esqueleto / TODO"): as assinaturas exatas
//! assumidas aqui são `parse_map(&str) -> Result<MapFile, ParseError>`
//! e `parse_grade_blocks(&str) -> Result<Vec<Block>, ParseError>`,
//! com `ParseError` a incluir o nº da linha na sua mensagem
//! (`Display`). Se o core expuser as assinaturas de outra forma,
//! ajustar SÓ este ficheiro — a UI (`src/lib/api.ts`) não muda.
//! Os tipos `MapFile`, `MapItemKind`, `Block`, `BlockMode` e `Track`
//! estão importados abaixo para o compilador garantir que os nomes
//! do contrato existem; as verificações por item (ficheiro em falta,
//! código desconhecido por item) que precisam dos campos internos
//! de `MapFile` ficam para a fatia seguinte, quando o core estiver
//! estável.

use radio_core::map_parser::{parse_grade_blocks, parse_map, MapFile, MapItemKind, ParseError};
use radio_core::schedule::{Block, BlockMode};
use radio_core::track::Track;

/// Garante, em tempo de compilação, que os nomes do contrato com o
/// `radio-core` existem com estes caminhos. Se o core mudar um nome,
/// o erro aparece aqui — e não escondido num `invoke` em runtime.
fn _verificar_contrato(_mapa: &MapFile, _tipo: &MapItemKind, _erro: &ParseError) {}
fn _verificar_contrato_grade(_blocos: &[Block], _modo: &BlockMode) {}
fn _verificar_contrato_track(_faixa: &Track) {}

/// Valida um mapa comercial com o parser canónico do `radio-core`.
///
/// Devolve a lista de avisos (cada aviso inclui o nº da linha).
/// Um mapa sem avisos devolve uma lista vazia — e NÃO um erro.
/// Erro de formato devolve `Err` com a mensagem do parser.
#[tauri::command]
fn validar_mapa(texto: String) -> Result<Vec<String>, String> {
    match parse_map(&texto) {
        Ok(_mapa) => Ok(vec![]),
        Err(erro) => Err(format!("Mapa inválido: {erro}")),
    }
}

/// Valida uma grade musical com o parser canónico do `radio-core`.
///
/// Devolve a lista de avisos (cada aviso inclui o nº da linha).
/// Uma grade sem avisos devolve uma lista vazia.
#[tauri::command]
fn validar_grade(texto: String) -> Result<Vec<String>, String> {
    match parse_grade_blocks(&texto) {
        Ok(_blocos) => Ok(vec![]),
        Err(erro) => Err(format!("Grade inválida: {erro}")),
    }
}

/// Lê um ficheiro `.txt` do disco (mapa ou grade) e devolve o texto.
///
/// O caminho vem da UI (campo "Caminho do ficheiro .txt"). Não há
/// nenhuma transformação do conteúdo: o que está no disco é o que
/// a UI recebe — comentários e ordem incluídos.
#[tauri::command]
fn ler_mapa(caminho: String) -> Result<String, String> {
    std::fs::read_to_string(&caminho).map_err(|erro| {
        format!("Não foi possível ler o ficheiro \"{caminho}\": {erro}")
    })
}

/// Escreve um ficheiro `.txt` no disco (mapa ou grade).
///
/// Valida o conteúdo com o parser canónico ANTES de escrever, para
/// nunca gravar um ficheiro inválido por cima de um mapa que está no
/// ar. Se o texto parecer uma grade (linhas `BLOCO ...`), valida como
/// grade; caso contrário, valida como mapa comercial.
#[tauri::command]
fn escrever_mapa(caminho: String, conteudo: String) -> Result<(), String> {
    let parece_grade = conteudo
        .lines()
        .any(|linha| linha.trim_start().starts_with("BLOCO "));
    let valido = if parece_grade {
        parse_grade_blocks(&conteudo).map(|_| ()).map_err(|e| e.to_string())
    } else {
        parse_map(&conteudo).map(|_| ()).map_err(|e| e.to_string())
    };
    if let Err(erro) = valido {
        return Err(format!("Conteúdo inválido — ficheiro NÃO guardado: {erro}"));
    }
    std::fs::write(&caminho, conteudo)
        .map_err(|erro| format!("Não foi possível escrever o ficheiro \"{caminho}\": {erro}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            validar_mapa,
            validar_grade,
            ler_mapa,
            escrever_mapa
        ])
        .run(tauri::generate_context!())
        .expect("erro ao correr a aplicação Make It!");
}
