import { useMemo, useRef, useState } from "react";
import { gerarMapaTxt, parseMapaTxt, type LinhaMapa, type Problema } from "../lib/txt";
import { escreverMapa, lerMapa, validarMapa } from "../lib/api";
import Icone from "./Icone";

interface Propriedades {
  texto: string;
  aoMudarTexto: (texto: string) => void;
}

const TEXTO_INICIAL = `# Mapa comercial — segunda-feira, 2026-12-08
# Pasta Comerciais/: o nome do ficheiro começa pelo código (0055 - Cliente X.mp3)

06:00 VH, 55, 23, VH, 62, 12, VH, 42, VHC, HC
06:15 VH, 45, HC, 18, 03, VHC, HC
06:30 VH, 23, 62, 12, 42, 55, VHC, HC
08:00 VH, 23, 62, 12, 42, 55, VHC, HC
`;

/**
 * EditorMapa — editor do mapa comercial (OPEC simplificado, guia §5.2).
 *
 * Cada linha é um break: "HH:MM item, item, ...". Os itens são
 * códigos numéricos de comerciais, VH / VHC / HC, ou
 * MUS: / TRILHA: / TEXTO: com código (ver docs/FORMATO-TXT.md).
 * O código TEMP foi descontinuado em 08/12/2026 e já não é aceite.
 *
 * Dois modos de edição, sobre o MESMO texto:
 * 1. Tabela estruturada (arrastar linhas para reordenar, editar os
 *    itens de cada break). A ordem das linhas é a ordem de execução.
 * 2. Texto direto (o `.txt` tal como o Play It! o lê).
 *
 * A escrita NUNCA reformata destrutivamente: comentários e linhas
 * vazias são preservados (ver `src/lib/txt.ts`).
 *
 * Drag & drop: simplificado, só reordena linhas (arrastar a linha
 * para cima/baixo). Não há ainda arrastar de comerciais da lista de
 * pastas para dentro do break — ver TODO no README.md.
 */
export default function EditorMapa({ texto, aoMudarTexto }: Propriedades) {
  const [modo, setModo] = useState<"tabela" | "texto">("tabela");
  const [novoHorario, setNovoHorario] = useState("12:00");
  const [caminho, setCaminho] = useState("");
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [avisosCore, setAvisosCore] = useState<string[]>([]);
  const [erroCore, setErroCore] = useState<string | null>(null);
  const indiceArrastado = useRef<number | null>(null);

  // O texto pode estar vazio na primeira abertura: carregar o exemplo.
  const textoEfetivo = texto === "" ? TEXTO_INICIAL : texto;
  const { linhas, problemas } = useMemo(() => parseMapaTxt(textoEfetivo), [textoEfetivo]);
  const breaks = useMemo(
    () =>
      linhas
        .map((linha, indice) => ({ linha, indice }))
        .filter((entrada) => entrada.linha.tipo === "break"),
    [linhas],
  );

  function atualizarLinhas(novas: LinhaMapa[]) {
    aoMudarTexto(gerarMapaTxt(novas));
  }

  function editarItens(indiceLinha: number, itensTexto: string) {
    const novas = linhas.map((linha, i) => {
      if (i !== indiceLinha || linha.tipo !== "break") return linha;
      return {
        ...linha,
        itens: itensTexto.split(",").map((item) => item.trim()).filter(Boolean),
      };
    });
    atualizarLinhas(novas);
  }

  function editarHorario(indiceLinha: number, horario: string) {
    const novas = linhas.map((linha, i) => {
      if (i !== indiceLinha || linha.tipo !== "break") return linha;
      return { ...linha, horario };
    });
    atualizarLinhas(novas);
  }

  function removerLinha(indiceLinha: number) {
    atualizarLinhas(linhas.filter((_, i) => i !== indiceLinha));
  }

  function adicionarBreak() {
    const novas: LinhaMapa[] = [
      ...linhas,
      { tipo: "break", horario: novoHorario, itens: ["VH", "VHC", "HC"] },
    ];
    atualizarLinhas(novas);
  }

  function aoSoltar(indiceDestino: number) {
    const origem = indiceArrastado.current;
    indiceArrastado.current = null;
    if (origem === null || origem === indiceDestino) return;
    const novas = [...linhas];
    const [movida] = novas.splice(origem, 1);
    novas.splice(indiceDestino, 0, movida);
    atualizarLinhas(novas);
  }

  async function validarComCore() {
    setErroCore(null);
    try {
      setAvisosCore(await validarMapa(textoEfetivo));
      setMensagem("Validação com o radio-core concluída. Ver avisos abaixo.");
    } catch (erro) {
      setErroCore(`Não foi possível validar com o radio-core: ${String(erro)}`);
    }
  }

  async function abrirFicheiro() {
    if (!caminho.trim()) {
      alert("Indique o caminho do ficheiro .txt a abrir (ex.: C:\\Radio\\Mapas\\2026-12-08-seg.txt).");
      return;
    }
    try {
      aoMudarTexto(await lerMapa(caminho.trim()));
      setMensagem(`Ficheiro aberto: ${caminho.trim()}`);
    } catch (erro) {
      setMensagem(`Não foi possível abrir o ficheiro: ${String(erro)}`);
    }
  }

  async function guardarFicheiro() {
    if (!caminho.trim()) {
      alert("Indique o caminho onde guardar o .txt (ex.: C:\\Radio\\Mapas\\2026-12-08-seg.txt).");
      return;
    }
    try {
      await escreverMapa(caminho.trim(), textoEfetivo);
      setMensagem(`Mapa guardado em: ${caminho.trim()}`);
    } catch (erro) {
      setMensagem(`Não foi possível guardar: ${String(erro)}`);
    }
  }

  return (
    <div>
      <div className="painel">
        <h2>Mapa comercial do dia</h2>
        <p className="dica">
          Cada linha é um break. Às 08h00, por exemplo, o Play It! toca uma vinheta{" "}
          <span className="codigo">VH</span>, os comerciais <span className="codigo">23</span>,{" "}
          <span className="codigo">62</span>, <span className="codigo">12</span>,{" "}
          <span className="codigo">42</span>, <span className="codigo">55</span> e a vinheta de hora certa{" "}
          <span className="codigo">VHC</span> junto com <span className="codigo">HC</span>. O código numérico é a chave:
          a pasta registada resolve código → ficheiro. Arraste uma linha para reordenar os breaks.
        </p>
        <div className="linha-form">
          <div>
            <label htmlFor="mapa-caminho">Caminho do ficheiro .txt</label>
            <input
              id="mapa-caminho"
              type="text"
              value={caminho}
              onChange={(e) => setCaminho(e.target.value)}
              placeholder="C:\Radio\Mapas\2026-12-08-seg.txt"
            />
          </div>
          <div>
            <button onClick={abrirFicheiro}><Icone nome="abrir" tamanho={18} />Abrir</button>{" "}
            <button className="primario" onClick={guardarFicheiro}><Icone nome="guardar" tamanho={18} />Guardar .txt</button>
          </div>
        </div>
        <p className="dica">
          Modo:{" "}
          <button className={modo === "tabela" ? "primario" : ""} onClick={() => setModo("tabela")}>Tabela</button>{" "}
          <button className={modo === "texto" ? "primario" : ""} onClick={() => setModo("texto")}>Texto direto</button>
        </p>
        {mensagem && <p className="problema ok">{mensagem}</p>}
      </div>

      {modo === "tabela" ? (
        <div className="painel">
          <table className="tabela">
            <thead>
              <tr><th>Horário</th><th>Itens (separados por vírgula)</th><th></th></tr>
            </thead>
            <tbody>
              {breaks.map(({ linha, indice }) => {
                if (linha.tipo !== "break") return null;
                return (
                  <tr
                    key={indice}
                    className="linha-arrastavel"
                    draggable
                    onDragStart={() => { indiceArrastado.current = indice; }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => aoSoltar(indice)}
                    title="Arraste para reordenar"
                  >
                    <td>
                      <input
                        type="time"
                        value={linha.horario}
                        onChange={(e) => editarHorario(indice, e.target.value)}
                        aria-label={`Horário do break da linha ${indice + 1}`}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        value={linha.itens.join(", ")}
                        onChange={(e) => editarItens(indice, e.target.value)}
                        aria-label={`Itens do break das ${linha.horario}`}
                      />
                    </td>
                    <td>
                      <button className="perigo" onClick={() => removerLinha(indice)}><Icone nome="remover" tamanho={18} />Remover</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="linha-form" style={{ marginTop: "0.75rem" }}>
            <div>
              <label htmlFor="novo-break">Novo break às</label>
              <input id="novo-break" type="time" value={novoHorario} onChange={(e) => setNovoHorario(e.target.value)} />
            </div>
            <div>
              <button onClick={adicionarBreak}><Icone nome="adicionar" tamanho={18} />Adicionar break</button>
            </div>
          </div>
        </div>
      ) : (
        <div className="painel">
          <label htmlFor="mapa-texto">Texto do mapa (o ficheiro tal como o Play It! o lê)</label>
          <textarea
            id="mapa-texto"
            className="editor-txt"
            value={textoEfetivo}
            onChange={(e) => aoMudarTexto(e.target.value)}
            spellCheck={false}
          />
          <p className="dica">
            Dica: linhas que começam por <span className="codigo">#</span> são comentários e são ignoradas pelo
            Play It!. São preservadas quando guarda o ficheiro.
          </p>
        </div>
      )}

      <div className="painel">
        <h3>Validação rápida (pré-visualização)</h3>
        {problemas.length === 0 ? (
          <p className="problema ok">Nenhum problema de formato detetado nesta pré-visualização.</p>
        ) : (
          problemas.map((problema: Problema, i: number) => (
            <p key={i} className="problema">
              <span className="etiqueta erro">linha {problema.linha}</span> {problema.mensagem}
            </p>
          ))
        )}
        <button onClick={validarComCore}><Icone nome="verificar" tamanho={18} />Validar com o radio-core</button>
        {erroCore && <p className="problema">{erroCore}</p>}
        {avisosCore.length > 0 && (
          <div>
            <h3>Avisos do radio-core</h3>
            {avisosCore.map((aviso, i) => (
              <p key={i} className="problema aviso">{aviso}</p>
            ))}
          </div>
        )}
        {avisosCore.length === 0 && !erroCore && (
          <p className="dica">
            A validação com o parser canónico ainda não foi corrida. Código desconhecido não quebra o resto do
            mapa — aparece aqui como aviso e o Play It! salta o item no ar e regista no log.
          </p>
        )}
      </div>
    </div>
  );
}
