//! Make It! — camada Tauri (IPC fino).
//!
//! Regra do guia §3.2: os comandos Tauri são FINOS e delegam no
//! `radio-core`. Não há lógica de rádio nesta camada: validar, ler e
//! escrever passam pelo parser canónico do core (ou pelo sistema de
//! ficheiros, no caso de ler/escrever), e a UI só recebe o resultado.
//!
//! Contratos usados do `radio_core` (nomes EXATOS, verificados contra
//! o core real 0.1.0 com `cargo check` em 08/12/2026):
//! - `radio_core::map_parser::parse_map(&str) -> (MapFile, Vec<ParseError>)`
//! - `radio_core::map_parser::parse_grade_blocks(&str) -> (Vec<GradeBlock>, Vec<ParseError>)`
//! - `radio_core::map_parser::{MapFile, MapItemKind, ParseError, GradeBlock}`
//! - `radio_core::schedule::{Block, BlockMode}` (blocos operacionais
//!   FIXO/LOCKED/DESCARTE — não confundir com `GradeBlock`, que é o
//!   bloco da grade musical semanal)
//! - `radio_core::track::Track`
//!
//! Os erros do parser são **não-fatais** por desenho: um código
//! desconhecido ou uma linha mal formada nunca impede a leitura do
//! resto do mapa. Por isso `validar_mapa`/`validar_grade` devolvem a
//! lista de avisos (cada aviso inclui o nº da linha); uma lista vazia
//! significa "sem problemas". `escrever_mapa` recusa-se a escrever
//! quando há avisos, para nunca gravar um ficheiro inválido por cima
//! de um mapa que está no ar. As verificações por item que precisam
//! de resolver código → ficheiro (ficheiro em falta, repetições de
//! artista/música) ficam para a fatia seguinte — precisam do índice
//! do acervo no core.

use radio_core::map_parser::{parse_grade_blocks, parse_map, MapFile, MapItemKind, ParseError};
use radio_core::schedule::{Block, BlockMode};
use radio_core::track::Track;
use radio_core::{
    CodigoPersonalizado, FicheiroRegistado, FsFileStore, Pastas, RegistroCodigos,
    RegistroFicheiros, Resolucao, Resolver, NOME_FICHEIRO_REGISTO,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Uma pasta registada (a mesma forma que a UI usa em `lib/txt.ts`).
///
/// `caminho` é absoluto ou relativo à pasta base da rádio. O
/// `pastas.json` vive na pasta base da rádio e é a fonte da verdade
/// das pastas no Make It! (guia §7); o Play It! usa as pastas
/// padrão (`Musicas/Vinhetas/Comerciais/…`) dentro da mesma base.
///
/// `icone` e `comando` vêm do Gestor do Play It! (ícone da pasta
/// `Icones`; linha de comando, só para pastas do tipo `comando`).
/// São `Option` com `#[serde(default)]` para os `pastas.json`
/// antigos — sem estes campos — continuarem a ler, e para o Make
/// It! nunca os perder ao voltar a guardar o ficheiro que o Gestor
/// escreveu: a serialização inclui-os sempre (null quando vazios).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PastaRegistada {
    pub codigo: String,
    pub nome: String,
    pub caminho: String,
    pub tipo: String,
    #[serde(default)]
    pub icone: Option<String>,
    #[serde(default)]
    pub comando: Option<String>,
}

/// As 6 pastas padrão da rádio (guia §7), quando não há `pastas.json`.
fn pastas_padrao(pasta_base: &Path) -> Vec<PastaRegistada> {
    let base = pasta_base.to_string_lossy().to_string();
    vec![
        PastaRegistada {
            codigo: "MUS_FM".to_string(),
            nome: "Músicas FM".to_string(),
            caminho: format!("{base}/Musicas"),
            tipo: "musica".to_string(),
            icone: None,
            comando: None,
        },
        PastaRegistada {
            codigo: "VIN".to_string(),
            nome: "Vinhetas".to_string(),
            caminho: format!("{base}/Vinhetas"),
            tipo: "vinheta".to_string(),
            icone: None,
            comando: None,
        },
        PastaRegistada {
            codigo: "COM".to_string(),
            nome: "Comerciais".to_string(),
            caminho: format!("{base}/Comerciais"),
            tipo: "comercial".to_string(),
            icone: None,
            comando: None,
        },
        PastaRegistada {
            codigo: "TRI".to_string(),
            nome: "Trilhas".to_string(),
            caminho: format!("{base}/Trilhas"),
            tipo: "trilha".to_string(),
            icone: None,
            comando: None,
        },
        PastaRegistada {
            codigo: "HC".to_string(),
            nome: "Hora certa".to_string(),
            caminho: format!("{base}/HoraCerta"),
            tipo: "hora_certa".to_string(),
            icone: None,
            comando: None,
        },
        PastaRegistada {
            codigo: "TXT".to_string(),
            nome: "Textos ao vivo".to_string(),
            caminho: format!("{base}/Textos"),
            tipo: "texto".to_string(),
            icone: None,
            comando: None,
        },
    ]
}

fn caminho_pastas_json(pasta_base: &Path) -> PathBuf {
    pasta_base.join("pastas.json")
}

fn caminho_codigos_json(pasta_base: &Path) -> PathBuf {
    pasta_base.join("codigos.json")
}

/// Lê o registro de códigos da pasta base (`codigos.json`, quando
/// existe; sem ele, os 3 padrões VH/VHC/HC).
fn registro_da_pasta(pasta_base: &Path) -> Result<RegistroCodigos, String> {
    let caminho = caminho_codigos_json(pasta_base);
    if caminho.exists() {
        RegistroCodigos::carregar_de_ficheiro(&caminho)
    } else {
        Ok(RegistroCodigos::padrao())
    }
}

/// Garante, em tempo de compilação, que os nomes do contrato com o
/// `radio-core` existem com estes caminhos. Se o core mudar um nome,
/// o erro aparece aqui — e não escondido num `invoke` em runtime.
fn _verificar_contrato(_mapa: &MapFile, _tipo: &MapItemKind, _erro: &ParseError) {}
fn _verificar_contrato_grade(_blocos: &[Block], _modo: &BlockMode) {}
fn _verificar_contrato_track(_faixa: &Track) {}

/// Formata um erro do parser como aviso legível, com o nº da linha.
fn aviso(erro: &ParseError) -> String {
    format!("Linha {}: {}", erro.line, erro.message)
}

/// Valida um mapa comercial com o parser canónico do `radio-core`.
///
/// Devolve a lista de avisos (cada aviso inclui o nº da linha).
/// Um mapa sem avisos devolve uma lista vazia — e NÃO um erro.
#[tauri::command]
fn validar_mapa(texto: String) -> Result<Vec<String>, String> {
    let (_mapa, erros) = parse_map(&texto);
    Ok(erros.iter().map(aviso).collect())
}

/// Valida uma grade musical com o parser canónico do `radio-core`.
///
/// Devolve a lista de avisos (cada aviso inclui o nº da linha).
/// Uma grade sem avisos devolve uma lista vazia.
#[tauri::command]
fn validar_grade(texto: String) -> Result<Vec<String>, String> {
    let (_blocos, erros) = parse_grade_blocks(&texto);
    Ok(erros.iter().map(aviso).collect())
}

/// Lê um ficheiro `.txt` do disco (mapa ou grade) e devolve o texto.
///
/// O caminho vem da UI (campo "Caminho do ficheiro .txt"). Não há
/// nenhuma transformação do conteúdo: o que está no disco é o que
/// a UI recebe — comentários e ordem incluídos.
#[tauri::command]
fn ler_mapa(caminho: String) -> Result<String, String> {
    std::fs::read_to_string(&caminho)
        .map_err(|erro| format!("Não foi possível ler o ficheiro \"{caminho}\": {erro}"))
}

/// Escreve um ficheiro `.txt` no disco (mapa ou grade).
///
/// Valida o conteúdo com o parser canónico ANTES de escrever, para
/// nunca gravar um ficheiro inválido por cima de um mapa que está no
/// ar. Se o texto parecer uma grade (linhas `BLOCO ...`), valida como
/// grade; caso contrário, valida como mapa comercial. Qualquer aviso
/// do parser impede a escrita — a mensagem lista os avisos.
#[tauri::command]
fn escrever_mapa(caminho: String, conteudo: String) -> Result<(), String> {
    let parece_grade = conteudo
        .lines()
        .any(|linha| linha.trim_start().starts_with("BLOCO "));
    let erros = if parece_grade {
        let (_blocos, erros) = parse_grade_blocks(&conteudo);
        erros
    } else {
        let (_mapa, erros) = parse_map(&conteudo);
        erros
    };
    if !erros.is_empty() {
        let lista: Vec<String> = erros.iter().map(aviso).collect();
        return Err(format!(
            "Conteúdo inválido — ficheiro NÃO guardado:\n{}",
            lista.join("\n")
        ));
    }
    std::fs::write(&caminho, conteudo)
        .map_err(|erro| format!("Não foi possível escrever o ficheiro \"{caminho}\": {erro}"))
}

/// Valida um mapa comercial contra os ficheiros no disco: além dos
/// avisos do parser, lista cada item cujo ficheiro não existe nas
/// pastas registadas ("em falta" antes de ir ao ar, guia §5.1).
///
/// A verificação de validade usa o cadastro central (`registos.json`)
/// e a hora atual: um item cujo ficheiro registado está fora da
/// validade não aparece como "em falta" — aparece como "fora da
/// validade", com o motivo que o resolvedor regista (o Play It!
/// salta esse item no ar). Sem `registos.json`, não há verificação
/// de validade (compatibilidade com o acervo antigo).
///
/// `pasta_base` é a pasta da rádio (com `Musicas/Vinhetas/Comerciais/…`
/// e, quando existir, `codigos.json`).
#[tauri::command]
fn validar_mapa_com_ficheiros(texto: String, pasta_base: String) -> Result<Vec<String>, String> {
    let base = PathBuf::from(&pasta_base);
    let registro = registro_da_pasta(&base)?;
    let (mapa, erros) = radio_core::parse_map_com_registro(&texto, &registro);
    let mut avisos: Vec<String> = erros.iter().map(aviso).collect();
    let pastas = Pastas::nova(base.clone());
    let ficheiros = FsFileStore;
    let registros = RegistroFicheiros::carregar_de_ficheiro(base.join(NOME_FICHEIRO_REGISTO))?;
    let agora = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut resolver = Resolver::novo(&pastas, &registro, &ficheiros, 0);
    resolver.com_registros(&registros, agora);
    for entrada in &mapa.entries {
        for item in &entrada.items {
            let resolvido = resolver.resolver_item(&item.kind, entrada.hour, entrada.minute);
            match resolvido {
                Some(Resolucao::Audio(_)) | Some(Resolucao::Texto(_)) => {}
                None => {
                    if let Some(motivo) = resolver.motivo_ultimo_salto() {
                        avisos.push(format!(
                            "Linha {}: \"{}\" — fora da validade ({motivo})",
                            entrada.line, item.raw
                        ));
                    } else {
                        avisos.push(format!(
                            "Linha {}: \"{}\" — ficheiro em falta nas pastas da rádio",
                            entrada.line, item.raw
                        ));
                    }
                }
            }
        }
    }
    Ok(avisos)
}

/// Todos os ficheiros registados (`registos.json` na pasta base):
/// tipo, código único e validade de cada um. É a mesma leitura que
/// o Gestor do Play It! faz — o Make It! só consulta (o cadastro
/// edita-se no Gestor). Sem o ficheiro, devolve lista vazia.
#[tauri::command]
fn listar_ficheiros_registados(pasta_base: String) -> Result<Vec<FicheiroRegistado>, String> {
    let base = PathBuf::from(&pasta_base);
    let registro = RegistroFicheiros::carregar_de_ficheiro(base.join(NOME_FICHEIRO_REGISTO))?;
    Ok(registro.ficheiros)
}

/// Lista as pastas registadas (`pastas.json` na pasta base; sem ele,
/// as 6 pastas padrão).
#[tauri::command]
fn listar_pastas(pasta_base: String) -> Result<Vec<PastaRegistada>, String> {
    let base = PathBuf::from(&pasta_base);
    let caminho = caminho_pastas_json(&base);
    if caminho.exists() {
        let texto = std::fs::read_to_string(&caminho)
            .map_err(|e| format!("Não foi possível ler {}: {e}", caminho.display()))?;
        serde_json::from_str(&texto)
            .map_err(|e| format!("pastas.json inválido em {}: {e}", caminho.display()))
    } else {
        Ok(pastas_padrao(&base))
    }
}

/// Guarda as pastas registadas em `pastas.json` na pasta base.
#[tauri::command]
fn guardar_pastas(pasta_base: String, pastas: Vec<PastaRegistada>) -> Result<(), String> {
    let base = PathBuf::from(&pasta_base);
    let caminho = caminho_pastas_json(&base);
    let json = serde_json::to_string_pretty(&pastas)
        .map_err(|e| format!("Não foi possível serializar as pastas: {e}"))?;
    std::fs::write(&caminho, json)
        .map_err(|e| format!("Não foi possível escrever {}: {e}", caminho.display()))
}

// ─── Cadastro de Códigos ────────────────────────────────────────────────
// A tela "Cadastro de Códigos" (guia §5.1): criar/editar/remover
// códigos personalizados (ex.: VHTV, VHTVP1, VHTVP2) no registro
// `codigos.json` da pasta base, com validação contra o parser do
// radio-core. Os 3 padrões (VH/VHC/HC) não podem ser removidos
// nem editados — vêm sempre do `RegistroCodigos::padrao()`.

/// Todos os códigos conhecidos: os 3 padrões + os personalizados.
#[tauri::command]
fn listar_codigos(pasta_base: String) -> Result<Vec<CodigoPersonalizado>, String> {
    let base = PathBuf::from(&pasta_base);
    let registro = registro_da_pasta(&base)?;
    Ok(registro.todos().into_iter().cloned().collect())
}

/// Valida um código e devolve-o normalizado (maiúsculas).
/// Rejeita: vazio, > 10 caracteres, caracteres fora de `A–Z0–9`,
/// reservados (VH/VHC/HC/TEMP) e códigos só numéricos.
#[tauri::command]
fn validar_codigo(codigo: String) -> Result<String, String> {
    radio_core::codigos::validar_codigo(&codigo)
}

/// Guarda (cria ou substitui) um código personalizado no registro
/// e devolve a lista completa de códigos.
#[tauri::command]
fn guardar_codigo(
    pasta_base: String,
    codigo: CodigoPersonalizado,
) -> Result<Vec<CodigoPersonalizado>, String> {
    let base = PathBuf::from(&pasta_base);
    let mut registro = registro_da_pasta(&base)?;
    // Substituir = remover o antigo e adicionar o novo.
    registro.remover(&codigo.codigo);
    registro.adicionar(codigo)?;
    registro.guardar_em_ficheiro(caminho_codigos_json(&base))?;
    Ok(registro.todos().into_iter().cloned().collect())
}

/// Remove um código personalizado (os padrões não podem ser removidos)
/// e devolve a lista completa de códigos.
#[tauri::command]
fn remover_codigo(pasta_base: String, codigo: String) -> Result<Vec<CodigoPersonalizado>, String> {
    let base = PathBuf::from(&pasta_base);
    let mut registro = registro_da_pasta(&base)?;
    if !registro.remover(&codigo) {
        return Err(format!(
            "O código \"{codigo}\" não pode ser removido (é um dos 4 padrões ou não existe)."
        ));
    }
    registro.guardar_em_ficheiro(caminho_codigos_json(&base))?;
    Ok(registro.todos().into_iter().cloned().collect())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            validar_mapa,
            validar_grade,
            ler_mapa,
            escrever_mapa,
            validar_mapa_com_ficheiros,
            listar_ficheiros_registados,
            listar_pastas,
            guardar_pastas,
            listar_codigos,
            validar_codigo,
            guardar_codigo,
            remover_codigo
        ])
        .run(tauri::generate_context!())
        .expect("erro ao correr a aplicação Make It!");
}

#[cfg(test)]
mod testes {
    use super::PastaRegistada;

    /// Um `pastas.json` antigo (sem `icone`/`comando`) continua a ler:
    /// os campos novos são opcionais com `#[serde(default)]`.
    #[test]
    fn pastas_json_antigo_sem_icone_e_comando_le() {
        let json = r#"[{
            "codigo": "MUS_FM", "nome": "Músicas FM",
            "caminho": "C:\\Radio\\Musicas_FM", "tipo": "musica"
        }]"#;
        let pastas: Vec<PastaRegistada> = serde_json::from_str(json).unwrap();
        assert_eq!(pastas.len(), 1);
        assert_eq!(pastas[0].icone, None);
        assert_eq!(pastas[0].comando, None);
    }

    /// O `pastas.json` que o Gestor do Play It! escreve — com os tipos
    /// `locucao`/`pausa`/`comando` e os campos `icone`/`comando` —
    /// sobrevive a uma volta completa (ler → guardar → ler) sem perda.
    #[test]
    fn pastas_json_do_gestor_sobrevive_a_volta_completa() {
        let json = r#"[
            {"codigo": "LOC", "nome": "Locuções", "caminho": "C:\\Radio\\Locucoes",
             "tipo": "locucao", "icone": "locucao.png", "comando": null},
            {"codigo": "Pausa", "nome": "Pausa", "caminho": "C:\\Radio\\Pausa",
             "tipo": "pausa", "icone": null, "comando": null},
            {"codigo": "SAT", "nome": "Satélite", "caminho": "C:\\Radio\\Sat",
             "tipo": "comando", "icone": "sat.png", "comando": "SAT ON"}
        ]"#;
        let pastas: Vec<PastaRegistada> = serde_json::from_str(json).unwrap();
        let guardado = serde_json::to_string_pretty(&pastas).unwrap();
        let relidas: Vec<PastaRegistada> = serde_json::from_str(&guardado).unwrap();
        assert_eq!(relidas, pastas);
        assert_eq!(relidas[0].tipo, "locucao");
        assert_eq!(relidas[0].icone.as_deref(), Some("locucao.png"));
        assert_eq!(relidas[2].tipo, "comando");
        assert_eq!(relidas[2].comando.as_deref(), Some("SAT ON"));
    }
}
