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

use radio_core::clientes::{CadastroClientes, Cliente, NOME_FICHEIRO_CLIENTES};
use radio_core::contratos::{CadastroContratos, Contrato, NOME_FICHEIRO_CONTRATOS};
use radio_core::map_parser::{GradeRule, MapFile, MapItemKind, ParseError};
use radio_core::operadores::{
    pode, BancoOperadores, NivelOperador, Permissao, Sessao, NOME_FICHEIRO_BANCO,
};
use radio_core::schedule::{
    validar_grade_dia, BlocoParaValidacao, BloqueiosRepeticao, ItemGradeValidacao,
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
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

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
                Permissao::GerirOperadores | Permissao::GerirPastas | Permissao::GerirCodigos => {
                    "só o Admin pode"
                }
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
fn terminar_sessao_operador_interno(estado: &EstadoApp) {
    if let Ok(mut sessao) = estado.sessao.lock() {
        *sessao = None;
    }
}

#[tauri::command]
fn terminar_sessao_operador(estado: tauri::State<EstadoApp>) {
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
fn ativar_operador_interno(nome: String, estado: &EstadoApp) -> Result<Vec<OperadorInfo>, String> {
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
    let parece_grade = conteudo.lines().any(|linha| eh_linha_bloco(linha.trim()));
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

/// Um aviso de bloqueio/repetição para a UI (o mesmo modelo de
/// `radio_core::schedule::AvisoBloqueio`, com a cor como texto
/// — `"amarelo"`, `"vermelho"`, `"branco"` ou `"azul"`).
#[derive(Debug, Clone, Serialize)]
pub struct AvisoBloqueioDto {
    pub cor: String,
    pub mensagem: String,
    pub minuto_agenda: u32,
    pub titulo: String,
}

/// Nome do ficheiro (último segmento do caminho).
fn nome_ficheiro(caminho: &str) -> String {
    Path::new(caminho)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| caminho.to_string())
}

/// Nº de ficheiros de áudio na pasta (só contam ficheiros; pasta
/// inexistente → 0).
fn contar_ficheiros_audio(pasta: &Path) -> usize {
    let Ok(entradas) = std::fs::read_dir(pasta) else {
        return 0;
    };
    entradas
        .flatten()
        .filter(|e| {
            e.path().is_file()
                && e.file_name()
                    .to_str()
                    .map(radio_core::e_audio)
                    .unwrap_or(false)
        })
        .count()
}

/// Duração média de uma música na pasta, em minutos: média das
/// durações registadas dos ficheiros da pasta (mínimo 1 min); sem
/// durações registadas, 3 (a estimativa dos testes do validador).
fn duracao_media_min(registros: &RegistroFicheiros, pasta: &Path) -> u32 {
    let duracoes: Vec<u64> = registros
        .ficheiros
        .iter()
        .filter_map(|f| {
            if Path::new(&f.ficheiro).starts_with(pasta) {
                f.duracao_ms
            } else {
                None
            }
        })
        .collect();
    if duracoes.is_empty() {
        return 3;
    }
    let media_ms = duracoes.iter().sum::<u64>() / duracoes.len() as u64;
    ((media_ms / 60_000).max(1)) as u32
}

/// "HH:MM" de minutos desde as 00:00.
fn hhmm(minutos: u16) -> String {
    format!("{:02}:{:02}", minutos / 60, minutos % 60)
}

/// Valida uma grade musical contra os bloqueios de repetição
/// (P0-10, G3): a mesma música dentro do bloqueio padrão
/// (vermelho), o mesmo artista dentro do bloqueio específico
/// (amarelo), o código sem pasta nem ficheiro (branco) e o bloco
/// impossível de preencher sem repetir (azul).
///
/// `texto` é a grade de UM dia (a que `gerarGradeTxt` escreve); a UI
/// chama uma vez por dia. A validação AVISA, não impede — nada aqui
/// bloqueia a gravação.
///
/// O amarelo precisa do artista (ID3): o núcleo v1 não tem
/// metadados de artista em lado nenhum (o cadastro só guarda
/// nome/tipo/código/duração/hash), por isso o artista é sempre
/// `None` e o amarelo não dispara nesta versão — o validador já o
/// suportaria quando a leitura de ID3 existir. O vermelho aqui é por
/// TÍTULO de ficheiro; a UI já assinala o vermelho por CÓDIGO (o
/// mesmo comercial dentro de 120 min) — por isso a aba usa deste
/// comando só o amarelo, o branco e o azul.
#[tauri::command]
fn validar_bloqueios_grade(
    texto: String,
    pasta_base: String,
) -> Result<Vec<AvisoBloqueioDto>, String> {
    let base = PathBuf::from(&pasta_base);
    let registro = registro_da_pasta(&base)?;
    let (grade, _erros) = radio_core::parse_grade_com_registro(&texto, &registro);
    let pastas = Pastas::carregar_de_ficheiro(&base).unwrap_or_else(|_| Pastas::nova(base.clone()));
    let registros = RegistroFicheiros::carregar_de_ficheiro(base.join(NOME_FICHEIRO_REGISTO))?;
    let agora = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // Itens fixos: só os que identificam UM ficheiro (comercial
    // numérico e MUS:/TRILHA:/TEXTO:). Vinhetas, hora certa e
    // códigos personalizados rodam por desenho — não são um ficheiro
    // fixo e não contam aqui (o branco desses códigos vive na
    // validação da UI, por código desconhecido). A validade é a da
    // hora actual, como em `validar_mapa_com_ficheiros`.
    let mut itens: Vec<ItemGradeValidacao> = Vec::new();
    for entrada in &grade.itens_fixos {
        for item in &entrada.items {
            let minuto = entrada.time_minutes as u32;
            match &item.kind {
                MapItemKind::Comercial(codigo) => {
                    let validos = registros.validos_para_codigo(codigo, agora);
                    itens.push(ItemGradeValidacao {
                        // O comercial É o código: os spots rodam, e
                        // repetir o código é a repetição que conta.
                        titulo: radio_core::chave_codigo(codigo),
                        artista: None,
                        minuto_agenda: minuto,
                        codigo: Some(item.raw.clone()),
                        tem_ficheiro: !validos.is_empty(),
                    });
                }
                MapItemKind::Musica(codigo)
                | MapItemKind::Trilha(codigo)
                | MapItemKind::Texto(codigo) => {
                    let validos = registros.validos_para_codigo(codigo, agora);
                    let titulo = validos
                        .iter()
                        .map(|f| nome_ficheiro(&f.ficheiro))
                        .min()
                        .unwrap_or_else(|| item.raw.clone());
                    itens.push(ItemGradeValidacao {
                        titulo,
                        artista: None,
                        minuto_agenda: minuto,
                        codigo: Some(item.raw.clone()),
                        tem_ficheiro: !validos.is_empty(),
                    });
                }
                _ => {}
            }
        }
    }

    // Blocos: ficheiros distintos na pasta + duração média. O fim
    // de um bloco noturno (fim ≤ início) cai no dia seguinte.
    let mut blocos: Vec<BlocoParaValidacao> = Vec::new();
    for bloco in &grade.blocos {
        let pasta = pastas.caminho(&bloco.folder);
        let fim = if bloco.end_minutes > bloco.start_minutes {
            bloco.end_minutes
        } else {
            bloco.end_minutes + 1440
        };
        blocos.push(BlocoParaValidacao {
            nome: format!("{}–{}", hhmm(bloco.start_minutes), hhmm(bloco.end_minutes)),
            inicio_agenda: bloco.start_minutes as u32,
            fim_agenda: fim as u32,
            ficheiros_disponiveis: contar_ficheiros_audio(&pasta),
            duracao_media_musica_min: duracao_media_min(&registros, &pasta),
            exige_sem_repetir: matches!(
                bloco.rule,
                GradeRule::SemRepetir2h | GradeRule::SemRepetirArtista1h
            ),
        });
    }

    let avisos = validar_grade_dia(&itens, &blocos, &BloqueiosRepeticao::default());
    Ok(avisos
        .into_iter()
        .map(|a| AvisoBloqueioDto {
            cor: a.cor.as_str().to_string(),
            mensagem: a.mensagem,
            minuto_agenda: a.minuto_agenda,
            titulo: a.titulo,
        })
        .collect())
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
///   Um `pastas.json` corrompido devolve `Err` (nunca as padrão em
///   silêncio): a primeira edição não pode apagar o original — ver
///   `guardar_pastas`.
#[derive(Debug, Clone, Serialize)]
pub struct ListaPastas {
    pub pastas: Vec<PastaRegistada>,
    pub origem: String,
}

// ─── Cadastro comercial (OPEC mínimo, P0-11) ──────────────────────────
//
// Clientes e contratos vivem em `clientes.json` / `contratos.json`
// na pasta base, no mesmo padrão de `registos.json` / `codigos.json`:
// ficheiro inexistente → cadastro vazio (não é erro); ficheiro
// inválido → erro legível, sem apagar o original. A validação é a
// canónica do `radio-core` (`CadastroClientes` /
// `CadastroContratos::carregar_de_json`): a UI já não lê nem escreve
// estes JSON com `ler_mapa` / `escrever_mapa` — essa volta morreu
// aqui, porque o `escrever_mapa` valida o conteúdo como mapa/grade
// e os avisos do parser ao guardar JSON eram ruído.
//
// A escrita exige sessão de Operador/Admin (o mesmo portão dos
// mapas — `Permissao::CriarMapasGrades`); a leitura é livre, como
// `ler_mapa`.

/// Lista os clientes do cadastro comercial (`clientes.json` na pasta
/// base). Ficheiro inexistente → lista vazia.
#[tauri::command]
fn listar_clientes(pasta_base: String) -> Result<Vec<Cliente>, String> {
    let base = PathBuf::from(&pasta_base);
    let cadastro = CadastroClientes::carregar_de_ficheiro(base.join(NOME_FICHEIRO_CLIENTES))?;
    Ok(cadastro.clientes)
}

/// Guarda a lista inteira de clientes em `clientes.json`.
///
/// Valida a lista (ids únicos e não vazios; nome obrigatório) e a
/// integridade: um cliente removido nesta gravação não pode ter
/// contratos — a remoção é recusada com a mesma mensagem de
/// `CadastroClientes::remover`.
fn guardar_clientes_interno(
    pasta_base: String,
    clientes: Vec<Cliente>,
    estado: &EstadoApp,
) -> Result<(), String> {
    exigir_permissao(
        estado,
        Permissao::CriarMapasGrades,
        "criar/editar/guardar o cadastro comercial",
    )?;
    let base = PathBuf::from(&pasta_base);
    let cadastro = CadastroClientes {
        versao: 1,
        clientes,
    };
    let json = cadastro
        .guardar_em_json()
        .map_err(|e| format!("Não foi possível serializar o cadastro de clientes: {e}"))?;
    // Revalidação canónica ao ler (nome obrigatório, …).
    let cadastro = CadastroClientes::carregar_de_json(&json)?;
    let mut ids: Vec<&str> = Vec::new();
    for cliente in &cadastro.clientes {
        if cliente.id.trim().is_empty() {
            return Err("Há um cliente sem id no cadastro.".to_string());
        }
        if ids.contains(&cliente.id.as_str()) {
            return Err(format!(
                "O id {:?} está atribuído a mais do que um cliente.",
                cliente.id
            ));
        }
        ids.push(cliente.id.as_str());
    }
    // Integridade: clientes removidos nesta gravação.
    let antigo = CadastroClientes::carregar_de_ficheiro(base.join(NOME_FICHEIRO_CLIENTES))?;
    let contratos = CadastroContratos::carregar_de_ficheiro(base.join(NOME_FICHEIRO_CONTRATOS))?;
    for cliente in &antigo.clientes {
        if !ids.contains(&cliente.id.as_str()) {
            let n = contratos.do_cliente(&cliente.id).len();
            if n > 0 {
                return Err(format!(
                    "O cliente \"{}\" não pode ser removido: ainda tem {n} contrato(s). Remova primeiro os contratos do cliente e volte a tentar.",
                    cliente.nome
                ));
            }
        }
    }
    cadastro.guardar_em_ficheiro(base.join(NOME_FICHEIRO_CLIENTES))
}

#[tauri::command]
fn guardar_clientes(
    pasta_base: String,
    clientes: Vec<Cliente>,
    estado: tauri::State<EstadoApp>,
) -> Result<(), String> {
    guardar_clientes_interno(pasta_base, clientes, &estado)
}

/// Lista os contratos do cadastro comercial (`contratos.json` na
/// pasta base). Ficheiro inexistente → lista vazia.
#[tauri::command]
fn listar_contratos(pasta_base: String) -> Result<Vec<Contrato>, String> {
    let base = PathBuf::from(&pasta_base);
    let cadastro = CadastroContratos::carregar_de_ficheiro(base.join(NOME_FICHEIRO_CONTRATOS))?;
    Ok(cadastro.contratos)
}

/// Guarda a lista inteira de contratos em `contratos.json`.
///
/// Valida a lista pelo caminho canónico de leitura (ID, validade,
/// programação, duplicados — `CadastroContratos::carregar_de_json`)
/// e ainda a vigência: uma programação fora da validade do contrato
/// é recusada, com a mesma mensagem de
/// `CadastroContratos::adicionar_programacao` (a releitura canónica
/// não verifica a vigência). A integridade também vale: um contrato
/// removido nesta gravação não pode ter programação.
fn guardar_contratos_interno(
    pasta_base: String,
    contratos: Vec<Contrato>,
    estado: &EstadoApp,
) -> Result<(), String> {
    exigir_permissao(
        estado,
        Permissao::CriarMapasGrades,
        "criar/editar/guardar o cadastro comercial",
    )?;
    let base = PathBuf::from(&pasta_base);
    let cadastro = CadastroContratos {
        versao: 1,
        contratos,
    };
    let json = cadastro
        .guardar_em_json()
        .map_err(|e| format!("Não foi possível serializar o cadastro de contratos: {e}"))?;
    // Revalidação canónica ao ler (ID, datas, programação,
    // duplicados) — os ids vêm normalizados daqui.
    let cadastro = CadastroContratos::carregar_de_json(&json)?;
    for contrato in &cadastro.contratos {
        for programacao in &contrato.programacao {
            if programacao.data_inicio < contrato.valido_de
                || programacao.data_fim > contrato.valido_ate
            {
                return Err(format!(
                    "A programação ({} a {}) sai da validade do contrato ({} a {}): programe só dentro da vigência.",
                    programacao.data_inicio,
                    programacao.data_fim,
                    contrato.valido_de,
                    contrato.valido_ate
                ));
            }
        }
    }
    let antigo = CadastroContratos::carregar_de_ficheiro(base.join(NOME_FICHEIRO_CONTRATOS))?;
    for contrato in &antigo.contratos {
        if !cadastro.contratos.iter().any(|novo| novo.id == contrato.id)
            && !contrato.programacao.is_empty()
        {
            return Err(format!(
                "O contrato \"{}\" ({}) não pode ser removido: ainda tem {} programação(ões). Remova primeiro a programação do contrato e volte a tentar.",
                contrato.titulo,
                contrato.id,
                contrato.programacao.len()
            ));
        }
    }
    cadastro.guardar_em_ficheiro(base.join(NOME_FICHEIRO_CONTRATOS))
}

#[tauri::command]
fn guardar_contratos(
    pasta_base: String,
    contratos: Vec<Contrato>,
    estado: tauri::State<EstadoApp>,
) -> Result<(), String> {
    guardar_contratos_interno(pasta_base, contratos, &estado)
}

/// O mapa do dia gerado a partir dos contratos, com os comerciais
/// fundidos no mapa do dia principal (C7, bateria v0.2.0-beta.1).
#[derive(Debug, Clone, Serialize)]
pub struct MapaDiaGerado {
    /// Nome do ficheiro do mapa do dia a guardar, na pasta `Mapas`:
    /// o mapa principal existente, ou `AAAA-MM-DD.txt` quando não
    /// há mapa principal para o dia. NUNCA `comercial-AAAA-MM-DD.txt`
    /// — esse ficheiro órfão morreu com a fusão (ver `gerar_mapa_dia`).
    pub ficheiro: String,
    /// Texto do mapa do dia com os comerciais fundidos (ou só os
    /// comerciais, quando não há mapa principal).
    pub texto: String,
    /// Texto só com os comerciais (o mesmo de antes) — a UI
    /// compara-o com a pré-visualização para detetar contratos
    /// desactualizados em disco antes de guardar.
    pub texto_comercial: String,
    /// Nº de inserções geradas.
    pub insercoes: usize,
    /// Nº de inserções que já estavam no mapa principal (saltadas na
    /// fusão — guardar duas vezes não duplica os comerciais).
    pub ja_presentes: usize,
    /// `true` quando havia um mapa principal e os comerciais foram
    /// fundidos nele; `false` quando o mapa do dia é só os comerciais.
    pub fundido_no_principal: bool,
}

/// Dias da semana em pt-BR, domingo (0) a sábado (6) — o mesmo
/// índice de `play-it/src-tauri/src/mapa_dia.rs` (01/01/1970 foi
/// uma quinta-feira, índice 4).
const DIAS_SEMANA_PT: [&str; 7] = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"];

/// Dia da semana em pt-BR de uma data `AAAA-MM-DD` (ou `None` se
/// a data for inválida).
fn dia_semana_pt(data: &str) -> Option<&'static str> {
    let dias = radio_core::agendador::dias_desde_epoca(data)?;
    Some(DIAS_SEMANA_PT[(dias + 4).rem_euclid(7) as usize])
}

/// Procura o mapa do dia principal para a data, em `Mapas/` e
/// depois na pasta base, pela mesma ordem de busca do Play It!
/// (`mapa_dia.rs`): `AAAA-MM-DD-<dia>.txt`, `AAAA-MM-DD-*.txt`
/// (tolerância ao dia da semana errado no nome), `AAAA-MM-DD.txt`,
/// `DD.txt`, `<dia>.txt`, `mapa.txt`. O ficheiro órfão
/// `comercial-AAAA-MM-DD.txt` NUNCA é principal: os comerciais
/// fundem-se no mapa do dia, não o substituem.
fn procurar_mapa_principal(base: &Path, data: &str) -> Option<PathBuf> {
    let partes: Vec<&str> = data.split('-').collect();
    if partes.len() != 3 {
        return None;
    }
    let dia_mes: u32 = partes[2].parse().ok()?;
    let dia_semana = dia_semana_pt(data)?;
    let candidatos = [
        format!("{data}-{dia_semana}.txt"),
        format!("{data}.txt"),
        format!("{dia_mes:02}.txt"),
        format!("{dia_semana}.txt"),
        "mapa.txt".to_string(),
    ];
    for dir in [base.join("Mapas"), base.to_path_buf()] {
        // 1. Data completa com o dia da semana certo.
        let primeiro = dir.join(&candidatos[0]);
        if primeiro.is_file() {
            return Some(primeiro);
        }
        // 2. Tolerância: qualquer `AAAA-MM-DD-*.txt`.
        let prefixo = format!("{data}-");
        if let Ok(entradas) = std::fs::read_dir(&dir) {
            let mut achados: Vec<PathBuf> = entradas
                .filter_map(|e| e.ok())
                .map(|e| e.path())
                .filter(|c| {
                    c.is_file()
                        && c.file_name()
                            .map(|n| {
                                let nome = n.to_string_lossy();
                                nome.starts_with(&prefixo) && nome.ends_with(".txt")
                            })
                            .unwrap_or(false)
                })
                .collect();
            achados.sort();
            if let Some(primeiro) = achados.into_iter().next() {
                return Some(primeiro);
            }
        }
        // 3. Restantes, por ordem.
        for nome in &candidatos[1..] {
            let caminho = dir.join(nome);
            if caminho.is_file() {
                return Some(caminho);
            }
        }
    }
    None
}

/// Minutos desde as 00:00 de uma hora `H:MM`/`HH:MM` no início da
/// linha, ou `None` quando a linha não começa por uma hora.
fn minutos_da_linha(linha: &str) -> Option<u32> {
    let antes = linha.split_whitespace().next()?;
    let mut partes = antes.split(':');
    let horas: u32 = partes.next()?.parse().ok()?;
    let minutos: u32 = partes.next()?.parse().ok()?;
    if partes.next().is_some() || horas > 23 || minutos > 59 {
        return None;
    }
    Some(horas * 60 + minutos)
}

/// `true` se o resto da linha (depois da hora) é um marcador de
/// modo de bloco (`HH:MM FIXO` / `DESCARTE` / `LOCKED`): declara o
/// modo do bloco, não é uma linha de itens — nunca se acrescenta um
/// comercial a ela.
fn eh_marcador_modo(resto: &str) -> bool {
    matches!(
        resto.trim().to_ascii_uppercase().as_str(),
        "FIXO" | "DESCARTE" | "LOCKED"
    )
}

/// Itens de uma linha de mapa (`HH:MM VH, 55, 23` → `["VH", "55",
/// "23"]`), ou `None` quando a linha não é uma linha de itens.
fn itens_da_linha(linha: &str) -> Option<Vec<String>> {
    let resto = linha.split_once(char::is_whitespace)?.1;
    if resto.trim().is_empty() || eh_marcador_modo(resto) {
        return None;
    }
    Some(
        resto
            .split(',')
            .map(|item| item.trim().to_string())
            .filter(|item| !item.is_empty())
            .collect(),
    )
}

/// Marcador de uma linha fundida pela fusão OPEC (`# fundido:
/// HH:MM CODIGO`): uma linha de comentário — o parser canónico
/// ignora linhas `# ...` (AU-B6) — imediatamente antes da linha
/// que recebeu o comercial. Devolve `(minutos, código)`, ou `None`
/// quando a linha não é um marcador de fusão.
fn marcador_fundido(linha: &str) -> Option<(u32, String)> {
    let resto = linha.trim().strip_prefix("# fundido:")?.trim();
    let mut partes = resto.split_whitespace();
    let minutos = minutos_da_linha(partes.next()?)?;
    let codigo = partes.next()?.trim().to_ascii_uppercase();
    if codigo.is_empty() {
        return None;
    }
    Some((minutos, codigo))
}

/// Remove do texto as linhas fundidas por uma fusão anterior
/// (O3-N2, 2.ª ronda): por cada marcador `# fundido: HH:MM
/// CODIGO`, tira o código da linha de itens dessa hora (e a linha
/// inteira, se ficar só com a hora) e apaga o marcador.
///
/// O2-R3-1 (3.ª ronda): a linha fundida é a que o marcador PRECEDE
/// — a busca corre SÓ a partir do índice do marcador, nunca no
/// ficheiro inteiro a partir do índice 0. A busca antiga atingia a
/// PRIMEIRA linha à mesma hora com o código, que pode ser uma linha
/// MANUAL acrescentada depois da fusão (ou antes do marcador):
/// estragava a linha manual e o fantasma fundido sobrevivia. As
/// linhas manuais do operador — sem marcador imediatamente antes —
/// NUNCA são tocadas, mesmo que tenham o mesmo código à mesma hora.
///
/// A fusão insere o marcador imediatamente antes da linha de itens
/// (vários códigos no mesmo break deixam vários marcadores seguidos
/// antes da mesma linha), por isso só se saltam outros marcadores
/// `# fundido:` — a primeira linha de itens a seguir é a linha
/// fundida. Qualquer outra linha (manual, de outro horário,
/// comentário, vazia) pára a busca sem tocar em nada. Uma linha
/// manual colocada à mão IMEDIATAMENTE a seguir a um marcador
/// órfão é indistinguível da linha fundida — o marcador reclama-a
/// como sua; é por isso que o EditorMapa remove o marcador órfão
/// quando o operador apaga a linha de itens (O2-R3-1b).
fn remover_fundidos_antigos(linhas: &mut Vec<String>) {
    let mut i = 0;
    while i < linhas.len() {
        let Some((minutos, codigo)) = marcador_fundido(&linhas[i]) else {
            i += 1;
            continue;
        };
        linhas.remove(i);
        // Só a partir do marcador: saltar outros marcadores
        // `# fundido:` do mesmo break e ficar com a primeira linha
        // de itens a seguir — a linha fundida.
        let mut j = i;
        while j < linhas.len() && marcador_fundido(&linhas[j]).is_some() {
            j += 1;
        }
        if j < linhas.len()
            && minutos_da_linha(&linhas[j]) == Some(minutos)
            && itens_da_linha(&linhas[j]).is_some_and(|itens| {
                itens
                    .iter()
                    .any(|item| item.trim().to_ascii_uppercase() == codigo)
            })
        {
            let indice = j;
            let itens = itens_da_linha(&linhas[indice]).unwrap_or_default();
            let restantes: Vec<String> = itens
                .into_iter()
                .filter(|item| item.trim().to_ascii_uppercase() != codigo)
                .collect();
            if restantes.is_empty() {
                linhas.remove(indice);
            } else {
                let hora = linhas[indice]
                    .split_whitespace()
                    .next()
                    .unwrap_or("")
                    .to_string();
                linhas[indice] = format!("{} {}", hora, restantes.join(", "));
            }
        }
        // Não avançar `i`: a linha seguinte ocupou este índice.
    }
}

/// Funde as inserções de comerciais no texto do mapa do dia
/// principal, mantendo o resto da programação (C7, bateria
/// v0.2.0-beta.1 — decisão: UM mapa do dia, com os comerciais
/// inseridos nos horários programados).
///
/// O3-N2 (2.ª ronda): a fusão RECOMPUTA a partir dos contratos —
/// antes de inserir as programações actuais, remove as linhas
/// fundidas por uma fusão anterior que já não correspondem a
/// nenhuma programação actual (`remover_fundidos_antigos`). Uma
/// programação removida ou remarcada deixa por isso de ir ao ar
/// no mapa guardado; guardar duas vezes as mesmas programações
/// dá o mesmo ficheiro (idempotente).
///
/// Cada comercial inserido leva um marcador `# fundido: HH:MM
/// CODIGO` na linha imediatamente antes — é ele que a próxima
/// fusão usa para saber o que é fundido e o que é manual. O
/// marcador é uma linha de comentário: o parser canónico
/// ignora-a e o `.txt` continua válido.
///
/// Por inserção (`HH:MM`, código), por ordem de hora:
/// - se já existir uma linha de itens a essa hora com o código,
///   salta (idempotente: guardar o mapa duas vezes não duplica);
/// - se existir a linha a essa hora sem o código, acrescenta
///   `, <código>` a essa linha (o mesmo break);
/// - senão insere uma linha nova `HH:MM <código>` na posição
///   cronológica (a seguir a um marcador de modo da mesma hora,
///   quando houver).
///
/// Comentários (`# ...`) e linhas sem hora ficam onde estão; as
/// fins de linha passam a `LF`. Devolve o texto fundido e quantas
/// inserções foram mesmo inseridas. A gémea desta função vive em
/// `play-it/src-tauri/src/mapa_dia.rs` (rede de segurança do Play
/// It!: fundir um `comercial-*` órfão ao carregar) — ao mudar uma,
/// mudar a outra.
fn fundir_comerciais_no_mapa(
    texto_principal: &str,
    insercoes: &[radio_core::contratos::InsercaoMapa],
) -> (String, usize) {
    let mut linhas: Vec<String> = texto_principal
        .replace("\r\n", "\n")
        .lines()
        .map(str::to_string)
        .collect();
    // O3-N2: tirar primeiro o que uma fusão anterior fundiu e já
    // não está programado — só depois inserir as actuais.
    remover_fundidos_antigos(&mut linhas);
    // Sem linhas (ficheiro vazio), a fusão é só os comerciais.
    let mut inseridos = 0usize;
    for insercao in insercoes {
        let minutos = match minutos_da_linha(&insercao.hora) {
            Some(m) => m,
            None => continue,
        };
        let codigo = insercao.codigo.trim().to_ascii_uppercase();
        // Linha de itens à mesma hora?
        let mut alvo: Option<usize> = None;
        let mut marcador_mesma_hora: Option<usize> = None;
        for (indice, linha) in linhas.iter().enumerate() {
            if minutos_da_linha(linha) != Some(minutos) {
                continue;
            }
            if itens_da_linha(linha).is_some() {
                alvo = Some(indice);
                break;
            }
            if eh_marcador_modo(
                linha
                    .split_once(char::is_whitespace)
                    .map(|x| x.1)
                    .unwrap_or(""),
            ) {
                marcador_mesma_hora = Some(indice);
            }
        }
        if let Some(indice) = alvo {
            let itens = itens_da_linha(&linhas[indice]).unwrap_or_default();
            if itens
                .iter()
                .any(|item| item.trim().to_ascii_uppercase() == codigo)
            {
                continue; // já lá está: guardar outra vez não duplica.
            }
            linhas.insert(indice, format!("# fundido: {} {codigo}", insercao.hora));
            linhas[indice + 1] = format!("{}, {codigo}", linhas[indice + 1].trim_end());
            inseridos += 1;
            continue;
        }
        // Linha nova, na posição cronológica (a seguir ao marcador
        // da mesma hora, quando houver).
        let nova = format!("{} {codigo}", insercao.hora);
        let marcador = format!("# fundido: {} {codigo}", insercao.hora);
        if let Some(indice) = marcador_mesma_hora {
            linhas.insert(indice + 1, marcador);
            linhas.insert(indice + 2, nova);
            inseridos += 1;
            continue;
        }
        let posicao = linhas
            .iter()
            .position(|linha| minutos_da_linha(linha).is_some_and(|m| m > minutos))
            .unwrap_or(linhas.len());
        linhas.insert(posicao, marcador);
        linhas.insert(posicao + 1, nova);
        inseridos += 1;
    }
    let mut texto = linhas.join("\n");
    if !texto.is_empty() {
        texto.push('\n');
    }
    (texto, inseridos)
}

/// Gera o mapa do dia para a data (`AAAA-MM-DD`) a partir dos
/// contratos programados (`radio-core::contratos::gerar_mapa_dia`).
/// Data inválida → mapa vazio (o mesmo comportamento da função do
/// core).
///
/// DECISÃO C7 (bateria v0.2.0-beta.1): os comerciais programados
/// fundem-se NO MAPA DO DIA PRINCIPAL. Quando há um mapa principal
/// para o dia (na ordem de busca do Play It!), o texto devolvido é
/// esse mapa com os comerciais inseridos nos horários programados
/// (mantendo o resto da programação); sem mapa principal, o mapa do
/// dia é só os comerciais. O ficheiro a guardar é SEMPRE o do mapa
/// do dia (`AAAA-MM-DD-<dia>.txt` quando existe, senão
/// `AAAA-MM-DD.txt`) — o ficheiro órfão `comercial-AAAA-MM-DD.txt`
/// já não se escreve. Só gera — a UI guarda o texto em `Mapas/` com
/// `escrever_mapa`, que confirma a escrita por cima.
#[tauri::command]
fn gerar_mapa_dia(data: String, pasta_base: String) -> Result<MapaDiaGerado, String> {
    let base = PathBuf::from(&pasta_base);
    let cadastro = CadastroContratos::carregar_de_ficheiro(base.join(NOME_FICHEIRO_CONTRATOS))?;
    let insercoes = radio_core::contratos::gerar_mapa_dia(&data, &cadastro.contratos);
    let texto_comercial = radio_core::contratos::formatar_mapa_dia(&data, &insercoes);
    let (ficheiro, texto, ja_presentes, fundido_no_principal) =
        match procurar_mapa_principal(&base, &data) {
            Some(caminho) => {
                let principal = std::fs::read_to_string(&caminho).map_err(|e| {
                    format!(
                        "Não foi possível ler o mapa do dia {}: {e}",
                        caminho.display()
                    )
                })?;
                let (fundido, inseridos) = fundir_comerciais_no_mapa(&principal, &insercoes);
                let nome = caminho
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| format!("{data}.txt"));
                (
                    nome,
                    fundido,
                    insercoes.len().saturating_sub(inseridos),
                    true,
                )
            }
            None => (format!("{data}.txt"), texto_comercial.clone(), 0, false),
        };
    Ok(MapaDiaGerado {
        ficheiro,
        texto,
        texto_comercial,
        insercoes: insercoes.len(),
        ja_presentes,
        fundido_no_principal,
    })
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
    exigir_permissao(
        estado,
        Permissao::GerirPastas,
        "criar/editar/remover pastas",
    )?;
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

/// Guarda (cria ou edita) um código personalizado no registro
/// e devolve a lista completa de códigos.
///
/// `codigo_antigo` é o código que estava em edição (quando o
/// operador muda o campo Código ao editar — C5, bateria
/// v0.2.0-beta.1): sem ele, a actualização removia e voltava a
/// adicionar o código NOVO e o antigo ficava no registro como
/// duplicado. Com ele, o antigo é removido antes de guardar o novo
/// (um código antigo igual ao novo, ou vazio, não faz nada).
///
/// Criar um código que já existe é RECUSADO (D1-R3-2, 3.ª ronda,
/// residual do O2-N1) — tal como renomear para um código existente:
/// a substituição silenciosa é um defeito, não uma funcionalidade.
/// Editar um código sem mudar o campo Código continua a permitir
/// a actualização (o destino é o próprio código antigo).
///
/// Recusa um código com a pasta vazia (AU-M18): um código sem pasta
/// faria o resolvedor sortear na pasta base inteira. A validação
/// principal vive na UI (`CadastroCodigos.guardar`); esta é a
/// segunda barreira, no backend.
fn guardar_codigo_interno(
    pasta_base: String,
    codigo: CodigoPersonalizado,
    codigo_antigo: Option<String>,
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
    // D1-R3-2 (3.ª ronda, residual do O2-N1): a colisão verifica-se
    // também no caminho de CRIAÇÃO — antes, a guarda abaixo só
    // corria ao renomear (`codigo_antigo: Some`) e criar um código
    // que já existia substituía-o em silêncio: o `remover` do código
    // novo (abaixo) anulava o guarda de duplicados do `adicionar`.
    // Um `codigo_antigo` vazio (`Some("")`) vale como `None`.
    // Se o destino já existe (e é diferente do próprio código
    // antigo), RECUSAR com o erro de duplicado; a UI mostra-o
    // (o `guardar` do CadastroCodigos usa o mesmo `try/catch` para
    // criar e para renomear) e nada muda no registro. Editar sem
    // mudar o código (antigo == novo) continua a permitir a
    // actualização.
    let novo = codigo.codigo.trim().to_ascii_uppercase();
    let antigo = codigo_antigo
        .as_deref()
        .map(|a| a.trim().to_ascii_uppercase())
        .filter(|a| !a.is_empty());
    if antigo.as_deref() != Some(novo.as_str()) && registro.resolver(&novo).is_some() {
        return Err(format!("O código {novo:?} já está registado."));
    }
    // Editar com o código mudado: remover o antigo primeiro — o
    // `remover` recusa os 3 padrões, por isso um antigo padrão (que
    // a UI nunca deixa editar) não apaga nada.
    if let Some(antigo) = &antigo {
        if antigo != &novo {
            registro.remover(antigo);
        }
    }
    // Substituir = remover o (novo) antigo e adicionar o novo.
    // A este ponto o destino é novo ou é o próprio código antigo,
    // por isso o `remover` já não anula o guarda de duplicados.
    registro.remover(&codigo.codigo);
    registro.adicionar(codigo)?;
    registro.guardar_em_ficheiro(caminho_codigos_json(&base))?;
    Ok(registro.todos().into_iter().cloned().collect())
}

#[tauri::command]
fn guardar_codigo(
    pasta_base: String,
    codigo: CodigoPersonalizado,
    codigo_antigo: Option<String>,
    estado: tauri::State<EstadoApp>,
) -> Result<Vec<CodigoPersonalizado>, String> {
    guardar_codigo_interno(pasta_base, codigo, codigo_antigo, &estado)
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
            validar_bloqueios_grade,
            listar_ficheiros_registados,
            listar_clientes,
            guardar_clientes,
            listar_contratos,
            guardar_contratos,
            gerar_mapa_dia,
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
    use radio_core::operadores::{NOME_ADMIN_INICIAL, SENHA_TEMPORARIA_ADMIN_INICIAL};
    use radio_core::TipoFicheiro;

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
        let avisos = validar_grade("06:05 MUS:1234\nlixo qualquer\n".to_string(), base).unwrap();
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
        assert_eq!(
            avisos.len(),
            1,
            "sem pastas.json devia dar em falta: {avisos:?}"
        );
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
        assert!(
            avisos.is_empty(),
            "com pastas.json não devia dar avisos: {avisos:?}"
        );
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
        assert!(
            erro_pastas.contains("trocar a senha"),
            "erro: {erro_pastas}"
        );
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
        let erro = guardar_codigo_interno(dir.to_string_lossy().to_string(), codigo, None, &estado)
            .unwrap_err();
        assert!(erro.contains("sem pasta"), "erro: {erro}");
        assert!(!dir.join("codigos.json").exists());
    }

    /// C5 (bateria v0.2.0-beta.1): editar um código mudando o campo
    /// Código remove o antigo — não ficam os dois no registro.
    #[test]
    fn guardar_codigo_editar_remove_o_antigo() {
        let dir = std::env::temp_dir().join("make-it-teste-c5-editar-codigo");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("codigos.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let codigo = CodigoPersonalizado {
            codigo: "VHTV".to_string(),
            descricao: "Vinhetas de verão".to_string(),
            tipo: TipoCodigo::PastaSorteio,
            pasta: "Vinhetas/Verao".to_string(),
            padrao_arquivo: None,
            modo: ModoResolucao::SorteioNaPasta,
        };
        let lista = guardar_codigo_interno(base.clone(), codigo, None, &estado).unwrap();
        assert!(lista.iter().any(|c| c.codigo == "VHTV"));
        // Editar VHTV → VHTW (o campo Código mudou).
        let novo = CodigoPersonalizado {
            codigo: "VHTW".to_string(),
            descricao: "Vinhetas de verão".to_string(),
            tipo: TipoCodigo::PastaSorteio,
            pasta: "Vinhetas/Verao".to_string(),
            padrao_arquivo: None,
            modo: ModoResolucao::SorteioNaPasta,
        };
        let lista =
            guardar_codigo_interno(base.clone(), novo, Some("VHTV".to_string()), &estado).unwrap();
        assert!(lista.iter().any(|c| c.codigo == "VHTW"), "lista: {lista:?}");
        assert!(
            !lista.iter().any(|c| c.codigo == "VHTV"),
            "o código antigo ficou no registro: {lista:?}"
        );
        assert_eq!(
            lista.iter().filter(|c| c.codigo == "VHTW").count(),
            1,
            "o código novo ficou duplicado: {lista:?}"
        );
    }

    /// O2-N1 (2.ª ronda, residual do C5): renomear um código PARA
    /// um código que já existe é RECUSADO — antes, o `remover` do
    /// código novo anulava o guarda de duplicados do `adicionar` e
    /// o código de destino era substituído em silêncio (o antigo
    /// desaparecia e os mapas com o código de destino passavam a
    /// resolver para a pasta errada).
    #[test]
    fn guardar_codigo_renomear_para_codigo_existente_recusa() {
        let dir = std::env::temp_dir().join("make-it-teste-o2-n1-renomear-existente");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("codigos.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let codigo_v = |codigo: &str, pasta: &str| CodigoPersonalizado {
            codigo: codigo.to_string(),
            descricao: format!("Vinhetas {codigo}"),
            tipo: TipoCodigo::PastaSorteio,
            pasta: pasta.to_string(),
            padrao_arquivo: None,
            modo: ModoResolucao::SorteioNaPasta,
        };
        guardar_codigo_interno(
            base.clone(),
            codigo_v("VHTV", "Vinhetas/Verao"),
            None,
            &estado,
        )
        .unwrap();
        guardar_codigo_interno(
            base.clone(),
            codigo_v("VHTW", "Vinhetas/Inverno"),
            None,
            &estado,
        )
        .unwrap();
        // Editar VHTV → VHTW: o destino já existe.
        let erro = guardar_codigo_interno(
            base.clone(),
            codigo_v("VHTW", "Vinhetas/Verao"),
            Some("VHTV".to_string()),
            &estado,
        )
        .unwrap_err();
        assert!(erro.contains("já está registado"), "erro: {erro}");
        // Os dois códigos ficam intactos, cada um na sua pasta.
        let lista = listar_codigos(base.clone()).unwrap();
        let vhtv = lista
            .iter()
            .find(|c| c.codigo == "VHTV")
            .expect("VHTV sumiu");
        assert_eq!(vhtv.pasta, "Vinhetas/Verao");
        let vhtw = lista
            .iter()
            .find(|c| c.codigo == "VHTW")
            .expect("VHTW sumiu");
        assert_eq!(vhtw.pasta, "Vinhetas/Inverno");
        assert_eq!(lista.iter().filter(|c| c.codigo == "VHTW").count(), 1);
    }

    /// D1-R3-2 (3.ª ronda, residual do O2-N1): CRIAR um código que
    /// já existe é RECUSADO — antes, a guarda de colisão só corria
    /// ao renomear e o caminho de criação (`codigo_antigo: None`)
    /// substituía o código em silêncio (o `remover` prévio anulava
    /// o guarda de duplicados do `adicionar`). A variante
    /// `codigo_antigo: Some("")` também saltava a guarda e é
    /// recusada da mesma forma.
    #[test]
    fn guardar_codigo_criar_codigo_existente_recusa() {
        let dir = std::env::temp_dir().join(format!(
            "make-it-teste-d1-r3-2-criar-existente-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("codigos.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let codigo_v = |codigo: &str, pasta: &str| CodigoPersonalizado {
            codigo: codigo.to_string(),
            descricao: format!("Vinhetas {codigo}"),
            tipo: TipoCodigo::PastaSorteio,
            pasta: pasta.to_string(),
            padrao_arquivo: None,
            modo: ModoResolucao::SorteioNaPasta,
        };
        guardar_codigo_interno(
            base.clone(),
            codigo_v("VHTV", "Vinhetas/Verao"),
            None,
            &estado,
        )
        .unwrap();
        // Criar VHTV outra vez, para outra pasta: recusa.
        let erro = guardar_codigo_interno(
            base.clone(),
            codigo_v("VHTV", "Vinhetas/Inverno"),
            None,
            &estado,
        )
        .unwrap_err();
        assert!(erro.contains("já está registado"), "erro: {erro}");
        // Variante com `codigo_antigo: Some("")`: recusa igual.
        let erro = guardar_codigo_interno(
            base.clone(),
            codigo_v("VHTV", "Vinhetas/Inverno"),
            Some(String::new()),
            &estado,
        )
        .unwrap_err();
        assert!(erro.contains("já está registado"), "erro: {erro}");
        // O código original fica intacto, na pasta dele, uma só vez.
        let lista = listar_codigos(base.clone()).unwrap();
        let vhtv = lista
            .iter()
            .find(|c| c.codigo == "VHTV")
            .expect("VHTV sumiu");
        assert_eq!(vhtv.pasta, "Vinhetas/Verao");
        assert_eq!(lista.iter().filter(|c| c.codigo == "VHTV").count(), 1);
    }

    /// C5: editar sem mudar o código continua a substituir (um só).
    #[test]
    fn guardar_codigo_editar_sem_mudar_o_codigo_nao_duplica() {
        let dir = std::env::temp_dir().join("make-it-teste-c5-editar-mesmo-codigo");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("codigos.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let codigo = CodigoPersonalizado {
            codigo: "VHTV".to_string(),
            descricao: "Vinhetas de verão".to_string(),
            tipo: TipoCodigo::PastaSorteio,
            pasta: "Vinhetas/Verao".to_string(),
            padrao_arquivo: None,
            modo: ModoResolucao::SorteioNaPasta,
        };
        guardar_codigo_interno(base.clone(), codigo.clone(), None, &estado).unwrap();
        let alterado = CodigoPersonalizado {
            descricao: "Vinhetas de verão (nova descrição)".to_string(),
            ..codigo
        };
        let lista =
            guardar_codigo_interno(base.clone(), alterado, Some("VHTV".to_string()), &estado)
                .unwrap();
        assert_eq!(
            lista.iter().filter(|c| c.codigo == "VHTV").count(),
            1,
            "lista: {lista:?}"
        );
        assert_eq!(
            lista
                .iter()
                .find(|c| c.codigo == "VHTV")
                .map(|c| c.descricao.as_str()),
            Some("Vinhetas de verão (nova descrição)")
        );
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

    // ─── Cadastro comercial (OPEC mínimo, P0-11) ─────────────────────

    fn cliente_teste(id: &str, nome: &str) -> Cliente {
        Cliente::novo(id, nome).unwrap()
    }

    fn contrato_teste(id: &str, cliente_id: &str) -> Contrato {
        Contrato::novo(
            id,
            cliente_id,
            "Comercial teste",
            "comercial",
            "2026-01-01",
            "2026-12-31",
            "",
            "",
            "",
            100,
        )
        .unwrap()
    }

    fn programacao_teste() -> radio_core::contratos::ProgramacaoContrato {
        radio_core::contratos::ProgramacaoContrato::nova(
            "2026-12-07",
            "2026-12-13",
            2,
            [true, true, true, true, true, true, true],
            radio_core::contratos::Paridade::Todos,
            &["06:00".to_string(), "12:00".to_string()],
        )
        .unwrap()
    }

    /// Programação de teste com os horários dados (1× por semana,
    /// todos os dias — uma inserção por horário no mapa do dia).
    fn programacao_horas(horas: &[&str]) -> radio_core::contratos::ProgramacaoContrato {
        radio_core::contratos::ProgramacaoContrato::nova(
            "2026-12-07",
            "2026-12-13",
            1,
            [true, true, true, true, true, true, true],
            radio_core::contratos::Paridade::Todos,
            &horas.iter().map(|h| h.to_string()).collect::<Vec<_>>(),
        )
        .unwrap()
    }

    /// P0-11: sem ficheiro, o cadastro comercial é vazio (não é erro).
    #[test]
    fn listar_clientes_e_contratos_sem_ficheiro_devolve_vazio() {
        let dir = std::env::temp_dir().join("make-it-teste-p011-vazio");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("clientes.json"));
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let base = dir.to_string_lossy().to_string();
        assert!(listar_clientes(base.clone()).unwrap().is_empty());
        assert!(listar_contratos(base).unwrap().is_empty());
    }

    /// P0-11: guardar e voltar a ler clientes e contratos (a volta
    /// completa, com o JSON em disco no formato `{"versao": 1, …}`).
    #[test]
    fn guardar_e_listar_clientes_e_contratos() {
        let dir = std::env::temp_dir().join("make-it-teste-p011-volta");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("clientes.json"));
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        guardar_clientes_interno(
            base.clone(),
            vec![cliente_teste("CLI-0001", "Padaria Central")],
            &estado,
        )
        .unwrap();
        let mut contrato = contrato_teste("55", "CLI-0001");
        contrato.programacao.push(programacao_teste());
        guardar_contratos_interno(base.clone(), vec![contrato], &estado).unwrap();
        let clientes = listar_clientes(base.clone()).unwrap();
        assert_eq!(clientes.len(), 1);
        assert_eq!(clientes[0].nome, "Padaria Central");
        let contratos = listar_contratos(base).unwrap();
        assert_eq!(contratos.len(), 1);
        assert_eq!(contratos[0].id, "55");
        assert_eq!(contratos[0].programacao.len(), 1);
    }

    /// P0-11: dois clientes com o mesmo id são recusados.
    #[test]
    fn guardar_clientes_recusa_id_duplicado() {
        let dir = std::env::temp_dir().join("make-it-teste-p011-duplicado");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("clientes.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let erro = guardar_clientes_interno(
            base,
            vec![
                cliente_teste("CLI-0001", "Um"),
                cliente_teste("CLI-0001", "Outro"),
            ],
            &estado,
        )
        .unwrap_err();
        assert!(erro.contains("mais do que um cliente"), "erro: {erro}");
    }

    /// P0-11: um cliente com contratos não se remove — a integridade
    /// é recusada com mensagem clara.
    #[test]
    fn guardar_clientes_recusa_remover_com_contratos() {
        let dir = std::env::temp_dir().join("make-it-teste-p011-cliente-com-contratos");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("clientes.json"));
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        guardar_clientes_interno(
            base.clone(),
            vec![cliente_teste("CLI-0001", "Padaria Central")],
            &estado,
        )
        .unwrap();
        guardar_contratos_interno(
            base.clone(),
            vec![contrato_teste("55", "CLI-0001")],
            &estado,
        )
        .unwrap();
        let erro = guardar_clientes_interno(base, vec![], &estado).unwrap_err();
        assert!(erro.contains("não pode ser removido"), "erro: {erro}");
        assert!(erro.contains("1 contrato"), "erro: {erro}");
    }

    /// P0-11: uma programação fora da validade do contrato é recusada
    /// ao guardar (a releitura canónica não verifica a vigência).
    #[test]
    fn guardar_contratos_recusa_programacao_fora_da_vigencia() {
        let dir = std::env::temp_dir().join("make-it-teste-p011-fora-vigencia");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut contrato = contrato_teste("55", "CLI-0001");
        contrato.programacao.push(
            radio_core::contratos::ProgramacaoContrato::nova(
                "2027-01-04",
                "2027-01-10",
                1,
                [true, true, true, true, true, true, true],
                radio_core::contratos::Paridade::Todos,
                &["06:00".to_string()],
            )
            .unwrap(),
        );
        let erro = guardar_contratos_interno(base, vec![contrato], &estado).unwrap_err();
        assert!(erro.contains("sai da validade"), "erro: {erro}");
    }

    /// P0-11: um contrato com programação não se remove.
    #[test]
    fn guardar_contratos_recusa_remover_com_programacao() {
        let dir = std::env::temp_dir().join("make-it-teste-p011-contrato-com-programacao");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut contrato = contrato_teste("55", "CLI-0001");
        contrato.programacao.push(programacao_teste());
        guardar_contratos_interno(base.clone(), vec![contrato], &estado).unwrap();
        let erro = guardar_contratos_interno(base, vec![], &estado).unwrap_err();
        assert!(erro.contains("não pode ser removido"), "erro: {erro}");
        assert!(erro.contains("1 programação"), "erro: {erro}");
    }

    /// P0-11: o mapa do dia sai ordenado por hora (e por código em
    /// empate), com o nome e o texto certos. Sem mapa principal, o
    /// mapa do dia é só os comerciais (C7) e o ficheiro é o do dia
    /// (`AAAA-MM-DD.txt`), nunca o órfão `comercial-*.txt`.
    #[test]
    fn gerar_mapa_dia_ordena_por_hora() {
        let dir = std::env::temp_dir().join("make-it-teste-p011-mapa-dia");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_teste());
        let mut c77 = contrato_teste("77", "CLI-0001");
        c77.programacao.push(programacao_teste());
        guardar_contratos_interno(base.clone(), vec![c55, c77], &estado).unwrap();
        let gerado = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert_eq!(gerado.ficheiro, "2026-12-09.txt");
        assert!(!gerado.fundido_no_principal);
        assert_eq!(gerado.texto, gerado.texto_comercial);
        assert_eq!(gerado.insercoes, 4);
        assert!(
            gerado.texto.contains("06:00 55\n"),
            "texto: {}",
            gerado.texto
        );
        assert!(
            gerado.texto.contains("06:00 77\n"),
            "texto: {}",
            gerado.texto
        );
        assert!(
            gerado.texto.contains("12:00 55\n"),
            "texto: {}",
            gerado.texto
        );
        assert!(
            gerado.texto.contains("12:00 77\n"),
            "texto: {}",
            gerado.texto
        );
        // Ordem: 06:00 antes de 12:00; em empate, 55 antes de 77.
        let pos = |agulha: &str| gerado.texto.find(agulha).unwrap();
        assert!(pos("06:00 55") < pos("06:00 77"));
        assert!(pos("06:00 77") < pos("12:00 55"));
        // O texto gerado volta a ler-se com o parser canónico.
        let (mapa, erros) = radio_core::parse_map(&gerado.texto);
        assert!(erros.is_empty(), "erros: {erros:?}");
        assert_eq!(mapa.entries.len(), 4);
    }

    /// P0-11: data inválida → mapa vazio, sem rebentar (o mesmo
    /// comportamento da função do core).
    #[test]
    fn gerar_mapa_dia_data_invalida_devolve_vazio() {
        let dir = std::env::temp_dir().join("make-it-teste-p011-mapa-dia-invalido");
        std::fs::create_dir_all(&dir).unwrap();
        let base = dir.to_string_lossy().to_string();
        let gerado = gerar_mapa_dia("2026-13-40".to_string(), base).unwrap();
        assert_eq!(gerado.insercoes, 0);
        assert!(!gerado.texto.contains("55"));
    }

    /// C7 (bateria v0.2.0-beta.1): com mapa principal, os comerciais
    /// fundem-se NELE — o resto da programação fica, os comerciais
    /// entram nos horários programados (na mesma linha do break, ou
    /// numa linha nova em ordem cronológica).
    #[test]
    fn gerar_mapa_dia_funde_no_mapa_principal() {
        let dir = std::env::temp_dir().join("make-it-teste-c7-funde-principal");
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        // 09/12/2026 é uma quarta-feira.
        std::fs::write(
            mapas.join("2026-12-09-qua.txt"),
            "# Mapa do dia — quarta-feira\n06:00 VH\n07:00 VH, 23\n08:00 VHC\n",
        )
        .unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_teste());
        let mut c77 = contrato_teste("77", "CLI-0001");
        c77.programacao.push(programacao_teste());
        guardar_contratos_interno(base.clone(), vec![c55, c77], &estado).unwrap();
        let gerado = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert_eq!(gerado.ficheiro, "2026-12-09-qua.txt");
        assert!(gerado.fundido_no_principal);
        assert_eq!(gerado.insercoes, 4);
        assert_eq!(gerado.ja_presentes, 0);
        // O resto da programação fica (comentário incluído) e os
        // comerciais entram no break das 06:00 e num break novo.
        assert!(
            gerado.texto.contains("# Mapa do dia — quarta-feira\n"),
            "texto: {}",
            gerado.texto
        );
        assert!(
            gerado.texto.contains("06:00 VH, 55, 77\n"),
            "texto: {}",
            gerado.texto
        );
        assert!(
            gerado.texto.contains("07:00 VH, 23\n"),
            "texto: {}",
            gerado.texto
        );
        assert!(
            gerado.texto.contains("08:00 VHC\n"),
            "texto: {}",
            gerado.texto
        );
        assert!(
            gerado.texto.contains("12:00 55, 77\n"),
            "texto: {}",
            gerado.texto
        );
        // Ordem cronológica preservada.
        let pos = |agulha: &str| gerado.texto.find(agulha).unwrap();
        assert!(pos("06:00") < pos("07:00"));
        assert!(pos("08:00") < pos("12:00"));
        // O texto fundido volta a ler-se com o parser canónico.
        let (mapa, erros) = radio_core::parse_map(&gerado.texto);
        assert!(erros.is_empty(), "erros: {erros:?}");
        assert_eq!(mapa.entries.len(), 4);
        // O texto só-comerciais continua disponível para a UI
        // comparar com a pré-visualização.
        assert!(gerado.texto_comercial.contains("06:00 55\n"));
    }

    /// C7: guardar o mapa do dia duas vezes não duplica os
    /// comerciais (a fusão é idempotente).
    #[test]
    fn gerar_mapa_dia_guardar_duas_vezes_nao_duplica() {
        let dir = std::env::temp_dir().join("make-it-teste-c7-idempotente");
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let principal = mapas.join("2026-12-09.txt");
        std::fs::write(&principal, "06:00 VH\n08:00 VHC\n").unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_teste());
        guardar_contratos_interno(base.clone(), vec![c55], &estado).unwrap();
        let primeira = gerar_mapa_dia("2026-12-09".to_string(), base.clone()).unwrap();
        assert!(
            primeira.texto.contains("06:00 VH, 55\n"),
            "texto: {}",
            primeira.texto
        );
        // A UI guardou o texto fundido como mapa do dia…
        std::fs::write(&principal, &primeira.texto).unwrap();
        // …e gerar outra vez não muda nada.
        let segunda = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert_eq!(
            segunda.texto, primeira.texto,
            "o mapa duplicou os comerciais"
        );
        // O3-N2: a fusão RECOMPUTA — na segunda volta os fundidos
        // são retirados e voltados a inserir, por isso `inseridos`
        // conta-os outra vez e `ja_presentes` é 0; a idempotência
        // é o texto igual, acima.
        assert_eq!(segunda.ja_presentes, 0);
    }

    /// O3-N2 (2.ª ronda): desprogramar um spot e guardar outra vez
    /// tira-o do mapa guardado — a fusão RECOMPUTA a partir dos
    /// contratos: as linhas fundidas que já não correspondem a
    /// nenhuma programação actual são removidas antes de inserir
    /// as actuais. Antes, a fusão só somava e o spot cancelado
    /// continuava no ficheiro (e no ar).
    #[test]
    fn gerar_mapa_dia_desprogramar_remove_do_mapa() {
        let dir = std::env::temp_dir().join("make-it-teste-o3-n2-desprogramar");
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let principal = mapas.join("2026-12-09.txt");
        std::fs::write(&principal, "06:00 VH\n08:00 VHC\n").unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_horas(&["06:00"]));
        guardar_contratos_interno(base.clone(), vec![c55], &estado).unwrap();
        let primeira = gerar_mapa_dia("2026-12-09".to_string(), base.clone()).unwrap();
        assert!(
            primeira.texto.contains("06:00 VH, 55\n"),
            "texto: {}",
            primeira.texto
        );
        // A UI guardou o texto fundido como mapa do dia…
        std::fs::write(&principal, &primeira.texto).unwrap();
        // …o operador remove a programação (o contrato fica, sem
        // programar — apagar o contrato com programações é recusado
        // pelo `guardar_contratos_interno`)…
        guardar_contratos_interno(
            base.clone(),
            vec![contrato_teste("55", "CLI-0001")],
            &estado,
        )
        .unwrap();
        // …e ao guardar outra vez o spot some do ficheiro.
        let segunda = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert!(
            !segunda.texto.contains("55"),
            "o spot desprogramado continua no mapa: {}",
            segunda.texto
        );
        assert!(
            segunda.texto.contains("06:00 VH\n"),
            "a linha manual perdeu-se: {}",
            segunda.texto
        );
        assert!(
            segunda.texto.contains("08:00 VHC\n"),
            "texto: {}",
            segunda.texto
        );
    }

    /// O3-N2: remarcar 06:00 → 07:00 deixa o spot SÓ às 07:00 —
    /// antes, passava a tocar às 06:00 E às 07:00.
    #[test]
    fn gerar_mapa_dia_remarcar_muda_a_hora() {
        let dir = std::env::temp_dir().join("make-it-teste-o3-n2-remarcar");
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let principal = mapas.join("2026-12-09.txt");
        std::fs::write(&principal, "06:00 VH\n08:00 VHC\n").unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_horas(&["06:00"]));
        guardar_contratos_interno(base.clone(), vec![c55.clone()], &estado).unwrap();
        let primeira = gerar_mapa_dia("2026-12-09".to_string(), base.clone()).unwrap();
        std::fs::write(&principal, &primeira.texto).unwrap();
        // Remarcar para as 07:00.
        let mut c55_novo = contrato_teste("55", "CLI-0001");
        c55_novo.programacao.push(programacao_horas(&["07:00"]));
        guardar_contratos_interno(base.clone(), vec![c55_novo], &estado).unwrap();
        let segunda = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert!(
            segunda.texto.contains("07:00 55\n"),
            "texto: {}",
            segunda.texto
        );
        assert!(
            !segunda.texto.contains("06:00 VH, 55"),
            "o spot continua às 06:00: {}",
            segunda.texto
        );
        assert!(
            segunda.texto.contains("06:00 VH\n"),
            "texto: {}",
            segunda.texto
        );
    }

    /// O3-N2: uma linha MANUAL com o mesmo código nunca é tocada
    /// pela recomputação — só as linhas fundidas pela fusão (com
    /// marcador) são removidas. O operador que escreveu `55` à mão
    /// às 06:00 fica com o `55` às 06:00 mesmo depois de a
    /// programação desaparecer.
    #[test]
    fn gerar_mapa_dia_linha_manual_com_mesmo_codigo_fica() {
        let dir = std::env::temp_dir().join("make-it-teste-o3-n2-linha-manual");
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let principal = mapas.join("2026-12-09.txt");
        // O 55 às 06:00 foi escrito à mão pelo operador, sem fusão.
        std::fs::write(&principal, "06:00 VH, 55\n08:00 VHC\n").unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_horas(&["06:00"]));
        guardar_contratos_interno(base.clone(), vec![c55], &estado).unwrap();
        // A fusão vê o 55 já lá e não o marca como fundido…
        let primeira = gerar_mapa_dia("2026-12-09".to_string(), base.clone()).unwrap();
        assert!(
            !primeira.texto.contains("# fundido:"),
            "a fusão marcou uma linha manual: {}",
            primeira.texto
        );
        std::fs::write(&principal, &primeira.texto).unwrap();
        // …por isso, ao desprogramar, a linha manual fica.
        guardar_contratos_interno(
            base.clone(),
            vec![contrato_teste("55", "CLI-0001")],
            &estado,
        )
        .unwrap();
        let segunda = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert!(
            segunda.texto.contains("06:00 VH, 55\n"),
            "a linha manual foi removida: {}",
            segunda.texto
        );
    }

    /// O2-R3-1 (3.ª ronda): reprodução completa do relatório —
    /// uma linha MANUAL com o mesmo código, acrescentada DEPOIS da
    /// fusão (aqui, antes do bloco fundido no ficheiro), fica
    /// intacta ao desprogramar e o fantasma fundido desaparece.
    /// Antes, a busca corria o ficheiro inteiro a partir do índice
    /// 0 e atingia a PRIMEIRA linha às 06:00 com o 55 — a manual:
    /// estragava-a e o 55 fundido sobrevivia no mapa guardado.
    #[test]
    fn gerar_mapa_dia_linha_manual_antes_do_marcador_fica_e_fantasma_some() {
        let dir = std::env::temp_dir().join(format!(
            "make-it-teste-o2-r3-1-manual-antes-{}",
            std::process::id()
        ));
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let principal = mapas.join("2026-12-09.txt");
        std::fs::write(&principal, "06:00 VH\n08:00 VHC\n").unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_horas(&["06:00"]));
        guardar_contratos_interno(base.clone(), vec![c55], &estado).unwrap();
        let primeira = gerar_mapa_dia("2026-12-09".to_string(), base.clone()).unwrap();
        assert!(
            primeira
                .texto
                .contains("# fundido: 06:00 55\n06:00 VH, 55\n"),
            "texto: {}",
            primeira.texto
        );
        // A UI guardou o texto fundido… e o operador acrescentou à
        // mão uma linha manual das 06:00 com o 55 ANTES do bloco
        // fundido (a primeira linha às 06:00 com o 55 passa a ser
        // a manual). A linha manual leva outro item (23) para se
        // distinguir da fundida no texto final.
        std::fs::write(&principal, format!("06:00 VH, 55, 23\n{}", primeira.texto)).unwrap();
        // …depois desprograma o 55 e guarda outra vez.
        guardar_contratos_interno(
            base.clone(),
            vec![contrato_teste("55", "CLI-0001")],
            &estado,
        )
        .unwrap();
        let segunda = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert!(
            segunda.texto.contains("06:00 VH, 55, 23\n"),
            "a linha manual foi estragada: {}",
            segunda.texto
        );
        assert!(
            !segunda.texto.contains("06:00 VH, 55\n"),
            "o fantasma fundido sobreviveu: {}",
            segunda.texto
        );
        assert_eq!(
            segunda.texto.matches("55").count(),
            1,
            "o 55 devia ficar só na linha manual: {}",
            segunda.texto
        );
        assert!(
            segunda.texto.contains("06:00 VH\n"),
            "a linha fundida não voltou a VH: {}",
            segunda.texto
        );
        assert!(
            !segunda.texto.contains("# fundido:"),
            "o marcador órfão ficou: {}",
            segunda.texto
        );
    }

    /// O2-R3-1 (3.ª ronda): um marcador ÓRFÃO (a linha fundida já
    /// não existe — o operador apagou-a) não toca numa linha manual
    /// com o mesmo código à mesma hora noutra posição do ficheiro.
    /// Antes, a busca global atingia a linha manual; agora a busca
    /// pára na primeira linha a seguir ao marcador (aqui, as
    /// 08:00 — outro horário) sem tocar em nada.
    #[test]
    fn gerar_mapa_dia_marcador_orfao_nao_toca_linha_manual() {
        let dir = std::env::temp_dir().join(format!(
            "make-it-teste-o2-r3-1-marcador-orfao-{}",
            std::process::id()
        ));
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let principal = mapas.join("2026-12-09.txt");
        // Marcador órfão (a linha fundida foi apagada) + linha
        // manual das 06:00 com o 55 noutra posição do ficheiro.
        std::fs::write(&principal, "# fundido: 06:00 55\n08:00 VHC\n06:00 VH, 55\n").unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_horas(&["06:00"]));
        guardar_contratos_interno(base.clone(), vec![c55], &estado).unwrap();
        // Desprogramar e guardar outra vez.
        guardar_contratos_interno(
            base.clone(),
            vec![contrato_teste("55", "CLI-0001")],
            &estado,
        )
        .unwrap();
        let segunda = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert!(
            segunda.texto.contains("06:00 VH, 55\n"),
            "a linha manual foi estragada: {}",
            segunda.texto
        );
        assert!(
            !segunda.texto.contains("# fundido:"),
            "o marcador órfão ficou: {}",
            segunda.texto
        );
    }

    /// O2-R3-1 (3.ª ronda): dois comerciais no MESMO break deixam
    /// dois marcadores seguidos antes da mesma linha — ao
    /// desprogramar os dois, os dois saem e nenhum fantasma fica.
    /// (Guarda contra a correcção ingénua de olhar só para a linha
    /// imediatamente a seguir ao marcador: o primeiro marcador tem
    /// outro marcador — e não a linha — a seguir a ele.)
    #[test]
    fn gerar_mapa_dia_dois_codigos_mesmo_break_desprogramar_tira_os_dois() {
        let dir = std::env::temp_dir().join(format!(
            "make-it-teste-o2-r3-1-dois-codigos-{}",
            std::process::id()
        ));
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        let principal = mapas.join("2026-12-09.txt");
        std::fs::write(&principal, "06:00 VH\n08:00 VHC\n").unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_horas(&["06:00"]));
        let mut c23 = contrato_teste("23", "CLI-0002");
        c23.programacao.push(programacao_horas(&["06:00"]));
        guardar_contratos_interno(base.clone(), vec![c55, c23], &estado).unwrap();
        let primeira = gerar_mapa_dia("2026-12-09".to_string(), base.clone()).unwrap();
        assert!(
            primeira.texto.contains("06:00 VH, 23, 55\n"),
            "texto: {}",
            primeira.texto
        );
        assert_eq!(
            primeira.texto.matches("# fundido: 06:00").count(),
            2,
            "texto: {}",
            primeira.texto
        );
        std::fs::write(&principal, &primeira.texto).unwrap();
        guardar_contratos_interno(
            base.clone(),
            vec![
                contrato_teste("55", "CLI-0001"),
                contrato_teste("23", "CLI-0002"),
            ],
            &estado,
        )
        .unwrap();
        let segunda = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert!(
            segunda.texto.contains("06:00 VH\n"),
            "texto: {}",
            segunda.texto
        );
        assert!(
            !segunda.texto.contains("55") && !segunda.texto.contains("23"),
            "um fantasma sobreviveu: {}",
            segunda.texto
        );
        assert!(
            !segunda.texto.contains("# fundido:"),
            "texto: {}",
            segunda.texto
        );
    }

    /// C7: um comercial à hora de um marcador de modo (`07:00
    /// FIXO`) não se cola ao marcador — vai para uma linha nova a
    /// seguir a ele.
    #[test]
    fn gerar_mapa_dia_marcador_modo_nao_recebe_comercial() {
        let dir = std::env::temp_dir().join("make-it-teste-c7-marcador-modo");
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        std::fs::write(
            mapas.join("2026-12-09.txt"),
            "06:00 VH\n07:00 FIXO\n08:00 VHC\n",
        )
        .unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(
            radio_core::contratos::ProgramacaoContrato::nova(
                "2026-12-07",
                "2026-12-13",
                1,
                [true, true, true, true, true, true, true],
                radio_core::contratos::Paridade::Todos,
                &["07:00".to_string()],
            )
            .unwrap(),
        );
        guardar_contratos_interno(base.clone(), vec![c55], &estado).unwrap();
        let gerado = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert!(
            gerado.texto.contains("07:00 FIXO\n"),
            "texto: {}",
            gerado.texto
        );
        assert!(
            gerado.texto.contains("07:00 55\n"),
            "texto: {}",
            gerado.texto
        );
        assert!(
            !gerado.texto.contains("FIXO, 55"),
            "texto: {}",
            gerado.texto
        );
        let (mapa, erros) = radio_core::parse_map(&gerado.texto);
        assert!(erros.is_empty(), "erros: {erros:?}");
        assert_eq!(mapa.entries.len(), 3);
    }

    /// C7: o ficheiro órfão `comercial-AAAA-MM-DD.txt` NUNCA é o
    /// mapa principal — sozinho, o mapa do dia nasce só com os
    /// comerciais e com o nome do dia.
    #[test]
    fn gerar_mapa_dia_orfao_comercial_nao_e_principal() {
        let dir = std::env::temp_dir().join("make-it-teste-c7-orfaos");
        let mapas = dir.join("Mapas");
        std::fs::create_dir_all(&mapas).unwrap();
        let _ = std::fs::remove_file(dir.join("contratos.json"));
        std::fs::write(mapas.join("comercial-2026-12-09.txt"), "06:00 55\n").unwrap();
        let base = dir.to_string_lossy().to_string();
        let estado = estado_logado(NivelOperador::Admin);
        let mut c55 = contrato_teste("55", "CLI-0001");
        c55.programacao.push(programacao_teste());
        guardar_contratos_interno(base.clone(), vec![c55], &estado).unwrap();
        let gerado = gerar_mapa_dia("2026-12-09".to_string(), base).unwrap();
        assert_eq!(gerado.ficheiro, "2026-12-09.txt");
        assert!(!gerado.fundido_no_principal);
    }

    /// C7: o dia da semana da data (para o nome do mapa principal).
    #[test]
    fn dia_semana_pt_de_datas_conhecidas() {
        assert_eq!(dia_semana_pt("2026-12-08"), Some("ter"));
        assert_eq!(dia_semana_pt("2026-12-09"), Some("qua"));
        assert_eq!(dia_semana_pt("2026-12-07"), Some("seg"));
        assert_eq!(dia_semana_pt("2026-13-40"), None);
        assert_eq!(dia_semana_pt("lixo"), None);
    }

    // ─── Validação de bloqueios da grade (P0-10) ─────────────────────

    /// Base de teste para `validar_bloqueios_grade`: pasta `Musicas`
    /// com `n` ficheiros `.mp3` vazios, registados com 3 min cada
    /// (sem validade). Devolve a pasta base.
    fn base_com_musicas(dir: &Path, n: usize) -> PathBuf {
        let musicas = dir.join("Musicas");
        std::fs::create_dir_all(&musicas).unwrap();
        let mut registros = RegistroFicheiros::novo();
        for i in 0..n {
            let caminho = musicas.join(format!("musica-{i:02}.mp3"));
            std::fs::write(&caminho, b"").unwrap();
            registros
                .adicionar(
                    FicheiroRegistado::novo(
                        &caminho.to_string_lossy(),
                        TipoFicheiro::Musica,
                        None,
                        None,
                        None,
                        Some(180_000),
                        0,
                        None,
                        None,
                    )
                    .unwrap(),
                )
                .unwrap();
        }
        registros
            .guardar_em_ficheiro(dir.join(NOME_FICHEIRO_REGISTO))
            .unwrap();
        dir.to_path_buf()
    }

    /// Regista um ficheiro com código (spot ou música) na base.
    fn registar_com_codigo(dir: &Path, nome: &str, tipo: TipoFicheiro, codigo: &str) {
        let caminho = dir.join(nome);
        std::fs::write(&caminho, b"").unwrap();
        let mut registros =
            RegistroFicheiros::carregar_de_ficheiro(dir.join(NOME_FICHEIRO_REGISTO)).unwrap();
        registros
            .adicionar(
                FicheiroRegistado::novo(
                    &caminho.to_string_lossy(),
                    tipo,
                    Some(codigo),
                    None,
                    None,
                    Some(30_000),
                    0,
                    None,
                    None,
                )
                .unwrap(),
            )
            .unwrap();
        registros
            .guardar_em_ficheiro(dir.join(NOME_FICHEIRO_REGISTO))
            .unwrap();
    }

    /// P0-10: bloco de 3 h com 2 ficheiros e regra de não-repetição
    /// → triângulo azul (impossível preencher sem repetir).
    #[test]
    fn validar_bloqueios_grade_assinala_bloco_impossivel_azul() {
        let dir = std::env::temp_dir().join("make-it-teste-p010-azul");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join(NOME_FICHEIRO_REGISTO));
        let base = base_com_musicas(&dir, 2);
        let avisos = validar_bloqueios_grade(
            "BLOCO 06:00-09:00 | PASTA=Musicas | REGRA=sem_repetir_2h\n".to_string(),
            base.to_string_lossy().to_string(),
        )
        .unwrap();
        assert_eq!(avisos.len(), 1, "avisos: {avisos:?}");
        assert_eq!(avisos[0].cor, "azul");
        assert!(
            avisos[0].mensagem.contains("2 ficheiros"),
            "aviso: {:?}",
            avisos[0]
        );
    }

    /// P0-10: bloco curto com ficheiros suficientes → sem azul.
    #[test]
    fn validar_bloqueios_grade_sem_bloco_impossivel_quando_chega() {
        let dir = std::env::temp_dir().join("make-it-teste-p010-sem-azul");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join(NOME_FICHEIRO_REGISTO));
        let base = base_com_musicas(&dir, 10);
        let avisos = validar_bloqueios_grade(
            "BLOCO 06:00-06:30 | PASTA=Musicas | REGRA=sem_repetir_2h\n".to_string(),
            base.to_string_lossy().to_string(),
        )
        .unwrap();
        assert!(avisos.is_empty(), "avisos: {avisos:?}");
    }

    /// P0-10: sem a regra de não-repetição, o bloco nunca é azul —
    /// mesmo com poucos ficheiros.
    #[test]
    fn validar_bloqueios_grade_sem_regra_nao_exige() {
        let dir = std::env::temp_dir().join("make-it-teste-p010-sem-regra");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join(NOME_FICHEIRO_REGISTO));
        let base = base_com_musicas(&dir, 2);
        let avisos = validar_bloqueios_grade(
            "BLOCO 06:00-09:00 | PASTA=Musicas | REGRA=sorteio\n".to_string(),
            base.to_string_lossy().to_string(),
        )
        .unwrap();
        assert!(avisos.is_empty(), "avisos: {avisos:?}");
    }

    /// P0-10: comercial numérico sem ficheiro registado → triângulo
    /// branco; com o spot registado, o branco desaparece.
    #[test]
    fn validar_bloqueios_grade_assinala_comercial_sem_ficheiro_branco() {
        let dir = std::env::temp_dir().join("make-it-teste-p010-branco");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join(NOME_FICHEIRO_REGISTO));
        let base = dir.to_string_lossy().to_string();
        let avisos = validar_bloqueios_grade("06:05 55\n".to_string(), base.clone()).unwrap();
        assert_eq!(avisos.len(), 1, "avisos: {avisos:?}");
        assert_eq!(avisos[0].cor, "branco");
        assert_eq!(avisos[0].titulo, "55");
        registar_com_codigo(&dir, "spot-55.mp3", TipoFicheiro::Comercial, "55");
        let avisos = validar_bloqueios_grade("06:05 55\n".to_string(), base).unwrap();
        assert!(avisos.is_empty(), "avisos: {avisos:?}");
    }

    /// P0-10: a mesma música duas vezes dentro de 120 min → triângulo
    /// vermelho (por título de ficheiro).
    #[test]
    fn validar_bloqueios_grade_assinala_mesma_musica_vermelho() {
        let dir = std::env::temp_dir().join("make-it-teste-p010-vermelho");
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join(NOME_FICHEIRO_REGISTO));
        registar_com_codigo(&dir, "musica-1234.mp3", TipoFicheiro::Musica, "1234");
        let base = dir.to_string_lossy().to_string();
        let avisos =
            validar_bloqueios_grade("06:00 MUS:1234\n07:00 MUS:1234\n".to_string(), base).unwrap();
        assert_eq!(avisos.len(), 1, "avisos: {avisos:?}");
        assert_eq!(avisos[0].cor, "vermelho");
        assert!(
            avisos[0].mensagem.contains("musica-1234.mp3"),
            "aviso: {:?}",
            avisos[0]
        );
    }
}
