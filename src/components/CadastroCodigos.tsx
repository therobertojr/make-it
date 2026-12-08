import { useCallback, useEffect, useState } from "react";
import {
  CODIGOS_PADRAO,
  estaNoTauri,
  guardarCodigo,
  listarCodigos,
  removerCodigo,
  validarCodigo,
  type CodigoPersonalizado,
  type ModoResolucao,
  type TipoCodigo,
} from "../lib/api";
import { CODIGOS_RESERVADOS } from "../lib/txt";
import Icone from "./Icone";

/**
 * Cadastro de Códigos — criar/editar/remover códigos personalizados
 * (ex.: VHTV, VHTVP1, VHTVP2) no registro `codigos.json` da pasta
 * base, com validação contra o parser do radio-core (guia §5.1).
 *
 * Os 4 padrões (VH/VHC/HC/TEMP) não se editam nem removem — vêm
 * sempre do registro. Um código só pode ser usado no mapa depois
 * de estar registado aqui (ou no `codigos.json`, à mão).
 */

const TIPOS: Array<{ id: TipoCodigo; rotulo: string }> = [
  { id: "Vinheta", rotulo: "Vinheta" },
  { id: "VinhetaHora", rotulo: "Vinheta de hora" },
  { id: "HoraCerta", rotulo: "Hora certa (voz)" },
  { id: "Temperatura", rotulo: "Temperatura" },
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

interface Propriedades {
  pastaBase: string;
}

export default function CadastroCodigos({ pastaBase }: Propriedades) {
  const [codigos, setCodigos] = useState<CodigoPersonalizado[]>([
    ...CODIGOS_PADRAO,
    ...CODIGOS_EXEMPLO,
  ]);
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
      // mostrar o resultado sem gravar (modo de exemplo).
      try {
        await validarCodigo(codigoNormalizado);
      } catch (e) {
        setErro(String(e));
        return;
      }
      setCodigos((antes) => {
        const semAntigo = antes.filter((c) => c.codigo !== codigoNormalizado);
        return [...semAntigo, novo];
      });
      setMensagem(
        `Código ${codigoNormalizado} validado (modo de exemplo — sem Tauri não grava codigos.json).`,
      );
      limparFormulario();
      return;
    }
    try {
      const lista = await guardarCodigo(pastaBase, novo);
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

  const ePadrao = (c: CodigoPersonalizado) =>
    (CODIGOS_RESERVADOS as readonly string[]).includes(c.codigo);

  return (
    <section aria-label="Cadastro de códigos">
      <h2>Cadastro de Códigos</h2>
      <p>
        Códigos personalizados do mapa comercial (guia §5.1). Os 4 padrões{" "}
        <span className="codigo">VH / VHC / HC / TEMP</span> não se editam nem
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
    </section>
  );
}
