import { useCallback, useEffect, useState } from "react";
import EditorGrade from "./components/EditorGrade";
import EditorMapa from "./components/EditorMapa";
import CadastroPastas, { PASTAS_EXEMPLO } from "./components/CadastroPastas";
import CadastroCodigos from "./components/CadastroCodigos";
import CadastroClientes from "./components/CadastroClientes";
import CadastroContratos from "./components/CadastroContratos";
import ProgramarContrato from "./components/ProgramarContrato";
import Validacao from "./components/Validacao";
import Login from "./components/Login";
import GestaoOperadores from "./components/GestaoOperadores";
import SeletorTema from "./components/SeletorTema";
import Icone, { type NomeIcone } from "./components/Icone";
import { aplicarTema, carregarTema, guardarTema, type CoresPersonalizadas, type Tema } from "./lib/tema";
import type { BlocoGrade, ItemFixoGrade, PastaRegistada } from "./lib/txt";
import { CODIGOS_EXEMPLO } from "./lib/txt";
import { escolherPasta } from "./lib/dialogos";
import {
  carregarClientes,
  carregarContratos,
  guardarClientes,
  guardarContratos,
  type Cliente,
  type Contrato,
} from "./lib/comercial";
import {
  estaNoTauri,
  guardarPastas,
  listarCodigos,
  listarPastas,
  sessaoOperadorAtual,
  type SessaoInfo,
} from "./lib/api";

type Aba = "grade" | "mapa" | "clientes" | "contratos" | "programar" | "pastas" | "codigos" | "validacao" | "operadores";

/** Chave da pasta base guardada em `localStorage` (H9): o mesmo
 * padrão de persistência do tema — por app e por máquina. */
const CHAVE_PASTA_BASE = "make-it:pasta-base";

/** Pasta base guardada do arranque anterior (ou "" no primeiro). */
function carregarPastaBaseGuardada(): string {
  try {
    return window.localStorage.getItem(CHAVE_PASTA_BASE) ?? "";
  } catch {
    return "";
  }
}

const ABAS: Array<{ id: Aba; rotulo: string; icone: NomeIcone }> = [
  { id: "grade", rotulo: "Grade musical", icone: "calendario" },
  { id: "mapa", rotulo: "Mapa comercial", icone: "lista" },
  { id: "clientes", rotulo: "Clientes", icone: "pessoa" },
  { id: "contratos", rotulo: "Contratos", icone: "contrato" },
  { id: "programar", rotulo: "Programar contrato", icone: "relógio" },
  { id: "pastas", rotulo: "Cadastro de pastas", icone: "pasta" },
  { id: "codigos", rotulo: "Cadastro de códigos", icone: "codigo" },
  { id: "validacao", rotulo: "Validação", icone: "validacao" },
  { id: "operadores", rotulo: "Operadores", icone: "cadeado" },
];

/**
 * Make It! — editor de grade musical e mapa comercial de rádio.
 *
 * O Make It! é OPCIONAL (guia §5, requisito R5): o Play It! lê os
 * ficheiros `.txt` puros, e o operador pode montar tudo no Bloco de
 * Notas. Esta app é só um editor mais confortável do mesmo ficheiro.
 *
 * Estado da app: grade, mapa e pastas vivem em memória neste
 * componente, mas a persistência existe — grade e mapa guardam-se em
 * ficheiros `.txt` (Grades/Mapas, guia §7) e as pastas em `pastas.json`
 * (ver `EditorGrade`, `EditorMapa` e `CadastroPastas`).
 */
export default function App() {
  const [aba, setAba] = useState<Aba>("grade");
  const [tema, setTema] = useState<Tema>(() => carregarTema());

  // Login de operadores (item 0.4, AU-C3/AU-A1): a app arranca em
  // modo "sem operador" (sessão `null` = Visitante, só leitura).
  // A sessão NÃO persiste entre arranques — confirma-se ao abrir.
  const [sessao, setSessao] = useState<SessaoInfo | null>(null);
  useEffect(() => {
    if (!estaNoTauri()) return;
    sessaoOperadorAtual()
      .then((s) => setSessao(s))
      .catch(() => setSessao(null));
  }, []);
  const ehAdmin = sessao?.nivel === "admin";
  const podeEscrever = sessao !== null && sessao.nivel !== "visitante";
  // A aba "Operadores" só existe para o Admin.
  const abasVisiveis = ABAS.filter((a) => a.id !== "operadores" || ehAdmin);
  useEffect(() => {
    if (aba === "operadores" && !ehAdmin) setAba("grade");
  }, [aba, ehAdmin]);

  // Aplicar o tema guardado (claro por omissão) e persistir cada mudança.
  useEffect(() => {
    aplicarTema(tema);
    guardarTema(tema);
  }, [tema]);

  const aoMudarTema = useCallback((novo: Tema, personalizado?: CoresPersonalizadas) => {
    setTema(novo);
    guardarTema(novo, personalizado);
  }, []);

  const [pastaBase, setPastaBase] = useState(carregarPastaBaseGuardada);
  // H9: "explorar sem guardar" — o operador que só quer ver a app
  // no primeiro arranque, sem escolher a pasta base. Enquanto não
  // houver pasta base, o aviso fica sempre visível e nada é
  // guardado (as gravações em disco exigem a pasta base).
  const [semBaseConsulta, setSemBaseConsulta] = useState(false);
  // H9: a pasta base fica guardada entre arranques — antes, tudo o
  // que se fazia antes de a preencher perdia-se ao fechar a app,
  // sem aviso nem persistência.
  useEffect(() => {
    if (pastaBase.trim() !== "") setSemBaseConsulta(false);
    try {
      if (pastaBase.trim() === "") {
        window.localStorage.removeItem(CHAVE_PASTA_BASE);
      } else {
        window.localStorage.setItem(CHAVE_PASTA_BASE, pastaBase);
      }
    } catch {
      /* sem localStorage: a pasta base vale só nesta sessão */
    }
  }, [pastaBase]);
  const [mensagemPastas, setMensagemPastas] = useState<string | null>(null);
  // Origem da lista de pastas (AU-A2): "ficheiro" (pastas.json) ou
  // "padrao" (sem pastas.json). `pastasBloqueadas` é o pastas.json
  // inválido: a lista em memória pode ser vista/editada, mas NADA é
  // guardado por cima do ficheiro corrompido até o operador o
  // corrigir ou apagar manualmente.
  const [origemPastas, setOrigemPastas] = useState<string | null>(null);
  const [pastasBloqueadas, setPastasBloqueadas] = useState(false);
  // Códigos personalizados conhecidos (AU-C4): com Tauri, vêm de
  // `codigos.json` (via `listarCodigos`); sem Tauri, os exemplos —
  // para a pré-visualização não marcar VHTV/VHTVP1 como desconhecidos.
  const [codigosConhecidos, setCodigosConhecidos] = useState<string[]>([...CODIGOS_EXEMPLO]);
  const [blocos, setBlocos] = useState<BlocoGrade[]>([
    {
      id: "bloco-exemplo-seg-manha",
      dia: "seg",
      inicio: "06:00",
      fim: "09:00",
      pasta: "MUS_FM",
      regra: "sem_repetir_artista_1h",
      modo: "normal",
      metas: { sertanejo: 40, pop: 30, mpb: 30 },
    },
    {
      id: "bloco-exemplo-seg-meio",
      dia: "seg",
      inicio: "09:00",
      fim: "12:00",
      pasta: "MUS_FM",
      regra: "sorteio",
      modo: "normal",
      metas: {},
    },
  ]);
  /** Itens fixos da grade (A1): vivem aqui como os blocos, para o
   * EditorGrade os preservar na volta abrir → guardar e a Validação
   * os ver — ver `EditorGrade` e `Validacao`. */
  const [itensFixos, setItensFixos] = useState<ItemFixoGrade[]>([]);
  const [textoMapa, setTextoMapa] = useState("");
  const [pastas, setPastas] = useState<PastaRegistada[]>(PASTAS_EXEMPLO);

  // Cadastro comercial (OPEC mínimo, P0-11): clientes e contratos
  // vivem aqui como as pastas — em memória, com persistência em
  // `clientes.json` / `contratos.json` na pasta base (ver
  // `lib/comercial.ts`). `comercialBloqueado` é o ficheiro JSON
  // inválido: a lista em memória pode ser vista, mas NADA é
  // guardado por cima do ficheiro corrompido até o operador o
  // corrigir ou apagar manualmente (mesmo padrão das pastas, AU-A2).
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [contratos, setContratos] = useState<Contrato[]>([]);
  const [mensagemComercial, setMensagemComercial] = useState<string | null>(null);
  const [comercialBloqueado, setComercialBloqueado] = useState(false);

  // Com pasta base e Tauri, ler as pastas registadas (pastas.json)
  // e os códigos registados (codigos.json, AU-C4).
  useEffect(() => {
    if (!estaNoTauri() || pastaBase.trim() === "") return;
    listarPastas(pastaBase)
      .then((lista) => {
        setPastas(lista.pastas as PastaRegistada[]);
        setOrigemPastas(lista.origem);
        setPastasBloqueadas(false);
        setMensagemPastas(null);
      })
      .catch((e) => {
        // AU-A2: pastas.json inválido é erro visível — nunca as
        // pastas padrão em silêncio. A edição fica bloqueada até o
        // ficheiro ser corrigido ou apagado manualmente.
        setPastasBloqueadas(true);
        setMensagemPastas(`Pastas bloqueadas: ${String(e)}`);
      });
    listarCodigos(pastaBase)
      .then((lista) => setCodigosConhecidos(lista.map((c) => c.codigo)))
      .catch(() => {
        /* sem codigos.json: ficam os códigos de exemplo */
      });
  }, [pastaBase]);

  /** Guarda as pastas em `pastas.json` quando há backend. */
  const aoMudarPastas = useCallback(
    async (novas: PastaRegistada[]) => {
      setPastas(novas);
      if (!estaNoTauri() || pastaBase.trim() === "") return;
      if (pastasBloqueadas) {
        // AU-A2: pastas.json inválido — não guardar por cima dele.
        setMensagemPastas(
          "Pastas NÃO guardadas: o pastas.json está inválido. Corrija-o (ou apague-o) manualmente e volte a abrir a app.",
        );
        return;
      }
      try {
        await guardarPastas(pastaBase, novas);
        setMensagemPastas("Pastas guardadas em pastas.json.");
      } catch (e) {
        setMensagemPastas(`Não foi possível guardar pastas.json: ${String(e)}`);
      }
    },
    [pastaBase, pastasBloqueadas],
  );

  /** Guarda os clientes em `clientes.json` quando há backend. */
  const aoMudarClientes = useCallback(
    async (novos: Cliente[]) => {
      setClientes(novos);
      if (!estaNoTauri() || pastaBase.trim() === "") return;
      if (comercialBloqueado) {
        setMensagemComercial(
          "Clientes NÃO guardados: o clientes.json (ou o contratos.json) está inválido. Corrija-o (ou apague-o) manualmente e volte a abrir a app.",
        );
        return;
      }
      try {
        await guardarClientes(pastaBase, novos);
        setMensagemComercial("Clientes guardados em clientes.json.");
      } catch (e) {
        setMensagemComercial(`Não foi possível guardar clientes.json: ${String(e)}`);
      }
    },
    [pastaBase, comercialBloqueado],
  );

  /** Guarda os contratos em `contratos.json` quando há backend. */
  const aoMudarContratos = useCallback(
    async (novos: Contrato[]) => {
      setContratos(novos);
      if (!estaNoTauri() || pastaBase.trim() === "") return;
      if (comercialBloqueado) {
        setMensagemComercial(
          "Contratos NÃO guardados: o contratos.json (ou o clientes.json) está inválido. Corrija-o (ou apague-o) manualmente e volte a abrir a app.",
        );
        return;
      }
      try {
        await guardarContratos(pastaBase, novos);
        setMensagemComercial("Contratos guardados em contratos.json.");
      } catch (e) {
        setMensagemComercial(`Não foi possível guardar contratos.json: ${String(e)}`);
      }
    },
    [pastaBase, comercialBloqueado],
  );

  // Com pasta base e Tauri, ler os cadastros comerciais
  // (clientes.json / contratos.json). Um ficheiro inválido é erro
  // visível — nunca uma lista vazia em silêncio — e bloqueia os
  // guardados até o operador corrigir o ficheiro à mão.
  useEffect(() => {
    if (!estaNoTauri() || pastaBase.trim() === "") return;
    // A nova pasta base recomeça desbloqueada; cada ficheiro que
    // falhar volta a bloquear (um sucesso não limpa a falha do outro).
    setComercialBloqueado(false);
    setMensagemComercial(null);
    carregarClientes(pastaBase)
      .then((lista) => setClientes(lista))
      .catch((e) => {
        setComercialBloqueado(true);
        setMensagemComercial(`Comercial bloqueado: ${String(e)}`);
      });
    carregarContratos(pastaBase)
      .then((lista) => setContratos(lista))
      .catch((e) => {
        setComercialBloqueado(true);
        setMensagemComercial(`Comercial bloqueado: ${String(e)}`);
      });
  }, [pastaBase]);

  return (
    <div className="app">
      <header className="cabecalho">
        <div className="cabecalho-linha">
          <div className="cabecalho-titulo">
            <h1>Make It! — Grade musical e mapa comercial</h1>
            <p>Editor dos ficheiros .txt que o Play It! lê. Opcional — o Bloco de Notas faz o mesmo.</p>
          </div>
          <SeletorTema tema={tema} aoMudarTema={aoMudarTema} />
        </div>
        <Login sessao={sessao} aoEntrar={setSessao} aoSair={() => setSessao(null)} />
        {!sessao && estaNoTauri() && (
          <p className="aviso">
            A funcionar como Visitante (só leitura): inicie sessão como Operador ou Admin para
            criar e guardar mapas, grades, pastas e códigos.
          </p>
        )}
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
          Pasta base da rádio
          <input
            value={pastaBase}
            onChange={(e) => setPastaBase(e.target.value)}
            placeholder="~/Radio  (ex.: /home/operador/Radio)"
            style={{ flex: 1 }}
          />
          <button
            onClick={async () => {
              const escolhida = await escolherPasta("Escolher a pasta base da rádio", pastaBase);
              if (escolhida) setPastaBase(escolhida);
            }}
          >
            Escolher pasta…
          </button>
        </label>
        {pastaBase.trim() === "" && (
          <p className="aviso">
            Sem pasta base: nada do que fizer aqui é guardado (nem grades, nem mapas, nem
            cadastros) — o trabalho perde-se ao fechar a app. Escolha a pasta base da rádio
            para começar; a escolha fica guardada para os próximos arranques.
          </p>
        )}
        {mensagemPastas && <p className="aviso">{mensagemPastas}</p>}
        {origemPastas === "padrao" && pastaBase.trim() !== "" && (
          <p className="dica">Pastas: ainda não há pastas.json — a mostrar as 6 pastas padrão. A primeira pasta que registar cria o ficheiro.</p>
        )}
        {origemPastas === "ficheiro" && (
          <p className="dica">Pastas: a ler de pastas.json (partilhado com o Play It!).</p>
        )}
        {mensagemComercial && <p className="aviso">{mensagemComercial}</p>}
      </header>

      <nav className="abas" aria-label="Secções do Make It!">
        {abasVisiveis.map(({ id, rotulo, icone }) => (
          <button key={id} className={aba === id ? "ativa" : ""} onClick={() => setAba(id)}>
            <Icone nome={icone} tamanho={18} />
            {rotulo}
          </button>
        ))}
      </nav>

      <main className="conteudo">
        {!estaNoTauri() && (
          <p className="problema aviso">
            A correr no navegador (sem Tauri): a edição e a pré-visualização funcionam, mas ler/gravar ficheiros
            e validar com o <span className="codigo">radio-core</span> só funcionam dentro da app Tauri
            (<span className="codigo">npm run dev</span>).
          </p>
        )}
        {pastaBase.trim() === "" && !semBaseConsulta ? (
          <section className="painel" aria-label="Primeiro arranque — pasta base">
            <h2>Primeiro arranque: escolha a pasta base da rádio</h2>
            <p>
              A pasta base é a raiz de tudo o que a rádio produz e guarda: mapas, grades, pastas,
              códigos, clientes e contratos. Sem ela, nada do que fizer aqui é guardado — o trabalho
              perde-se ao fechar a app.
            </p>
            <p>
              Escolha a pasta (por exemplo, <span className="codigo">~/Radio</span> ou{" "}
              <span className="codigo">C:\Radio</span>) — fica guardada para os próximos arranques
              e é a mesma nos três programas.
            </p>
            <button
              className="primario"
              onClick={async () => {
                const escolhida = await escolherPasta("Escolher a pasta base da rádio", pastaBase);
                if (escolhida) setPastaBase(escolhida);
              }}
            >
              Escolher pasta base…
            </button>{" "}
            <button onClick={() => setSemBaseConsulta(true)}>
              Explorar sem guardar (só consulta)
            </button>
          </section>
        ) : sessao?.trocarSenha ? (
          <p className="problema aviso">
            Troque a senha temporária no painel de login, acima, antes de operar. Nenhuma
            edição é guardada enquanto a senha não for trocada.
          </p>
        ) : (
          <>
            {aba === "grade" && (
              <EditorGrade
            blocos={blocos}
            aoMudarBlocos={setBlocos}
            itensFixos={itensFixos}
            aoMudarItensFixos={setItensFixos}
            pastas={pastas.map((p) => p.codigo)}
            pastasCompletas={pastas}
            pastaBase={pastaBase}
            codigosConhecidos={codigosConhecidos}
            podeGuardar={podeEscrever}
            ehAdmin={ehAdmin}
          />
        )}
        {aba === "mapa" && (
          <EditorMapa
            texto={textoMapa}
            aoMudarTexto={setTextoMapa}
            pastaBase={pastaBase}
            codigosConhecidos={codigosConhecidos}
            podeGuardar={podeEscrever}
          />
        )}
        {aba === "clientes" && (
          <CadastroClientes
            clientes={clientes}
            contratos={contratos}
            aoMudarClientes={aoMudarClientes}
            podeEscrever={podeEscrever}
          />
        )}
        {aba === "contratos" && (
          <CadastroContratos
            contratos={contratos}
            aoMudarContratos={aoMudarContratos}
            clientes={clientes}
            pastaBase={pastaBase}
            podeEscrever={podeEscrever}
          />
        )}
        {aba === "programar" && (
          <ProgramarContrato
            contratos={contratos}
            aoMudarContratos={aoMudarContratos}
            clientes={clientes}
            pastaBase={pastaBase}
            podeEscrever={podeEscrever}
          />
        )}
        {aba === "pastas" &&
          (ehAdmin ? (
            <CadastroPastas pastas={pastas} aoMudarPastas={aoMudarPastas} />
          ) : (
            <p className="problema aviso">
              Só o Admin pode criar, editar ou remover pastas. Inicie sessão como Admin para
              gerir as pastas.
            </p>
          ))}
        {aba === "codigos" &&
          (ehAdmin ? (
            <CadastroCodigos pastaBase={pastaBase} />
          ) : (
            <p className="problema aviso">
              Só o Admin pode criar, editar ou remover códigos. Inicie sessão como Admin para
              gerir os códigos.
            </p>
          ))}
        {aba === "operadores" && ehAdmin && <GestaoOperadores />}
        {aba === "validacao" && (
          <Validacao
            textoMapa={textoMapa}
            blocos={blocos}
            itensFixos={itensFixos}
            pastas={pastas}
            pastaBase={pastaBase}
            codigosConhecidos={codigosConhecidos}
          />
        )}
          </>
        )}
      </main>

      <footer className="rodape">
        Make It! 0.2.0-beta.1 — offline, sem conta, sem nuvem. O ficheiro .txt é o contrato; esta app é só o editor.
      </footer>
    </div>
  );
}
