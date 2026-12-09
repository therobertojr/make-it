import { useCallback, useEffect, useState } from "react";
import {
  CODIGOS_PADRAO,
  estaNoTauri,
  guardarCodigo,
  listarCodigos,
  listarFicheirosRegistados,
  removerCodigo,
  validarCodigo,
  type CodigoPersonalizado,
  type FicheiroRegistado,
  type ModoResolucao,
  type TipoCodigo,
} from "../lib/api";
import Icone from "./Icone";

/**
 * Cadastro de Códigos — criar/editar/remover códigos personalizados
 * (ex.: VHTV, VHTVP1, VHTVP2) no registro `codigos.json` da pasta
 * base, com validação contra o parser do radio-core (guia §5.1).
 *
 * Os 3 padrões (VH/VHC/HC) não se editam nem removem — vêm
 * sempre do registro. Um código só pode ser usado no mapa depois
 * de estar registado aqui (ou no `codigos.json`, à mão).
 */

const TIPOS: Array<{ id: TipoCodigo; rotulo: string }> = [
  { id: "Vinheta", rotulo: "Vinheta" },
  { id: "VinhetaHora", rotulo: "Vinheta de hora" },
  { id: "HoraCerta", rotulo: "Hora certa (voz)" },
  { id: "Comercial", rotulo: "Comercial / spot" },
  { id: "Musica", rotulo: "Música" },
  { id: "Trilha", rotulo: "Trilha" },
  { id: "Texto", rotulo: "Texto ao vivo" },
  { id: "PastaSorteio", rotulo: "Pasta de sorteio" },
];

const MODOS: Array<{ id: ModoResolucao; rotulo: string }> = [
  { id: "FicheiroExato", rotulo: "Ficheiro exato (padrao_arquivo)" },
  { id: "SorteioNaPasta", rotulo: "Sorteio na pasta" },
  { id: "SequencialNaPasta", rotulo: "Sequencial na pasta" },
];

const CODIGOS_EXEMPLO: CodigoPersonalizado[] = [
  {
    codigo: "VHTV",
    descricao: "Vinhetas de verão",
    tipo: "PastaSorteio",
    pasta: "Vinhetas/Verao",
    modo: "SorteioNaPasta",
  },
  {
    codigo: "VHTVP1",
    descricao: "Vinheta de passagem de verão 1",
    tipo: "Vinheta",
    pasta: "Vinhetas/Verao",
    padrao_arquivo: "passagem1.mp3",
    modo: "FicheiroExato",
  },
  {
    codigo: "VHTVP2",
    descricao: "Vinheta de passagem de verão 2",
    tipo: "Vinheta",
    pasta: "Vinhetas/Verao",
    padrao_arquivo: "passagem2.mp3",
    modo: "FicheiroExato",
  },
  {
    codigo: "VHTI",
    descricao: "Vinhetas de inverno",
    tipo: "PastaSorteio",
    pasta: "Vinhetas/Inverno",
    modo: "SorteioNaPasta",
  },
];

/** Rótulo legível do tipo de ficheiro (o cadastro guarda o id em minúsculas). */
const ROTULO_TIPO_FICHEIRO: Record<string, string> = {
  comercial: "Comercial",
  vinheta: "Vinheta",
  locucao: "Locução",
  musica: "Música",
  trilha: "Trilha",
  texto: "Texto",
};

/** Ficheiros de exemplo, para quando a app corre sem Tauri. */
const FICHEIROS_EXEMPLO: FicheiroRegistado[] = [
  {
    ficheiro: "C:\\Radio\\Comerciais\\0055 - Cliente X.mp3",
    nome: "0055 - Cliente X.mp3",
    tipo: "comercial",
    codigo: "55",
    duracao_ms: 30000,
    registado_em: 1796265600,
    valido_de: 1796265600,
    valido_ate: 1798857600,
  },
  {
    ficheiro: "C:\\Radio\\Vinhetas\\verao-passagem1.mp3",
    nome: "verao-passagem1.mp3",
    tipo: "vinheta",
    codigo: "VHTVP1",
    duracao_ms: 5000,
    registado_em: 1796265600,
    valido_de: null,
    valido_ate: 1796352000,
  },
  {
    ficheiro: "C:\\Radio\\Musicas\\1234 - Musica FM.mp3",
    nome: "1234 - Musica FM.mp3",
    tipo: "musica",
    codigo: null,
    duracao_ms: 210000,
    registado_em: 1796265600,
    valido_de: null,
    valido_ate: null,
  },
];

/** Época (segundos) → "08/12/2026 06:00" (hora local). */
function formatarEpoch(epoch: number): string {
  return new Date(epoch * 1000).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Estado da validade de um ficheiro registado, neste instante. */
function estadoValidade(f: FicheiroRegistado, agora: number): {
  estado: "sem" | "valido" | "expirado" | "futuro";
  texto: string;
} {
  if (f.valido_de == null && f.valido_ate == null) {
    return { estado: "sem", texto: "Sem validade — veicula desde o registo" };
  }
  if (f.valido_de != null && agora < f.valido_de) {
    return {
      estado: "futuro",
      texto: `Válido só a partir de ${formatarEpoch(f.valido_de)}`,
    };
  }
  if (f.valido_ate != null && agora > f.valido_ate) {
    return {
      estado: "expirado",
      texto: `Validade terminada em ${formatarEpoch(f.valido_ate)}`,
    };
  }
  if (f.valido_de != null && f.valido_ate != null) {
    return {
      estado: "valido",
      texto: `Válido de ${formatarEpoch(f.valido_de)} até ${formatarEpoch(f.valido_ate)}`,
    };
  }
  if (f.valido_de != null) {
    return { estado: "valido", texto: `Válido desde ${formatarEpoch(f.valido_de)} (sem data limite)` };
  }
  return {
    estado: "valido",
    texto: `Válido até ${formatarEpoch(f.valido_ate as number)}`,
  };
}

interface Propriedades {
  pastaBase: string;
}

export default function CadastroCodigos({ pastaBase }: Propriedades) {
  const [codigos, setCodigos] = useState<CodigoPersonalizado[]>([
    ...CODIGOS_PADRAO,
    ...CODIGOS_EXEMPLO,
  ]);
  const [ficheiros, setFicheiros] = useState<FicheiroRegistado[]>(FICHEIROS_EXEMPLO);
  const [ficheirosErro, setFicheirosErro] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [codigo, setCodigo] = useState("");
  const [descricao, setDescricao] = useState("");
  const [tipo, setTipo] = useState<TipoCodigo>("Vinheta");
  const [pasta, setPasta] = useState("Vinhetas");
  const [modo, setModo] = useState<ModoResolucao>("SorteioNaPasta");
  const [padraoArquivo, setPadraoArquivo] = useState("");
  const [aEditar, setAEditar] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    if (!estaNoTauri() || pastaBase.trim() === "") return;
    try {
      const lista = await listarCodigos(pastaBase);
      setCodigos(lista);
      setErro(null);
    } catch (e) {
      setErro(`Não foi possível ler codigos.json: ${String(e)}`);
    }
    try {
      const listaFicheiros = await listarFicheirosRegistados(pastaBase);
      setFicheiros(listaFicheiros);
      setFicheirosErro(null);
    } catch (e) {
      setFicheirosErro(`Não foi possível ler registos.json: ${String(e)}`);
    }
  }, [pastaBase]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  function limparFormulario() {
    setCodigo("");
    setDescricao("");
    setTipo("Vinheta");
    setPasta("Vinhetas");
    setModo("SorteioNaPasta");
    setPadraoArquivo("");
    setAEditar(null);
  }

  async function guardar() {
    setMensagem(null);
    setErro(null);
    const codigoNormalizado = codigo.trim().toUpperCase();
    if (codigoNormalizado === "") {
      setErro("Escreva o código (ex.: VHTV).");
      return;
    }
    // AU-M18: um código sem pasta faria o resolvedor sortear na pasta
    // base inteira — recusar já aqui, antes de gravar.
    if (pasta.trim() === "") {
      setErro("Indique a pasta do código (relativa à pasta base, ex.: Vinhetas/Verao). Um código sem pasta não pode ser guardado.");
      return;
    }
    if (modo === "FicheiroExato" && padraoArquivo.trim() === "") {
      setErro("O modo Ficheiro exato exige o ficheiro (padrao_arquivo).");
      return;
    }
    const novo: CodigoPersonalizado = {
      codigo: codigoNormalizado,
      descricao: descricao.trim(),
      tipo,
      pasta: pasta.trim(),
      padrao_arquivo: padraoArquivo.trim() === "" ? null : padraoArquivo.trim(),
      modo,
    };
    if (!estaNoTauri() || pastaBase.trim() === "") {
      // Sem backend: validar localmente com a regra conhecida e
      // mostrar o resultado sem gravar (modo de exemplo). Ao editar
      // com o código mudado, o antigo sai da lista (C5).
      try {
        await validarCodigo(codigoNormalizado);
      } catch (e) {
        setErro(String(e));
        return;
      }
      setCodigos((antes) => {
        const semAntigo = antes.filter(
          (c) => c.codigo !== codigoNormalizado && c.codigo !== aEditar,
        );
        return [...semAntigo, novo];
      });
      setMensagem(
        `Código ${codigoNormalizado} validado (modo de exemplo — sem Tauri não grava codigos.json).`,
      );
      limparFormulario();
      return;
    }
    try {
      // C5: ao editar, passa-se o código antigo para o backend o
      // remover — sem ele, mudar o campo Código duplicava o código.
      const lista = await guardarCodigo(pastaBase, novo, aEditar);
      setCodigos(lista);
      setMensagem(
        aEditar
          ? `Código ${codigoNormalizado} atualizado em codigos.json.`
          : `Código ${codigoNormalizado} criado em codigos.json.`,
      );
      limparFormulario();
    } catch (e) {
      setErro(String(e));
    }
  }

  async function remover(codigoRemover: string) {
    setMensagem(null);
    setErro(null);
    if (!estaNoTauri() || pastaBase.trim() === "") {
      setCodigos((antes) => antes.filter((c) => c.codigo !== codigoRemover));
      setMensagem(`Código ${codigoRemover} removido (modo de exemplo).`);
      return;
    }
    try {
      const lista = await removerCodigo(pastaBase, codigoRemover);
      setCodigos(lista);
      setMensagem(`Código ${codigoRemover} removido de codigos.json.`);
    } catch (e) {
      setErro(String(e));
    }
  }

  function editar(c: CodigoPersonalizado) {
    setCodigo(c.codigo);
    setDescricao(c.descricao);
    setTipo(c.tipo);
    setPasta(c.pasta);
    setModo(c.modo);
    setPadraoArquivo(c.padrao_arquivo ?? "");
    setAEditar(c.codigo);
  }

  /** É um dos 3 padrões (VH/VHC/HC)? TEMP é reservado, não padrão
   * (AU-B9): um código TEMP nunca chega aqui como padrão — o ramo
   * antigo usava CODIGOS_RESERVADOS (que inclui TEMP) e marcava-o
   * como padrão. */
  const ePadrao = (c: CodigoPersonalizado) =>
    CODIGOS_PADRAO.some((p) => p.codigo === c.codigo);

  return (
    <section aria-label="Cadastro de códigos">
      <h2>Cadastro de Códigos</h2>
      <p>
        Códigos personalizados do mapa comercial (guia §5.1). Os 3 padrões{" "}
        <span className="codigo">VH / VHC / HC</span> não se editam nem
        removem. Um código só pode ser usado no mapa depois de estar
        registado aqui — o parser rejeita códigos desconhecidos.
      </p>
      {!estaNoTauri() && (
        <p className="problema aviso">
          A correr no navegador (sem Tauri): a lista abaixo é de exemplo
          (VHTV/VHTVP1/VHTVP2/VHTI). A gravação em{" "}
          <span className="codigo">codigos.json</span> só funciona dentro da
          app Tauri.
        </p>
      )}
      {pastaBase.trim() === "" && estaNoTauri() && (
        <p className="problema aviso">
          Indique a pasta base da rádio no topo da app para ler/gravar o{" "}
          <span className="codigo">codigos.json</span>.
        </p>
      )}
      {mensagem && <p className="aviso">{mensagem}</p>}
      {erro && <p className="problema">{erro}</p>}

      <table className="tabela">
        <thead>
          <tr>
            <th>Código</th>
            <th>Descrição</th>
            <th>Tipo</th>
            <th>Pasta</th>
            <th>Modo</th>
            <th>Ficheiro / padrão</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {codigos.map((c) => (
            <tr key={c.codigo}>
              <td>
                <b>{c.codigo}</b>
                {ePadrao(c) && <small> (padrão)</small>}
              </td>
              <td>{c.descricao}</td>
              <td>{c.tipo}</td>
              <td>
                <span className="codigo">{c.pasta}</span>
              </td>
              <td>{c.modo}</td>
              <td>
                <span className="codigo">{c.padrao_arquivo ?? "—"}</span>
              </td>
              <td>
                {!ePadrao(c) && (
                  <>
                    <button className="botao" onClick={() => editar(c)}>
                      <Icone nome="editar" tamanho={18} />Editar
                    </button>{" "}
                    <button className="botao" onClick={() => remover(c.codigo)}>
                      <Icone nome="remover" tamanho={18} />Remover
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>{aEditar ? `Editar ${aEditar}` : "Novo código"}</h3>
      <div className="formulario">
        <label>
          Código
          <input
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.toUpperCase())}
            placeholder="VHTV"
            maxLength={10}
          />
        </label>
        <label>
          Descrição
          <input
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            placeholder="Vinhetas de verão"
          />
        </label>
        <label>
          Tipo
          <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoCodigo)}>
            {TIPOS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.rotulo}
              </option>
            ))}
          </select>
        </label>
        <label>
          Pasta (relativa à pasta base)
          <input
            value={pasta}
            onChange={(e) => setPasta(e.target.value)}
            placeholder="Vinhetas/Verao"
          />
        </label>
        <label>
          Modo de resolução
          <select value={modo} onChange={(e) => setModo(e.target.value as ModoResolucao)}>
            {MODOS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.rotulo}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ficheiro / padrão (só Ficheiro exato)
          <input
            value={padraoArquivo}
            onChange={(e) => setPadraoArquivo(e.target.value)}
            placeholder="passagem1.mp3"
          />
        </label>
        <div className="acoes">
          <button className="botao botao-primario" onClick={guardar}>
            <Icone nome="guardar" tamanho={18} />{aEditar ? "Atualizar código" : "Criar código"}
          </button>
          {aEditar && (
            <button className="botao" onClick={limparFormulario}>
              <Icone nome="fechar" tamanho={18} />Cancelar edição
            </button>
          )}
        </div>
      </div>

      <h3>Ficheiros registados</h3>
      <p>
        Ficheiros do cadastro central (<span className="codigo">registos.json</span> na pasta
        base), com tipo, código único e validade. Sem validade, o ficheiro veicula desde o
        registo e só para quando o código sai do mapa/grade; com validade, o Play It! não o
        veicula fora do intervalo — e a validação do mapa avisa “fora da validade” antes de
        ir ao ar. O cadastro edita-se no Gestor do Play It! (ou no Registrar); aqui só se
        consulta.
      </p>
      {!estaNoTauri() && (
        <p className="problema aviso">
          A correr no navegador (sem Tauri): a lista abaixo é de exemplo. A leitura de{" "}
          <span className="codigo">registos.json</span> só funciona dentro da app Tauri.
        </p>
      )}
      {ficheirosErro && <p className="problema">{ficheirosErro}</p>}
      <table className="tabela">
        <thead>
          <tr>
            <th>Ficheiro</th>
            <th>Tipo</th>
            <th>Código</th>
            <th>Validade</th>
          </tr>
        </thead>
        <tbody>
          {ficheiros.length === 0 && (
            <tr>
              <td colSpan={4}>
                Nenhum ficheiro registado. Registe um áudio no Play It! (botão direito →{" "}
                “Registrar no Play It!”) ou importe os sidecars no Gestor.
              </td>
            </tr>
          )}
          {ficheiros.map((f) => {
            const validade = estadoValidade(f, Math.floor(Date.now() / 1000));
            return (
              <tr key={f.ficheiro}>
                <td>
                  <b>{f.nome}</b>
                  <br />
                  <small>
                    <span className="codigo">{f.ficheiro}</span>
                  </small>
                </td>
                <td>{ROTULO_TIPO_FICHEIRO[f.tipo] ?? f.tipo}</td>
                <td>
                  <b>{f.codigo ?? "—"}</b>
                </td>
                <td>
                  {validade.texto}
                  {validade.estado === "expirado" && (
                    <>
                      {" "}
                      <b>(não vai ao ar)</b>
                    </>
                  )}
                  {validade.estado === "futuro" && (
                    <>
                      {" "}
                      <b>(ainda não válido)</b>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
