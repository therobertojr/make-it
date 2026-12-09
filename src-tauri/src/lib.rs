//! Make It! — camada Tauri (IPC fino).
//!
//! Regra do guia §3.2: os comandos Tauri são FINOS e delegam no
//! `radio-core`. Não há lógica de rádio nesta camada: validar, ler e
//! escrever passam pelo parser canónico do core (ou pelo sistema de
//! ficheiros, no caso de ler/escrever), e a UI só recebe o resultado.
//!
//! Contratos usados do `radio_core` (nomes EXATOS, verificados contra
//! o core real 0.1.0 com `cargo check` em 08/12/2026):
//! - `radio_core::map_parser::parse_map_com_registro(&str, &RegistroCodigos) -> (MapFile, Vec<ParseError>)`
//!   (com o registro de `codigos.json`; `parse_map` é só o atalho com os 3 padrões)
//! - `radio_core::map_parser::parse_grade(&str) -> (Grade, Vec<ParseError>)`
//!   (blocos + itens fixos da grade; `parse_grade_blocks` é só a vista
//!   de blocos — quem guarda grades usa `parse_grade`, A1)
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

use radio_core::map_parser::{MapFile, MapItemKind, ParseError};
use radio_core::operadores::{
    pode, BancoOperadores, NivelOperador, Permissao, Sessao, NOME_FICHEIRO_BANCO,
};
use radio_core::schedule::{Block, BlockMode};
use radio_core::track::Track;
use radio_core::{
    CodigoPersonalizado, FicheiroRegistado, FsFileStore, Pastas, RegistroCodigos,
    RegistroFicheiros, Resolucao, Resolver, NOME_FICHEIRO_REGISTO,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;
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

// ─── Login de operadores (item 0.4, AU-C3/AU-A1/AU-M12/AU-M41) ────────
// A app arranca em modo "sem operador": sem sessão, funciona como
// Visitante (só leitura). A sessão vive só em memória — NÃO persiste
// entre arranques: o login é feito a cada arranque. O banco de
// operadores (`operadores.db`, SQLite via radio-core) fica na pasta
// de configuração da app; cada programa tem o seu banco (ver
// `decisoes-execucao.md`). O hash da senha nunca sai do backend:
// a UI só recebe nome, nível e os sinalizadores.

/// Estado partilhado da app: banco de operadores + sessão atual.
struct EstadoApp {
    banco: Mutex<BancoOperadores>,
    sessao: Mutex<Option<Sessao>>,
}

impl EstadoApp {
    /// Estado de teste, com banco em memória (Admin inicial
    /// `admin` / `admin123`, com troca obrigatória).
    #[cfg(test)]
    fn em_memoria() -> EstadoApp {
        EstadoApp {
            banco: Mutex::new(BancoOperadores::abrir_em_memoria().expect("banco em memória")),
            sessao: Mutex::new(None),
        }
    }
}

/// A sessão, tal como a UI a vê (sem hash — o hash nunca sai do backend).
#[derive(Debug, Clone, Serialize)]
pub struct SessaoInfo {
    pub nome: String,
    pub nivel: String,
    pub trocar_senha: bool,
}

impl SessaoInfo {
    fn da(sessao: &Sessao) -> SessaoInfo {
        SessaoInfo {
            nome: sessao.operador.nome.clone(),
            nivel: sessao.operador.nivel.como_texto().to_string(),
            trocar_senha: sessao.operador.trocar_senha,
        }
    }
}

/// Um operador na lista de login (só ativos; sem hash).
#[derive(Debug, Clone, Serialize)]
pub struct OperadorLogin {
    pub nome: String,
    pub nivel: String,
}

/// Um operador para a vista de administração (sem hash).
#[derive(Debug, Clone, Serialize)]
pub struct OperadorInfo {
    pub nome: String,
    pub nivel: String,
    pub ativo: bool,
    pub trocar_senha: bool,
}

impl OperadorInfo {
    fn do_banco(operador: &radio_core::operadores::Operador) -> OperadorInfo {
        OperadorInfo {
            nome: operador.nome.clone(),
            nivel: operador.nivel.como_texto().to_string(),
            ativo: operador.ativo,
            trocar_senha: operador.trocar_senha,
        }
    }
}

/// Exige uma sessão com permissão para a ação; devolve a sessão.
/// Sem sessão, a mensagem explica o modo Visitante; com sessão sem
/// permissão, diz quem é o operador e o que falta.
/// B1: com `trocar_senha = true` (ex.: primeiro login do Admin com a
/// senha temporária), TODAS as ações são recusadas — só a troca da
/// própria senha (que não passa por aqui) e sair são permitidas.
fn exigir_permissao(
    estado: &EstadoApp,
    permissao: Permissao,
    acao: &str,
) -> Result<Sessao, String> {
    let sessao = estado
        .sessao
        .lock()
        .map_err(|_| "Estado da sessão bloqueado.".to_string())?;
    match sessao.as_ref() {
        None => Err(format!(
            "Sem sessão: inicie sessão como Operador ou Admin para {acao} — \
             sem login, o Make It! funciona só em leitura (Visitante)."
        )),
        Some(s) if s.operador.trocar_senha => Err(format!(
            "O operador \"{}\" tem de trocar a senha temporária antes de operar — \
             troque a senha no painel de login. Nenhuma outra ação é permitida.",
            s.operador.nome
        )),
        Some(s) if pode(s, permissao) => Ok(s.clone()),
        Some(s) => {
            let so_quem = match permissao {
                Permissao::GerirOperadores
                | Permissao::GerirPastas
                | Permissao::GerirCodigos => "só o Admin pode",
                _ => "só o Operador ou o Admin podem",
            };
            Err(format!(
                "O operador \"{}\" ({}) não tem permissão para {acao} — {so_quem}.",
                s.operador.nome,
                s.operador.nivel.como_texto()
            ))
        }
    }
}

fn listar_operadores_info(estado: &EstadoApp) -> Result<Vec<OperadorInfo>, String> {
    let banco = estado
        .banco
        .lock()
        .map_err(|_| "Banco de operadores bloqueado.".to_string())?;
    let lista = banco.listar_operadores()?;
    Ok(lista.iter().map(OperadorInfo::do_banco).collect())
}

/// Operadores ativos para a lista da tela de login (nome + nível).
fn listar_operadores_login_interno(estado: &EstadoApp) -> Result<Vec<OperadorLogin>, String> {
    let banco = estado
        .banco
        .lock()
        .map_err(|_| "Banco de operadores bloqueado.".to_string())?;
    let lista = banco.listar_operadores()?;
    Ok(lista
        .iter()
        .filter(|op| op.ativo)
        .map(|op| OperadorLogin {
            nome: op.nome.clone(),
            nivel: op.nivel.como_texto().to_string(),
        })
        .collect())
}

#[tauri::command]
fn listar_operadores_login(estado: tauri::State<EstadoApp>) -> Result<Vec<OperadorLogin>, String> {
    listar_operadores_login_interno(&estado)
}

/// Autentica um operador e abre a sessão (só em memória — a sessão
/// expira ao fechar o programa). Se `trocar_senha` vier a `true`,
/// a UI tem de forçar a troca antes de deixar operar.
fn iniciar_sessao_operador_interno(
    nome: String,
    senha: String,
    estado: &EstadoApp,
) -> Result<SessaoInfo, String> {
    let sessao = {
        let banco = estado
            .banco
            .lock()
            .map_err(|_| "Banco de operadores bloqueado.".to_string())?;
        banco.autenticar(&nome, &senha)?
    };
    let info = SessaoInfo::da(&sessao);
    *estado
        .sessao
        .lock()
        .map_err(|_| "Estado da sessão bloqueado.".to_string())? = Some(sessao);
    Ok(info)
}

#[tauri::command]
fn iniciar_sessao_operador(
    nome: String,
    senha: String,
    estado: tauri::State<EstadoApp>,
) -> Result<SessaoInfo, String> {
    iniciar_sessao_operador_interno(nome, senha, &estado)
}

/// A sessão atual (`None` = sem operador, modo Visitante).
fn sessao_operador_atual_interno(estado: &EstadoApp) -> Option<SessaoInfo> {
    estado
        .sessao
        .lock()
        .ok()
        .and_then(|s| s.as_ref().map(SessaoInfo::da))
}

#[tauri::command]
fn sessao_operador_atual(estado: tauri::State<EstadoApp>) -> Option<SessaoInfo> {
    sessao_operador_atual_interno(&estado)
}

/// Termina a sessão (logout): a app volta ao modo Visitante.
fn terminar_sessao_operador_interno(estado: &EstadoApp)  {
    if let Ok(mut sessao) = estado.sessao.lock() {
        *sessao = None;
    }
}

#[tauri::command]
fn terminar_sessao_operador(estado: tauri::State<EstadoApp>)  {
    terminar_sessao_operador_interno(&estado)
}

/// Altera a própria senha (precisa da senha atual). Só o próprio
/// operador pode alterar a sua senha; para repor a senha de outro
/// operador, o Admin usa `repor_senha_operador`.
fn alterar_senha_operador_interno(
    nome: String,
    senha_atual: String,
    senha_nova: String,
    estado: &EstadoApp,
) -> Result<SessaoInfo, String> {
    let sessao_atual = estado
        .sessao
        .lock()
        .map_err(|_| "Estado da sessão bloqueado.".to_string())?
        .clone()
        .ok_or_else(|| "Sem sessão: inicie sessão para trocar a senha.".to_string())?;
    if sessao_atual.operador.nome != nome {
        return Err("Só pode alterar a sua própria senha.".to_string());
    }
    {
        let banco = estado
            .banco
            .lock()
            .map_err(|_| "Banco de operadores bloqueado.".to_string())?;
        banco.alterar_senha(&nome, &senha_atual, &senha_nova)?;
        let operador = banco
            .buscar(&nome)?
            .ok_or_else(|| format!("Operador não encontrado: \"{nome}\""))?;
        let nova_sessao = Sessao {
            operador,
            inicio: sessao_atual.inicio,
        };
        let info = SessaoInfo::da(&nova_sessao);
        *estado
            .sessao
            .lock()
            .map_err(|_| "Estado da sessão bloqueado.".to_string())? = Some(nova_sessao);
        Ok(info)
    }
}

#[tauri::command]
fn alterar_senha_operador(
    nome: String,
    senha_atual: String,
    senha_nova: String,
    estado: tauri::State<EstadoApp>,
) -> Result<SessaoInfo, String> {
    alterar_senha_operador_interno(nome, senha_atual, senha_nova, &estado)
}

/// Todos os operadores (Admin): vista de administração.
fn listar_operadores_interno(estado: &EstadoApp) -> Result<Vec<OperadorInfo>, String> {
    exigir_permissao(estado, Permissao::GerirOperadores, "gerir operadores")?;
    listar_operadores_info(estado)
}

#[tauri::command]
fn listar_operadores(estado: tauri::State<EstadoApp>) -> Result<Vec<OperadorInfo>, String> {
    listar_operadores_interno(&estado)
}

/// Cria um operador (Admin) e devolve a lista atualizada.
fn criar_operador_interno(
    nome: String,
    senha: String,
    nivel: NivelOperador,
    estado: &EstadoApp,
) -> Result<Vec<OperadorInfo>, String> {
    exigir_permissao(estado, Permissao::GerirOperadores, "criar operadores")?;
    {
        let banco = estado
            .banco
            .lock()
            .map_err(|_| "Banco de operadores bloqueado.".to_string())?;
        banco.criar_operador(&nome, &senha, nivel)?;
    }
    listar_operadores_info(estado)
}

#[tauri::command]
fn criar_operador(
    nome: String,
    senha: String,
    nivel: NivelOperador,
    estado: tauri::State<EstadoApp>,
) -> Result<Vec<OperadorInfo>, String> {
    criar_operador_interno(nome, senha, nivel, &estado)
}

/// Ativa um operador desativado (Admin) e devolve a lista atualizada.
fn ativar_operador_interno(
    nome: String,
    estado: &EstadoApp,
) -> Result<Vec<OperadorInfo>, String> {
    exigir_permissao(estado, Permissao::GerirOperadores, "ativar operadores")?;
    {
        let banco = estado
            .banco
            .lock()
            .map_err(|_| "Banco de operadores bloqueado.".to_string())?;
        banco.ativar(&nome)?;
    }
    listar_operadores_info(estado)
}

#[tauri::command]
fn ativar_operador(
    nome: String,
    estado: tauri::State<EstadoApp>,
) -> Result<Vec<OperadorInfo>, String> {
    ativar_operador_interno(nome, &estado)
}

/// Desativa um operador (Admin) e devolve a lista atualizada.
/// Recusa desativar o último administrador ativo.
fn desativar_operador_interno(
    nome: String,
    estado: &EstadoApp,
) -> Result<Vec<OperadorInfo>, String> {
    exigir_permissao(estado, Permissao::GerirOperadores, "desativar operadores")?;
    {
        let banco = estado
            .banco
            .lock()
            .map_err(|_| "Banco de operadores bloqueado.".to_string())?;
        banco.desativar(&nome)?;
    }
    listar_operadores_info(estado)
}

#[tauri::command]
fn desativar_operador(
    nome: String,
    estado: tauri::State<EstadoApp>,
) -> Result<Vec<OperadorInfo>, String> {
    desativar_operador_interno(nome, &estado)
}

/// Repõe a senha de um operador (Admin, sem exigir a senha atual):
/// a senha reposta é temporária e o operador tem de trocá-la no
/// próximo login.
fn repor_senha_operador_interno(
    nome: String,
    nova_senha: String,
    estado: &EstadoApp,
) -> Result<(), String> {
    let sessao = exigir_permissao(estado, Permissao::GerirOperadores, "repor senhas")?;
    let banco = estado
        .banco
        .lock()
        .map_err(|_| "Banco de operadores bloqueado.".to_string())?;
    banco.repor_senha(&sessao, &nome, &nova_senha)
}

#[tauri::command]
fn repor_senha_operador(
    nome: String,
    nova_senha: String,
    estado: tauri::State<EstadoApp>,
) -> Result<(), String> {
    repor_senha_operador_interno(nome, nova_senha, &estado)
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
/// Usa o registro de códigos da pasta base (`codigos.json`, quando
/// existe; sem ele, os 3 padrões VH/VHC/HC): um código personalizado
/// registado (ex.: `VHTV`, `VHTVP1`) é aceite; sem registro, é um
/// aviso de "código desconhecido" (AU-C4).
///
/// Devolve a lista de avisos (cada aviso inclui o nº da linha).
/// Um mapa sem avisos devolve uma lista vazia — e NÃO um erro.
#[tauri::command]
fn validar_mapa(texto: String, pasta_base: String) -> Result<Vec<String>, String> {
    let base = PathBuf::from(&pasta_base);
    let registro = registro_da_pasta(&base)?;
    let (_mapa, erros) = radio_core::parse_map_com_registro(&texto, &registro);
    Ok(erros.iter().map(aviso).collect())
}

/// Valida uma grade musical com o parser canónico do `radio-core`
/// (A1: `parse_grade` — blocos E itens fixos; uma grade item a item
/// válida dá 0 avisos, como uma grade só de blocos).
///
/// N2 (3ª bateria): usa o registro de códigos da pasta base
/// (`parse_grade_com_registro`) — com o registro padrão, um item
/// fixo com código personalizado registado (ex.: VHTV) era rejeitado
/// aqui (e no `escrever_mapa`) sem motivo.
/// Devolve a lista de avisos (cada aviso inclui o nº da linha).
/// Uma grade sem avisos devolve uma lista vazia.
#[tauri::command]
fn validar_grade(texto: String, pasta_base: String) -> Result<Vec<String>, String> {
    let base = PathBuf::from(&pasta_base);
    let registro = registro_da_pasta(&base)?;
    let (_grade, erros) = radio_core::parse_grade_com_registro(&texto, &registro);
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

/// Diz se uma linha é uma linha de grade (`BLOCO ...`).
fn eh_linha_bloco(linha: &str) -> bool {
    let l = linha.trim();
    let maiusculas = l.to_ascii_uppercase();
    maiusculas == "BLOCO"
        || (maiusculas.starts_with("BLOCO")
            && maiusculas["BLOCO".len()..].starts_with(char::is_whitespace))
}

/// Escreve um ficheiro `.txt` no disco (mapa ou grade).
///
/// Valida o conteúdo com o parser canónico ANTES de escrever. Um
/// ficheiro com linhas `BLOCO ...` é uma grade — incluindo as linhas
/// de itens fixos (`06:05 MUS:1234`, A1): uma grade com blocos e itens
/// fixos já NÃO é "conteúdo misto" (a recusa do AU-M14 morreu com o
/// A1, porque o parser da grade deixou de ignorar as linhas de itens
/// — nada se perde ao guardar). Um ficheiro sem linhas `BLOCO` é um
/// mapa comercial, validado com o registro de códigos da pasta base
/// (AU-C4).
///
/// Os avisos do parser são NÃO-FATAIS por desenho (AU-M14): um mapa
/// com um único código errado pode ser guardado — como rascunho, por
/// exemplo. Por isso esta função devolve `Ok(avisos)`: o ficheiro é
/// escrito e a UI mostra os avisos ao operador. Só os erros de escrita
/// devolvem `Err`.
fn escrever_mapa_interno(
    caminho: String,
    conteudo: String,
    pasta_base: String,
    estado: &EstadoApp,
) -> Result<Vec<String>, String> {
    exigir_permissao(
        estado,
        Permissao::CriarMapasGrades,
        "criar/editar/guardar mapas e grades",
    )?;
    let base = PathBuf::from(&pasta_base);
    let registro = registro_da_pasta(&base)?;
    let parece_grade = conteudo
        .lines()
        .any(|linha| eh_linha_bloco(linha.trim()));
    let erros = if parece_grade {
        // N2: a grade valida-se com o registro da pasta base (já
        // carregado acima) — um item fixo com código personalizado
        // registado é válido.
        let (_grade, erros) = radio_core::parse_grade_com_registro(&conteudo, &registro);
        erros
    } else {
        let (_mapa, erros) = radio_core::parse_map_com_registro(&conteudo, &registro);
        erros
    };
    let avisos: Vec<String> = erros.iter().map(aviso).collect();
    std::fs::write(&caminho, conteudo)
        .map_err(|erro| format!("Não foi possível escrever o ficheiro \"{caminho}\": {erro}"))?;
    Ok(avisos)
}

#[tauri::command]
fn escrever_mapa(
    caminho: String,
    conteudo: String,
    pasta_base: String,
    estado: tauri::State<EstadoApp>,
) -> Result<Vec<String>, String> {
    escrever_mapa_interno(caminho, conteudo, pasta_base, &estado)
}

/// Diz se um ficheiro já existe no disco (para a UI confirmar antes
/// de escrever por cima — AU-M36).
#[tauri::command]
fn existe_ficheiro(caminho: String) -> bool {
    Path::new(&caminho).is_file()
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
/// e, quando existir, `codigos.json`). As pastas lêem-se do
/// `pastas.json` da pasta base (M1) — com os nomes fixos do guia §7 só
/// como fallback, para a validação "ficheiro em falta" não dar falsos
/// positivos quando a emissora renomeia pastas no Gestor.
#[tauri::command]
fn validar_mapa_com_ficheiros(texto: String, pasta_base: String) -> Result<Vec<String>, String> {
    let base = PathBuf::from(&pasta_base);
    let registro = registro_da_pasta(&base)?;
    let (mapa, erros) = radio_core::parse_map_com_registro(&texto, &registro);
    let mut avisos: Vec<String> = erros.iter().map(aviso).collect();
    // M1: as pastas registadas (`pastas.json`) valem; sem ele, os nomes
    // fixos do guia §7. Um `pastas.json` inválido cai também para os
    // nomes fixos (a validação não bloqueia por ele — quem o deteta e
    // o reporta é `listar_pastas`).
    let pastas = Pastas::carregar_de_ficheiro(&base).unwrap_or_else(|_| Pastas::nova(base.clone()));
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

/// Lista as pastas registadas, com a origem da lista (AU-A2).
///
/// `origem` distingue "inexistente" de "inválido":
/// - `"ficheiro"` — leu o `pastas.json` da pasta base;
/// - `"padrao"` — não há `pastas.json`; devolve as 6 pastas padrão
///   (guardar é seguro: não há ficheiro para apagar).
/// Um `pastas.json` corrompido devolve `Err` (nunca as padrão em
/// silêncio): a primeira edição não pode apagar o original — ver
/// `guardar_pastas`.
#[derive(Debug, Clone, Serialize)]
pub struct ListaPastas {
    pub pastas: Vec<PastaRegistada>,
    pub origem: String,
}

/// Lista as pastas registadas (`pastas.json` na pasta base; sem ele,
/// as 6 pastas padrão).
#[tauri::command]
fn listar_pastas(pasta_base: String) -> Result<ListaPastas, String> {
    let base = PathBuf::from(&pasta_base);
    let caminho = caminho_pastas_json(&base);
    if caminho.exists() {
        let texto = std::fs::read_to_string(&caminho)
            .map_err(|e| format!("Não foi possível ler {}: {e}", caminho.display()))?;
        let pastas: Vec<PastaRegistada> = serde_json::from_str(&texto).map_err(|e| {
            format!(
                "pastas.json inválido em {}: {e} — o ficheiro NÃO foi alterado. \
                 Corrija-o (ou apague-o) manualmente antes de guardar pastas.",
                caminho.display()
            )
        })?;
        Ok(ListaPastas {
            pastas,
            origem: "ficheiro".to_string(),
        })
    } else {
        Ok(ListaPastas {
            pastas: pastas_padrao(&base),
            origem: "padrao".to_string(),
        })
    }
}

/// Guarda as pastas registadas em `pastas.json` na pasta base.
///
/// Recusa-se a escrever por cima de um `pastas.json` existente mas
/// inválido (AU-A2): um ficheiro corrompido nunca é apagado pela
/// primeira edição — o operador tem de o corrigir ou apagar à mão.
fn guardar_pastas_interno(
    pasta_base: String,
    pastas: Vec<PastaRegistada>,
    estado: &EstadoApp,
) -> Result<(), String> {
    exigir_permissao(estado, Permissao::GerirPastas, "criar/editar/remover pastas")?;
    let base = PathBuf::from(&pasta_base);
    let caminho = caminho_pastas_json(&base);
    if caminho.exists() {
        let texto = std::fs::read_to_string(&caminho)
            .map_err(|e| format!("Não foi possível ler {}: {e}", caminho.display()))?;
        if let Err(e) = serde_json::from_str::<Vec<PastaRegistada>>(&texto) {
            return Err(format!(
                "pastas.json inválido em {}: {e} — o ficheiro NÃO foi alterado. \
                 Corrija-o (ou apague-o) manualmente antes de guardar pastas.",
                caminho.display()
            ));
        }
    }
    let json = serde_json::to_string_pretty(&pastas)
        .map_err(|e| format!("Não foi possível serializar as pastas: {e}"))?;
    std::fs::write(&caminho, json)
        .map_err(|e| format!("Não foi possível escrever {}: {e}", caminho.display()))
}

#[tauri::command]
fn guardar_pastas(
    pasta_base: String,
    pastas: Vec<PastaRegistada>,
    estado: tauri::State<EstadoApp>,
) -> Result<(), String> {
    guardar_pastas_interno(pasta_base, pastas, &estado)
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
///
/// Recusa um código com a pasta vazia (AU-M18): um código sem pasta
/// faria o resolvedor sortear na pasta base inteira. A validação
/// principal vive na UI (`CadastroCodigos.guardar`); esta é a
/// segunda barreira, no backend.
fn guardar_codigo_interno(
    pasta_base: String,
    codigo: CodigoPersonalizado,
    estado: &EstadoApp,
) -> Result<Vec<CodigoPersonalizado>, String> {
    exigir_permissao(estado, Permissao::GerirCodigos, "criar/editar códigos")?;
    if codigo.pasta.trim().is_empty() {
        return Err(format!(
            "O código {:?} não pode ser guardado sem pasta: indique a pasta (relativa à pasta base) onde o resolvedor procura os ficheiros.",
            codigo.codigo.trim().to_ascii_uppercase()
        ));
    }
    let base = PathBuf::from(&pasta_base);
    let mut registro = registro_da_pasta(&base)?;
    // Substituir = remover o antigo e adicionar o novo.
    registro.remover(&codigo.codigo);
    registro.adicionar(codigo)?;
    registro.guardar_em_ficheiro(caminho_codigos_json(&base))?;
    Ok(registro.todos().into_iter().cloned().collect())
}

#[tauri::command]
fn guardar_codigo(
    pasta_base: String,
    codigo: CodigoPersonalizado,
    estado: tauri::State<EstadoApp>,
) -> Result<Vec<CodigoPersonalizado>, String> {
    guardar_codigo_interno(pasta_base, codigo, &estado)
}

/// Remove um código personalizado (os padrões não podem ser removidos)
/// e devolve a lista completa de códigos.
fn remover_codigo_interno(
    pasta_base: String,
    codigo: String,
    estado: &EstadoApp,
) -> Result<Vec<CodigoPersonalizado>, String> {
    exigir_permissao(estado, Permissao::GerirCodigos, "remover códigos")?;
    let base = PathBuf::from(&pasta_base);
    let mut registro = registro_da_pasta(&base)?;
    if !registro.remover(&codigo) {
        return Err(format!(
            "O código \"{codigo}\" não pode ser removido (é um dos 3 padrões — VH, VHC, HC — ou não existe)."
        ));
    }
    registro.guardar_em_ficheiro(caminho_codigos_json(&base))?;
    Ok(registro.todos().into_iter().cloned().collect())
}

#[tauri::command]
fn remover_codigo(
    pasta_base: String,
    codigo: String,
    estado: tauri::State<EstadoApp>,
) -> Result<Vec<CodigoPersonalizado>, String> {
    remover_codigo_interno(pasta_base, codigo, &estado)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // Banco de operadores na pasta de configuração da app
            // (cria o Admin inicial `admin` / `admin123` quando vazio).
            let dir = app
                .path()
                .app_config_dir()
                .map_err(|e| format!("Sem pasta de configuração: {e}"))?;
            let banco = BancoOperadores::abrir(&dir.join(NOME_FICHEIRO_BANCO))
                .map_err(|e| format!("Não foi possível abrir o banco de operadores: {e}"))?;
            app.manage(EstadoApp {
                banco: Mutex::new(banco),
                sessao: Mutex::new(None),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            listar_operadores_login,
            iniciar_sessao_operador,
            sessao_operador_atual,
            terminar_sessao_operador,
            alterar_senha_operador,
            listar_operadores,
            criar_operador,
            ativar_operador,
            desativar_operador,
            repor_senha_operador,
            validar_mapa,
            validar_grade,
            ler_mapa,
            escrever_mapa,
            existe_ficheiro,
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
    use super::*;
    use radio_core::codigos::{CodigoPersonalizado, ModoResolucao, TipoCodigo};
    use radio_core::operadores::{
        NOME_ADMIN_INICIAL, SENHA_TEMPORARIA_ADMIN_INICIAL,
    };

    /// Estado de teste com sessão autenticada no nível indicado
    /// (Admin = `admin`/`admin123`; Operador/Visitante criados
    /// como "locutor"/"senha123").
    fn estado_logado(nivel: NivelOperador) -> EstadoApp {
        let estado = EstadoApp::em_memoria();
        if nivel == NivelOperador::Admin {
            let sessao = {
                let banco = estado.banco.lock().unwrap();
                banco
                    .autenticar(NOME_ADMIN_INICIAL, SENHA_TEMPORARIA_ADMIN_INICIAL)
                    .unwrap()
            };
            *estado.sessao.lock().unwrap() = Some(sessao);
            // B1: a sessão de teste do Admin troca a senha temporária
            // logo após o login — sem isto, o portão da troca
            // obrigatória recusava todas as escritas dos testes.
            alterar_senha_operador_interno(
                NOME_ADMIN_INICIAL.to_string(),
                SENHA_TEMPORARIA_ADMIN_INICIAL.to_string(),
                "senha-definitiva".to_string(),
                &estado,
            )
            .unwrap();
        } else {
            let sessao = {
                let banco = estado.banco.lock().unwrap();
                banco.criar_operador("locutor", "senha123", nivel).unwrap();
                banco.autenticar("locutor", "senha123").unwrap()
            };
            *estado.sessao.lock().unwrap() = Some(sessao);
        }
        estado
    }

    /// Registo de teste com o código personalizado VHTV, guardado em
    /// `codigos.json` dentro de `dir`.
    fn registo_com_vhtv(dir: &Path) -> PathBuf {
        let mut registro = RegistroCodigos::padrao();
        let codigo = CodigoPersonalizado::novo(
            "VHTV",
            "Vinhetas de verão",
            TipoCodigo::PastaSorteio,
            "Vinhetas/Verao",
            None,
            ModoResolucao::SorteioNaPasta,
        )
        .unwrap();
        registro.adicionar(codigo).unwrap();
        registro
            .guardar_em_ficheiro(dir.join("codigos.json"))
            .unwrap();
        dir.to_path_buf()
    }

    /// AU-C4: `validar_mapa` aceita o código personalizado VHTV
    /// quando está registado em `codigos.json`…
    #[test]
    fn validar_mapa_aceita_codigo_personalizado_registado() {
        let dir = std::env::temp_dir().join("make-it-teste-au-c4-com-registo");
        std::fs::create_dir_all(&dir).unwrap();
        let base = registo_com_vhtv(&dir);
        let avisos = validar_mapa(
            "08:00 VHTV, 55, VHTVP1, VHC, HC".to_string(),
            base.to_string_lossy().to_string(),
        )
        .unwrap();
        // VHTVP1 não está registado: só ele aparece como aviso.
        assert_eq!(avisos.len(), 1);
        assert!(avisos[0].contains("VHTVP1"), "avisos: {avisos:?}");
    }

    /// …e rejeita-o quando não há registro (só os 3 padrões).
    #[test]
    fn validar_mapa_rejeita_codigo_personalizado_sem_registo() {
        let dir = std::env::temp_dir().join("make-it-teste-au-c4-sem-registo");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("codigos.json"));
        let avisos = validar_mapa(
            "08:00 VHTV, 55, VHC, HC".to_string(),
            dir.to_string_lossy().to_string(),
        )
        .unwrap();
        assert_eq!(avisos.len(), 1);
        assert!(avisos[0].contains("VHTV"), "avisos: {avisos:?}");
    }

    /// AU-C4: `escrever_mapa` grava um mapa com código personalizado
    /// registado (antes desta fatia, recusava-se a escrever).
    #[test]
    fn escrever_mapa_grava_codigo_personalizado_registado() {
        let dir = std::env::temp_dir().join("make-it-teste-au-c4-escrever");
        std::fs::create_dir_all(&dir).unwrap();
        let base = registo_com_vhtv(&dir);
        let caminho = dir.join("2026-12-08-seg.txt");
        let _ = std::fs::remove_file(&caminho);
        let estado = estado_logado(NivelOperador::Operador);
        escrever_mapa_interno(
            caminho.to_string_lossy().to_string(),
            "08:00 VHTV, 55, VHC, HC\n".to_string(),
            base.to_string_lossy().to_string(),
            &estado,
        )
        .unwrap();
        assert!(caminho.exists());
    }

    /// AU-M14: `escrever_mapa` grava um mapa com um aviso não-fatal
    /// (código desconhecido) e DEVOLVE o aviso — o mapa pode ser
    /// guardado como rascunho em vez de ficar bloqueado.
    #[test]
    fn escrever_mapa_grava_com_aviso_nao_fatal_e_devolve_o_aviso() {
        let dir = std::env::temp_dir().join("make-it-teste-au-m14-aviso");
        std::fs::create_dir_all(&dir).unwrap();
        let caminho = dir.join("rascunho.txt");
        let _ = std::fs::remove_file(&caminho);
        let estado = estado_logado(NivelOperador::Operador);
        let avisos = escrever_mapa_interno(
            caminho.to_string_lossy().to_string(),
            "08:00 ZZ, 55, VHC, HC\n".to_string(),
            dir.to_string_lossy().to_string(),
            &estado,
        )
        .unwrap();
        assert_eq!(avisos.len(), 1);
        assert!(avisos[0].contains("ZZ"), "avisos: {avisos:?}");
        assert!(caminho.exists());
    }

    /// A1 (revê o AU-M14): uma grade com blocos E linhas de itens
    /// fixos já NÃO é "conteúdo misto" — guarda-se como grade, e a
    /// releitura com o parser canónico devolve os itens fixos (a
    /// volta abrir → guardar não perde linhas).
    #[test]
    fn escrever_grade_com_itens_fixos_preserva_os_itens() {
        let dir = std::env::temp_dir().join("make-it-teste-a1-grade-itens");
        std::fs::create_dir_all(&dir).unwrap();
        let caminho = dir.join("seg.txt");
        let _ = std::fs::remove_file(&caminho);
        let estado = estado_logado(NivelOperador::Operador);
        let conteudo = "BLOCO 06:00-09:00 | PASTA=MUS_FM | REGRA=sorteio\n\
                        06:05 MUS:1234\n\
                        06:09 MUS:0871\n\
                        BLOCO 09:00-12:00 | PASTA=MUS_FM | REGRA=sorteio\n";
        let avisos = escrever_mapa_interno(
            caminho.to_string_lossy().to_string(),
            conteudo.to_string(),
            dir.to_string_lossy().to_string(),
            &estado,
        )
        .unwrap();
        assert!(avisos.is_empty(), "avisos: {avisos:?}");
        let guardado = std::fs::read_to_string(&caminho).unwrap();
        assert_eq!(guardado, conteudo);
        let (grade, erros) = radio_core::parse_grade(&guardado);
        assert!(erros.is_empty(), "erros: {erros:?}");
        assert_eq!(grade.blocos.len(), 2);
        assert_eq!(grade.itens_fixos.len(), 2);
        assert_eq!(grade.itens_fixos[0].items[0].raw, "MUS:1234");
        assert_eq!(grade.itens_fixos[1].items[0].raw, "MUS:0871");
    }

    /// A1: `validar_grade` aceita uma grade item a item (0 avisos) e
    /// continua a assinalar o lixo.
    #[test]
    fn validar_grade_aceita_itens_fixos_e_assinala_lixo() {
        let dir = std::env::temp_dir().join("make-it-teste-n2-validar-grade");
        std::fs::create_dir_all(&dir).unwrap();
        let base = dir.to_string_lossy().to_string();
        let avisos = validar_grade(
            "06:05 MUS:1234\n06:09 MUS:0871\nBLOCO 06:00-09:00 | PASTA=MUS_FM\n".to_string(),
            base.clone(),
        )
        .unwrap();
        assert!(avisos.is_empty(), "avisos: {avisos:?}");
        let avisos =
            validar_grade("06:05 MUS:1234\nlixo qualquer\n".to_string(), base).unwrap();
        assert_eq!(avisos.len(), 1);
        assert!(avisos[0].contains("2"), "aviso: {:?}", avisos[0]);
    }

    /// N2 (3ª bateria): `validar_grade` aceita um item fixo com
    /// código personalizado registado em `codigos.json` (VHTV) — com
    /// o registro padrão era rejeitado.
    #[test]
    fn validar_grade_aceita_codigo_personalizado_registado() {
        let dir = std::env::temp_dir().join("make-it-teste-n2-grade-vhtv");
        std::fs::create_dir_all(&dir).unwrap();
        let base = registo_com_vhtv(&dir);
        let avisos = validar_grade(
            "06:05 VHTV, 55\nBLOCO 06:00-09:00 | PASTA=MUS_FM\n".to_string(),
            base.to_string_lossy().to_string(),
        )
        .unwrap();
        assert!(avisos.is_empty(), "avisos: {avisos:?}");
    }

    /// M1: `validar_mapa_com_ficheiros` lê o `pastas.json` — uma pasta
    /// de músicas renomeada no Gestor (`Acervo`) deixa de dar falso
    /// "ficheiro em falta" para `MUS:234`. (Não usar `Musicas_FM`
    /// aqui: o resolvedor já a tenta como alternativa de `Musicas`
    /// — AU-B5 — por isso não distinguia o antes/depois do M1.)
    #[test]
    fn validar_mapa_com_ficheiros_usa_pastas_json() {
        let dir = std::env::temp_dir().join("make-it-teste-m1-pastas-json");
        // Diretório partilhado entre corridas: limpar primeiro, para
        // não herdar um pastas.json (ou uma Musicas_FM) de outra corrida.
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let acervo = dir.join("Acervo");
        std::fs::create_dir_all(&acervo).unwrap();
        std::fs::write(acervo.join("0234 - Musica.mp3"), b"").unwrap();
        // Sem pastas.json, o nome fixo é `Musicas` — o ficheiro em
        // `Acervo` não é encontrado (falso positivo do M1).
        let _ = std::fs::remove_file(dir.join("pastas.json"));
        let avisos = validar_mapa_com_ficheiros(
            "06:05 MUS:234\n".to_string(),
            dir.to_string_lossy().to_string(),
        )
        .unwrap();
        assert_eq!(avisos.len(), 1, "sem pastas.json devia dar em falta: {avisos:?}");
        assert!(avisos[0].contains("em falta"), "aviso: {:?}", avisos[0]);
        // Com pastas.json a apontar a música para `Acervo`, o
        // mesmo mapa valida sem avisos.
        let pastas = pastas_padrao(&dir);
        let mut com_acervo = pastas.clone();
        com_acervo[0].caminho = acervo.to_string_lossy().to_string();
        let json = serde_json::to_string_pretty(&com_acervo).unwrap();
        std::fs::write(dir.join("pastas.json"), json).unwrap();
        let avisos = validar_mapa_com_ficheiros(
            "06:05 MUS:234\n".to_string(),
            dir.to_string_lossy().to_string(),
        )
        .unwrap();
        assert!(avisos.is_empty(), "com pastas.json não devia dar avisos: {avisos:?}");
    }

    /// B1: com `trocar_senha = true`, escrever mapa/pastas/códigos é
    /// recusado — mas a troca da própria senha continua a funcionar e
    /// desbloqueia tudo.
    #[test]
    fn trocar_senha_obrigatoria_bloqueia_tudo_menos_a_troca() {
        let estado = EstadoApp::em_memoria();
        iniciar_sessao_operador_interno(
            NOME_ADMIN_INICIAL.to_string(),
            SENHA_TEMPORARIA_ADMIN_INICIAL.to_string(),
            &estado,
        )
        .unwrap();
        assert!(sessao_operador_atual_interno(&estado).unwrap().trocar_senha);
        let dir = std::env::temp_dir().join("make-it-teste-b1-trocar-senha");
        std::fs::create_dir_all(&dir).unwrap();
        let caminho = dir.join("mapa.txt");
        let _ = std::fs::remove_file(&caminho);
        let erro = escrever_mapa_interno(
            caminho.to_string_lossy().to_string(),
            "08:00 VH, 55\n".to_string(),
            dir.to_string_lossy().to_string(),
            &estado,
        )
        .unwrap_err();
        assert!(erro.contains("trocar a senha"), "erro: {erro}");
        assert!(!caminho.exists());
        let erro_pastas = guardar_pastas_interno(
            dir.to_string_lossy().to_string(),
            pastas_padrao(&dir),
            &estado,
        )
        .unwrap_err();
        assert!(erro_pastas.contains("trocar a senha"), "erro: {erro_pastas}");
        // A troca da própria senha NÃO passa pelo portão — funciona.
        let info = alterar_senha_operador_interno(
            NOME_ADMIN_INICIAL.to_string(),
            SENHA_TEMPORARIA_ADMIN_INICIAL.to_string(),
            "senha-definitiva".to_string(),
            &estado,
        )
        .unwrap();
        assert!(!info.trocar_senha);
        // Depois da troca, escrever volta a funcionar.
        escrever_mapa_interno(
            caminho.to_string_lossy().to_string(),
            "08:00 VH, 55\n".to_string(),
            dir.to_string_lossy().to_string(),
            &estado,
        )
        .unwrap();
        assert!(caminho.exists());
    }

    /// AU-M18 (backend): `guardar_codigo` recusa código com pasta vazia.
    #[test]
    fn guardar_codigo_recusa_pasta_vazia() {
        let dir = std::env::temp_dir().join("make-it-teste-au-m18-pasta-vazia");
        std::fs::create_dir_all(&dir).unwrap();
        let codigo = CodigoPersonalizado {
            codigo: "VHTV".to_string(),
            descricao: "Vinhetas de verão".to_string(),
            tipo: TipoCodigo::PastaSorteio,
            pasta: "   ".to_string(),
            padrao_arquivo: None,
            modo: ModoResolucao::SorteioNaPasta,
        };
        let estado = estado_logado(NivelOperador::Admin);
        let erro =
            guardar_codigo_interno(dir.to_string_lossy().to_string(), codigo, &estado).unwrap_err();
        assert!(erro.contains("sem pasta"), "erro: {erro}");
        assert!(!dir.join("codigos.json").exists());
    }

    /// AU-A2: sem `pastas.json`, `listar_pastas` devolve as padrão
    /// com origem "padrao" (guardar é seguro: não há ficheiro).
    #[test]
    fn listar_pastas_sem_ficheiro_devolve_padrao() {
        let dir = std::env::temp_dir().join("make-it-teste-au-a2-sem-ficheiro");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("pastas.json"));
        let lista = listar_pastas(dir.to_string_lossy().to_string()).unwrap();
        assert_eq!(lista.origem, "padrao");
        assert_eq!(lista.pastas.len(), 6);
    }

    /// AU-A2: com `pastas.json` válido, a origem é "ficheiro".
    #[test]
    fn listar_pastas_com_ficheiro_devolve_origem_ficheiro() {
        let dir = std::env::temp_dir().join("make-it-teste-au-a2-com-ficheiro");
        std::fs::create_dir_all(&dir).unwrap();
        let pastas = pastas_padrao(&dir);
        let estado = estado_logado(NivelOperador::Admin);
        guardar_pastas_interno(dir.to_string_lossy().to_string(), pastas, &estado).unwrap();
        let lista = listar_pastas(dir.to_string_lossy().to_string()).unwrap();
        assert_eq!(lista.origem, "ficheiro");
        assert_eq!(lista.pastas.len(), 6);
    }

    /// AU-A2: `pastas.json` corrompido é `Err` (nunca as padrão em
    /// silêncio) e `guardar_pastas` recusa-se a escrever por cima —
    /// o original sobrevive à primeira edição.
    #[test]
    fn pastas_json_corrompido_nao_e_apagado_pela_primeira_edicao() {
        let dir = std::env::temp_dir().join("make-it-teste-au-a2-corrompido");
        std::fs::create_dir_all(&dir).unwrap();
        let caminho = dir.join("pastas.json");
        std::fs::write(&caminho, "[{isto nao e json").unwrap();
        let base = dir.to_string_lossy().to_string();
        let erro = listar_pastas(base.clone()).unwrap_err();
        assert!(erro.contains("inválido"), "erro: {erro}");
        let pastas = pastas_padrao(&dir);
        let estado = estado_logado(NivelOperador::Admin);
        let erro_guardar = guardar_pastas_interno(base, pastas, &estado).unwrap_err();
        assert!(erro_guardar.contains("inválido"), "erro: {erro_guardar}");
        assert_eq!(
            std::fs::read_to_string(&caminho).unwrap(),
            "[{isto nao e json"
        );
    }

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

    // ─── Login de operadores (item 0.4, AU-C3/AU-A1) ───────────────

    /// Sem sessão, a app arranca como Visitante: a lista de login
    /// mostra o Admin inicial e a sessão atual é `None`.
    #[test]
    fn sem_sessao_arranca_como_visitante_e_lista_o_admin() {
        let estado = EstadoApp::em_memoria();
        assert!(sessao_operador_atual_interno(&estado).is_none());
        let lista = listar_operadores_login_interno(&estado).unwrap();
        assert_eq!(lista.len(), 1);
        assert_eq!(lista[0].nome, NOME_ADMIN_INICIAL);
        assert_eq!(lista[0].nivel, "admin");
    }

    /// Login com a senha temporária abre a sessão com troca
    /// obrigatória; senha errada falha e não abre sessão.
    #[test]
    fn login_admin_temporario_exige_troca_e_senha_errada_falha() {
        let estado = EstadoApp::em_memoria();
        let info = iniciar_sessao_operador_interno(
            NOME_ADMIN_INICIAL.to_string(),
            SENHA_TEMPORARIA_ADMIN_INICIAL.to_string(),
            &estado,
        )
        .unwrap();
        assert_eq!(info.nome, NOME_ADMIN_INICIAL);
        assert_eq!(info.nivel, "admin");
        assert!(info.trocar_senha);
        assert!(sessao_operador_atual_interno(&estado).is_some());
        terminar_sessao_operador_interno(&estado);
        assert!(sessao_operador_atual_interno(&estado).is_none());
        let erro = iniciar_sessao_operador_interno(
            NOME_ADMIN_INICIAL.to_string(),
            "errada".to_string(),
            &estado,
        )
        .unwrap_err();
        assert!(erro.contains("Senha incorreta"), "erro: {erro}");
        assert!(sessao_operador_atual_interno(&estado).is_none());
    }

    /// A troca forçada da senha limpa `trocar_senha` na sessão.
    #[test]
    fn troca_forcada_da_senha_limpa_o_sinalizador() {
        let estado = EstadoApp::em_memoria();
        iniciar_sessao_operador_interno(
            NOME_ADMIN_INICIAL.to_string(),
            SENHA_TEMPORARIA_ADMIN_INICIAL.to_string(),
            &estado,
        )
        .unwrap();
        let info = alterar_senha_operador_interno(
            NOME_ADMIN_INICIAL.to_string(),
            SENHA_TEMPORARIA_ADMIN_INICIAL.to_string(),
            "senha-definitiva".to_string(),
            &estado,
        )
        .unwrap();
        assert!(!info.trocar_senha);
        terminar_sessao_operador_interno(&estado);
        assert!(iniciar_sessao_operador_interno(
            NOME_ADMIN_INICIAL.to_string(),
            "senha-definitiva".to_string(),
            &estado,
        )
        .is_ok());
    }

    /// Sem sessão, escrever mapa/pastas/códigos é recusado com a
    /// mensagem do modo Visitante — e nada é escrito.
    #[test]
    fn sem_sessao_escrita_e_recusada_com_mensagem_de_visitante() {
        let estado = EstadoApp::em_memoria();
        let dir = std::env::temp_dir().join("make-it-teste-login-sem-sessao");
        std::fs::create_dir_all(&dir).unwrap();
        let caminho = dir.join("mapa.txt");
        let erro = escrever_mapa_interno(
            caminho.to_string_lossy().to_string(),
            "08:00 VH, 55\n".to_string(),
            dir.to_string_lossy().to_string(),
            &estado,
        )
        .unwrap_err();
        assert!(erro.contains("Sem sessão"), "erro: {erro}");
        assert!(erro.contains("Visitante"), "erro: {erro}");
        assert!(!caminho.exists());
        let erro_pastas = guardar_pastas_interno(
            dir.to_string_lossy().to_string(),
            pastas_padrao(&dir),
            &estado,
        )
        .unwrap_err();
        assert!(erro_pastas.contains("Sem sessão"), "erro: {erro_pastas}");
    }

    /// Visitante não guarda mapas; Operador guarda mapas mas não
    /// pastas nem códigos; Admin guarda tudo.
    #[test]
    fn niveis_veem_a_matriz_de_permissoes_nos_comandos() {
        let dir = std::env::temp_dir().join("make-it-teste-login-niveis");
        std::fs::create_dir_all(&dir).unwrap();
        let caminho = dir.join("mapa.txt");
        let _ = std::fs::remove_file(&caminho);
        // Visitante: mapa recusado.
        let visitante = estado_logado(NivelOperador::Visitante);
        let erro = escrever_mapa_interno(
            caminho.to_string_lossy().to_string(),
            "08:00 VH, 55\n".to_string(),
            dir.to_string_lossy().to_string(),
            &visitante,
        )
        .unwrap_err();
        assert!(erro.contains("não tem permissão"), "erro: {erro}");
        assert!(!caminho.exists());
        // Operador: mapa aceite, pastas recusadas.
        let operador = estado_logado(NivelOperador::Operador);
        escrever_mapa_interno(
            caminho.to_string_lossy().to_string(),
            "08:00 VH, 55\n".to_string(),
            dir.to_string_lossy().to_string(),
            &operador,
        )
        .unwrap();
        assert!(caminho.exists());
        let erro = guardar_pastas_interno(
            dir.to_string_lossy().to_string(),
            pastas_padrao(&dir),
            &operador,
        )
        .unwrap_err();
        assert!(erro.contains("só o Admin"), "erro: {erro}");
        // Admin: pastas aceites.
        let admin = estado_logado(NivelOperador::Admin);
        guardar_pastas_interno(
            dir.to_string_lossy().to_string(),
            pastas_padrao(&dir),
            &admin,
        )
        .unwrap();
        assert!(dir.join("pastas.json").exists());
    }

    /// Gestão de operadores: só o Admin lista/cria/desativa; um
    /// Operador é recusado; a reposição de senha marca troca.
    #[test]
    fn gestao_de_operadores_e_so_do_admin() {
        let operador = estado_logado(NivelOperador::Operador);
        let erro = listar_operadores_interno(&operador).unwrap_err();
        assert!(erro.contains("não tem permissão"), "erro: {erro}");
        let erro = criar_operador_interno(
            "novo".to_string(),
            "senha123".to_string(),
            NivelOperador::Operador,
            &operador,
        )
        .unwrap_err();
        assert!(erro.contains("não tem permissão"), "erro: {erro}");

        let admin = estado_logado(NivelOperador::Admin);
        let lista = criar_operador_interno(
            "maria".to_string(),
            "senha123".to_string(),
            NivelOperador::Operador,
            &admin,
        )
        .unwrap();
        assert_eq!(lista.len(), 2);
        assert!(lista.iter().any(|op| op.nome == "maria"));
        // Repor a senha da maria: a antiga deixa de valer e a troca
        // passa a obrigatória.
        repor_senha_operador_interno("maria".to_string(), "senha-reposta".to_string(), &admin)
            .unwrap();
        let lista = listar_operadores_interno(&admin).unwrap();
        let maria = lista.iter().find(|op| op.nome == "maria").unwrap();
        assert!(maria.trocar_senha);
        let sessao = iniciar_sessao_operador_interno(
            "maria".to_string(),
            "senha-reposta".to_string(),
            &admin,
        )
        .unwrap();
        assert!(sessao.trocar_senha);
        // Voltar a entrar como Admin para desativar/ativar a maria.
        // A senha já não é a temporária: estado_logado(Admin) trocou-a
        // para "senha-definitiva" (B1).
        iniciar_sessao_operador_interno(
            NOME_ADMIN_INICIAL.to_string(),
            "senha-definitiva".to_string(),
            &admin,
        )
        .unwrap();
        desativar_operador_interno("maria".to_string(), &admin).unwrap();
        let login = listar_operadores_login_interno(&admin).unwrap();
        assert!(login.iter().all(|op| op.nome != "maria"));
        ativar_operador_interno("maria".to_string(), &admin).unwrap();
        let login = listar_operadores_login_interno(&admin).unwrap();
        assert!(login.iter().any(|op| op.nome == "maria"));
    }
}
