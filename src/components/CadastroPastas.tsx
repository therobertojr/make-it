import { useState } from "react";
import type { PastaRegistada, TipoPasta } from "../lib/txt";
import { escolherPasta } from "../lib/dialogos";
import Icone from "./Icone";

interface Propriedades {
  pastas: PastaRegistada[];
  aoMudarPastas: (pastas: PastaRegistada[]) => void;
}
/** Os 9 tipos do Gestor do Play It! — manter igual (ver lib/txt.ts).
 * A temperatura foi descontinuada em 08/12/2026; pastas antigas com
 * esse tipo mostram-se como "Temperatura (descontinuada)". */
const TIPOS: TipoPasta[] = [
  "musica",
  "vinheta",
  "comercial",
  "trilha",
  "locucao",
  "hora_certa",
  "texto",
  "pausa",
  "comando",
];

const NOME_TIPO: Record<TipoPasta, string> = {
  musica: "Músicas",
  vinheta: "Vinhetas",
  comercial: "Comerciais",
  trilha: "Trilhas",
  locucao: "Locuções",
  hora_certa: "Hora certa",
  texto: "Textos ao vivo",
  pausa: "Pausa",
  comando: "Comando",
};

/** Comportamento de cada tipo no ar (o mesmo texto do Gestor). */
const COMPORTAMENTO_TIPO: Record<TipoPasta, string> = {
  musica: "Sorteio da pasta na grade e no mapa.",
  vinheta: "Sorteio com rodízio (evita repetição).",
  comercial: "Ficheiros registados por código numérico; vão ao ar pelo mapa.",
  trilha: "Fica em loop até o operador parar.",
  locucao: "Locuções gravadas; no motor, por agora, comporta-se como música (sorteio).",
  hora_certa: "Procura o ficheiro HHMM da hora atual.",
  texto: "Só .txt/.rtf — leitura ao vivo, sem áudio.",
  pausa: "Insere uma pausa no bloco, sem áudio. Sem ação no motor, por agora.",
  comando: "Guarda uma linha de comando (ex.: SAT ON). Execução ainda não implementada.",
};

/** Aviso de criação (AU-M35) para os tipos que o motor ainda não
 * executa: o operador vê o aviso ANTES de registar a pasta, para
 * não configurar "SAT ON" a achar que o satélite vai ligar e só
 * descobrir no ar que nada acontece. */
const AVISO_TIPO_NAO_EXECUTADO: Partial<Record<TipoPasta, string>> = {
  comando:
    "Atenção: a linha de comando guardada (ex.: SAT ON) ainda não é executada pelo motor — fica só registada. Não conte com ela no ar.",
  pausa:
    "Atenção: a pausa ainda não insere silêncio no ar — o motor ignora-a por agora.",
  locucao:
    "Atenção: locuções comportam-se como música no motor por agora (sorteio); não há tratamento próprio de locução.",
};

/**
 * Códigos reservados que podem ser código de pasta quando correspondem
 * à categoria (P0-8, opção A). A definição canónica da regra vive em
 * `radio-core/src/codigos.rs`
 * (`codigo_reservado_permitido_para_categoria`); esta tabela
 * espelha-a, tal como o `validarCodigo` do Gestor do Play It! — não
 * há pacote TypeScript partilhado entre as duas apps, por isso a
 * regra vive duplicada nas duas. Antes desta mudança o Make It!
 * aceitava `HC`/`VH`/`VHC`/`TEMP` em qualquer categoria (só verificava
 * duplicados) e o Gestor recusava-os sempre: os dois módulos
 * discordavam sobre o mesmo dado. Agora os dois aceitam `HC` só na
 * Hora Certa e `VH`/`VHC` só nas Vinhetas; `TEMP` continua proibido
 * em todo o lado (temperatura descontinuada).
 */
const RESERVADOS = ["VH", "VHC", "HC", "TEMP"];
const RESERVADOS_PERMITIDOS_POR_CATEGORIA: Record<string, string[]> = {
  hora_certa: ["HC"],
  vinheta: ["VH", "VHC"],
};

/** `true` se o código reservado pode ser o código de uma pasta deste
 * tipo (P0-8). */
function codigoReservadoPermitido(codigo: string, tipo: TipoPasta): boolean {
  return (RESERVADOS_PERMITIDOS_POR_CATEGORIA[tipo] ?? []).includes(codigo);
}

/** Exemplos iniciais — as pastas que o guia §7 usa no disco. */
export const PASTAS_EXEMPLO: PastaRegistada[] = [
  { codigo: "MUS_FM", nome: "Músicas FM", caminho: "C:\\Radio\\Musicas_FM", tipo: "musica" },
  { codigo: "VIN", nome: "Vinhetas", caminho: "C:\\Radio\\Vinhetas", tipo: "vinheta" },
  { codigo: "COM", nome: "Comerciais", caminho: "C:\\Radio\\Comerciais", tipo: "comercial" },
  { codigo: "TRI", nome: "Trilhas", caminho: "C:\\Radio\\Trilhas", tipo: "trilha" },
  { codigo: "HC", nome: "Hora certa", caminho: "C:\\Radio\\HoraCerta", tipo: "hora_certa" },
  { codigo: "TXT", nome: "Textos ao vivo", caminho: "C:\\Radio\\Textos", tipo: "texto" },
];

/**
 * CadastroPastas — registar uma pasta e dar-lhe um nome/código curto
 * (guia §5.2), igual ao registo de pastas do sistema anterior: o
 * Gestor do Play It! escreve o mesmo `pastas.json`, com os mesmos
 * 10 tipos e os campos opcionais `icone` e `comando`.
 *
 * O código curto é o que aparece na grade (`PASTA=MUS_FM`) e é a
 * chave que resolve código numérico → ficheiro no mapa comercial:
 * o comercial `55` é o ficheiro cujo nome começa por `0055` dentro
 * da pasta registada com o tipo "comercial".
 *
 * Persistência (AU-A2): as pastas vivem em `pastas.json` na pasta
 * base, lidas e guardadas pelos comandos Tauri (`listar_pastas` /
 * `guardar_pastas`) — o mesmo ficheiro que o Play It! lê. Não há
 * `localStorage`: o que aqui se regista existe para o Play It!, e
 * vice-versa. Um `pastas.json` inválido bloqueia a gravação até ser
 * corrigido ou apagado manualmente (o `App` mostra o erro).
 */
export default function CadastroPastas({ pastas, aoMudarPastas }: Propriedades) {
  const [codigo, setCodigo] = useState("");
  const [nome, setNome] = useState("");
  const [caminho, setCaminho] = useState("");
  const [tipo, setTipo] = useState<TipoPasta>("musica");
  const [icone, setIcone] = useState("");
  const [comando, setComando] = useState("");
  const [erro, setErro] = useState<string | null>(null);

  function registar() {
    setErro(null);
    const codigoLimpo = codigo.trim().toUpperCase();
    if (!/^[A-Z0-9_]{2,12}$/.test(codigoLimpo)) {
      setErro("O código curto tem de ter 2 a 12 caracteres: só letras, números e _ (ex.: MUS_FM, VIN, COM).");
      return;
    }
    if (RESERVADOS.includes(codigoLimpo) && !codigoReservadoPermitido(codigoLimpo, tipo)) {
      setErro(
        `O código ${codigoLimpo} é reservado — só pode ser usado numa pasta da categoria correspondente (HC na Hora Certa; VH/VHC nas Vinhetas). TEMP não pode ser usado em nenhuma categoria.`,
      );
      return;
    }
    if (pastas.some((p) => p.codigo === codigoLimpo)) {
      setErro(`Já existe uma pasta com o código ${codigoLimpo}. Escolha outro código curto.`);
      return;
    }
    if (!nome.trim() || !caminho.trim()) {
      setErro("Preencha o nome e o caminho da pasta.");
      return;
    }
    if (tipo === "comando" && !comando.trim()) {
      setErro("Uma pasta do tipo Comando precisa da linha de comando (ex.: SAT ON).");
      return;
    }
    aoMudarPastas([
      ...pastas,
      {
        codigo: codigoLimpo,
        nome: nome.trim(),
        caminho: caminho.trim(),
        tipo,
        icone: icone.trim() === "" ? null : icone.trim(),
        comando: tipo === "comando" ? comando.trim() : null,
      },
    ]);
    setCodigo("");
    setNome("");
    setCaminho("");
    setIcone("");
    setComando("");
  }

  function remover(codigoRemover: string) {
    aoMudarPastas(pastas.filter((p) => p.codigo !== codigoRemover));
  }

  return (
    <div>
      <div className="painel">
        <h2>Cadastro de pastas</h2>
        <p className="dica">
          Registe cada pasta do acervo uma vez e dê-lhe um código curto. É esse código que a grade usa
          (<span className="codigo">PASTA=MUS_FM</span>) e é a pasta registada que resolve os códigos do mapa
          comercial (o comercial <span className="codigo">55</span> é o ficheiro <span className="codigo">0055 - Cliente X.mp3</span> dentro
          da pasta de comerciais). Sem pasta registada, o Play It! não sabe onde procurar o ficheiro.
        </p>
        <div className="linha-form">
          <div>
            <label htmlFor="pasta-codigo">Código curto</label>
            <input id="pasta-codigo" value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="MUS_FM" />
          </div>
          <div>
            <label htmlFor="pasta-nome">Nome</label>
            <input id="pasta-nome" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Músicas FM" />
          </div>
          <div>
            <label htmlFor="pasta-tipo">Tipo</label>
            <select id="pasta-tipo" value={tipo} onChange={(e) => setTipo(e.target.value as TipoPasta)}>
              {TIPOS.map((t) => (
                <option key={t} value={t}>{NOME_TIPO[t]}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pasta-caminho">Caminho no disco</label>
            <input id="pasta-caminho" value={caminho} onChange={(e) => setCaminho(e.target.value)} placeholder="C:\Radio\Musicas_FM" />
            <button
              type="button"
              onClick={async () => {
                const escolhida = await escolherPasta("Escolher a pasta no disco", caminho);
                if (escolhida) setCaminho(escolhida);
              }}
            >
              Escolher…
            </button>
          </div>
          <div>
            <label htmlFor="pasta-icone">Ícone (nome do ficheiro, opcional)</label>
            <input id="pasta-icone" value={icone} onChange={(e) => setIcone(e.target.value)} placeholder="musica.png" />
          </div>
          {tipo === "comando" && (
            <div>
              <label htmlFor="pasta-comando">Linha de comando</label>
              <input id="pasta-comando" value={comando} onChange={(e) => setComando(e.target.value)} placeholder="SAT ON" />
            </div>
          )}
          <div>
            <button className="primario" onClick={registar}><Icone nome="adicionar" tamanho={18} />Registar pasta</button>
          </div>
        </div>
        <p className="dica">{COMPORTAMENTO_TIPO[tipo]}</p>
        {AVISO_TIPO_NAO_EXECUTADO[tipo] && (
          <p className="problema aviso">{AVISO_TIPO_NAO_EXECUTADO[tipo]}</p>
        )}
        {erro && <p className="problema">{erro}</p>}
      </div>

      <div className="painel">
        <h3>Pastas registadas ({pastas.length})</h3>
        {pastas.length === 0 && <p className="dica">Nenhuma pasta registada. Registe pelo menos a pasta de músicas e a de comerciais.</p>}
        <table className="tabela">
          <thead>
            <tr><th>Código</th><th>Nome</th><th>Tipo</th><th>Caminho</th><th>Ícone</th><th>Comando</th><th></th></tr>
          </thead>
          <tbody>
            {pastas.map((pasta) => (
              <tr key={pasta.codigo}>
                <td><span className="codigo">{pasta.codigo}</span></td>
                <td>{pasta.nome}</td>
                <td><span className={`chip-tipo chip-tipo-${pasta.tipo}`}>{NOME_TIPO[pasta.tipo] ?? ((pasta.tipo as string) === "temperatura" ? "Temperatura (descontinuada)" : pasta.tipo)}</span></td>
                <td><span className="codigo">{pasta.caminho}</span></td>
                <td>{pasta.icone ?? "—"}</td>
                <td>{pasta.comando ? <span className="codigo">{pasta.comando}</span> : "—"}</td>
                <td><button className="perigo" onClick={() => remover(pasta.codigo)}><Icone nome="remover" tamanho={18} />Remover</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="dica">
          Nota: as pastas ficam guardadas em <span className="codigo">pastas.json</span> na pasta base
          da rádio — o mesmo ficheiro que o Play It! lê. Registe aqui e a pasta existe no ar.
        </p>
      </div>
    </div>
  );
}
