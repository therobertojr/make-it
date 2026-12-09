import { useEffect, useMemo, useRef, useState } from "react";
import { caminhoMapaPadrao, editarHorarioBreakComMarcadoresFundidos, gerarMapaTxt, moverBreakComMarcadoresFundidos, parseMapaTxt, removerBreakComMarcadoresFundidos, type LinhaMapa, type Problema } from "../lib/txt";
import { escreverMapa, existeFicheiro, lerMapa, validarMapa } from "../lib/api";
import { escolherFicheiroTxt, guardarFicheiroTxt } from "../lib/dialogos";
import Icone from "./Icone";

interface Propriedades {
  texto: string;
  aoMudarTexto: (texto: string) => void;
  /** Pasta base da rádio (para o registro de códigos, AU-C4). */
  pastaBase: string;
  /** Códigos personalizados registados (pré-visualização, AU-C4). */
  codigosConhecidos: readonly string[];
  /** `false` sem sessão de Operador/Admin: só leitura (AU-C3). */
  podeGuardar?: boolean;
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
export default function EditorMapa({ texto, aoMudarTexto, pastaBase, codigosConhecidos, podeGuardar = true }: Propriedades) {
  const [modo, setModo] = useState<"tabela" | "texto">("tabela");
  const [novoHorario, setNovoHorario] = useState("12:00");
  const [caminho, setCaminho] = useState("");
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [avisosCore, setAvisosCore] = useState<string[]>([]);
  const [erroCore, setErroCore] = useState<string | null>(null);
  // AU-M36: guardar valida primeiro e confirma antes de escrever por
  // cima. `erroGuardar` é o erro inline (nunca `alert()`).
  const [erroGuardar, setErroGuardar] = useState<string | null>(null);
  // Avisos da validação à espera de "Guardar mesmo assim" (AU-M14:
  // avisos não-fatais não bloqueiam a escrita, mas o operador vê-os).
  const [avisosPendentes, setAvisosPendentes] = useState<string[] | null>(null);
  // O destino já existe e espera "Escrever por cima" / "Cancelar".
  const [sobrescritaPendente, setSobrescritaPendente] = useState(false);
  // Avisos que o `escrever_mapa` devolveu ao guardar (ficheiro escrito).
  const [avisosGuardados, setAvisosGuardados] = useState<string[]>([]);
  const indiceArrastado = useRef<number | null>(null);

  // Caminho por omissão do mapa do dia (AU-M20): com pasta base e
  // sem caminho escrito, sugerir `Mapas/<AAAA-MM-DD>-<dia>.txt`.
  // Só preenche quando o campo está vazio — nunca apaga o que o
  // operador escreveu ou escolheu.
  useEffect(() => {
    if (pastaBase.trim() !== "" && caminho === "") {
      setCaminho(caminhoMapaPadrao(pastaBase));
    }
    // Só quando a pasta base muda — o `caminho` é lido de propósito.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pastaBase]);

  // O texto pode estar vazio na primeira abertura: carregar o exemplo.
  const textoEfetivo = texto === "" ? TEXTO_INICIAL : texto;
  const { linhas, problemas } = useMemo(
    () => parseMapaTxt(textoEfetivo, codigosConhecidos),
    [textoEfetivo, codigosConhecidos],
  );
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

  // O2-R4-1 (4.ª ronda): ao mudar a hora, reescrever a mesma hora
  // nos marcadores `# fundido:` que precedem o break — senão o
  // marcador fica com a hora antiga, a fusão descarta-o e o spot
  // vai ao ar duas vezes (ou o fantasma fica à hora nova).
  function editarHorario(indiceLinha: number, horario: string) {
    atualizarLinhas(editarHorarioBreakComMarcadoresFundidos(linhas, indiceLinha, horario));
  }

  // O2-R3-1b (3.ª ronda): ao remover um break, remover também os
  // marcadores `# fundido:` que o precedem — senão o marcador fica
  // órfão no ficheiro a apontar para uma linha que já não existe.
  function removerLinha(indiceLinha: number) {
    atualizarLinhas(removerBreakComMarcadoresFundidos(linhas, indiceLinha));
  }

  function adicionarBreak() {
    const novas: LinhaMapa[] = [
      ...linhas,
      { tipo: "break", horario: novoHorario, itens: ["VH", "VHC", "HC"] },
    ];
    atualizarLinhas(novas);
  }

  // O2-R4-1 (4.ª ronda): ao arrastar, mover os marcadores
  // `# fundido:` imediatamente anteriores junto com o break — a
  // mesma regra do `removerBreakComMarcadoresFundidos`. Mover só
  // a linha do break deixava o marcador para trás a preceder
  // outra linha, e o spot desprogramado continuava no mapa.
  function aoSoltar(indiceDestino: number) {
    const origem = indiceArrastado.current;
    indiceArrastado.current = null;
    if (origem === null || origem === indiceDestino) return;
    atualizarLinhas(moverBreakComMarcadoresFundidos(linhas, origem, indiceDestino));
  }

  async function validarComCore() {
    setErroCore(null);
    try {
      setAvisosCore(await validarMapa(textoEfetivo, pastaBase));
      setMensagem("Validação com o radio-core concluída. Ver avisos abaixo.");
    } catch (erro) {
      setErroCore(`Não foi possível validar com o radio-core: ${String(erro)}`);
    }
  }

  async function abrirFicheiro() {
    setErroGuardar(null);
    if (!caminho.trim()) {
      setErroGuardar("Indique o caminho do ficheiro .txt a abrir (ex.: C:\\Radio\\Mapas\\2026-12-08-seg.txt).");
      return;
    }
    try {
      aoMudarTexto(await lerMapa(caminho.trim()));
      setMensagem(`Ficheiro aberto: ${caminho.trim()}`);
    } catch (erro) {
      setErroGuardar(`Não foi possível abrir o ficheiro: ${String(erro)}`);
    }
  }

  /** Abre o seletor nativo de ficheiro (AU-A3) e lê o `.txt` escolhido. */
  async function escolherEAbrirFicheiro() {
    const escolhido = await escolherFicheiroTxt("Abrir mapa comercial (.txt)", caminho);
    if (!escolhido) return;
    setCaminho(escolhido);
    try {
      aoMudarTexto(await lerMapa(escolhido));
      setMensagem(`Ficheiro aberto: ${escolhido}`);
    } catch (erro) {
      setMensagem(`Não foi possível abrir o ficheiro: ${String(erro)}`);
    }
  }

  /** Abre o seletor nativo "Guardar como" (AU-A3) e guarda lá o mapa. */
  async function escolherEGuardarFicheiro() {
    const escolhido = await guardarFicheiroTxt("Guardar mapa comercial (.txt)", caminho);
    if (!escolhido) return;
    setCaminho(escolhido);
    await guardarFicheiro(escolhido, { avisos: false, sobrescrita: false });
  }

  /**
   * Guardar o mapa (AU-M36 + AU-M14), por esta ordem:
   * 1. caminho vazio → erro inline (nunca `alert()`);
   * 2. validar com o radio-core: com avisos, mostra a lista e espera
   *    "Guardar mesmo assim" (os avisos são não-fatais — AU-M14);
   * 3. destino já existe → espera "Escrever por cima" / "Cancelar";
   * 4. escrever; os avisos devolvidos ficam visíveis ("guardado com
   *    avisos").
   *
   * N1 (3ª bateria): já NÃO há portão de "conteúdo misto" aqui — uma
   * grade válida BLOCO + itens fixos era detetada como mista (qualquer
   * linha `HH:MM` contava como "linha de mapa") e bloqueada, quando
   * o backend aceitaria o mesmo conteúdo. A decisão é do parser
   * canónico (`validarMapa` / `escrever_mapa`).
   */
  async function guardarFicheiro(
    caminhoAlvo: string,
    confirmacoes: { avisos: boolean; sobrescrita: boolean },
  ) {
    setErroGuardar(null);
    const destino = caminhoAlvo.trim();
    if (!destino) {
      setErroGuardar("Indique o caminho onde guardar o .txt (ex.: C:\\Radio\\Mapas\\2026-12-08-seg.txt).");
      return;
    }
    let avisos: string[];
    try {
      avisos = await validarMapa(textoEfetivo, pastaBase);
    } catch (erro) {
      setErroGuardar(`Não foi possível validar antes de guardar: ${String(erro)}`);
      return;
    }
    if (avisos.length > 0 && !confirmacoes.avisos) {
      setAvisosPendentes(avisos);
      return;
    }
    if (!confirmacoes.sobrescrita) {
      try {
        if (await existeFicheiro(destino)) {
          setSobrescritaPendente(true);
          return;
        }
      } catch {
        // Sem backend: segue sem confirmar a sobrescrita.
      }
    }
    try {
      const avisosGuardado = await escreverMapa(destino, textoEfetivo, pastaBase);
      setAvisosPendentes(null);
      setSobrescritaPendente(false);
      setAvisosGuardados(avisosGuardado);
      setMensagem(`Mapa guardado em: ${destino}`);
    } catch (erro) {
      setErroGuardar(`Não foi possível guardar: ${String(erro)}`);
    }
  }

  function cancelarGuardar() {
    setAvisosPendentes(null);
    setSobrescritaPendente(false);
  }

  return (
    <div>
      <div className="painel">
        <h2>Mapa comercial do dia</h2>
        {!podeGuardar && (
          <p className="problema aviso">
            Só leitura (Visitante): inicie sessão como Operador ou Admin para guardar o mapa.
          </p>
        )}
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
            <button onClick={escolherEAbrirFicheiro}><Icone nome="abrir" tamanho={18} />Escolher…</button>{" "}
            <button className="primario" disabled={!podeGuardar} title={podeGuardar ? undefined : "Só leitura: inicie sessão como Operador ou Admin para guardar."} onClick={() => guardarFicheiro(caminho, { avisos: false, sobrescrita: false })}><Icone nome="guardar" tamanho={18} />Guardar .txt</button>{" "}
            <button disabled={!podeGuardar} title={podeGuardar ? undefined : "Só leitura: inicie sessão como Operador ou Admin para guardar."} onClick={escolherEGuardarFicheiro}><Icone nome="guardar" tamanho={18} />Guardar como…</button>
          </div>
        </div>
        {erroGuardar && <p className="problema">{erroGuardar}</p>}
        {avisosPendentes !== null && (
          <div className="painel">
            <h3>Validação antes de guardar ({avisosPendentes.length} {avisosPendentes.length === 1 ? "aviso" : "avisos"})</h3>
            {avisosPendentes.map((aviso, i) => (
              <p key={i} className="problema aviso">{aviso}</p>
            ))}
            <p className="dica">
              Os avisos acima não impedem a escrita (o Play It! salta o item no ar e regista no log), mas
              reveja-os: um código errado no mapa é silêncio no ar.
            </p>
            <button className="primario" onClick={() => guardarFicheiro(caminho, { avisos: true, sobrescrita: false })}>
              <Icone nome="guardar" tamanho={18} />Guardar mesmo assim
            </button>{" "}
            <button onClick={cancelarGuardar}>Cancelar</button>
          </div>
        )}
        {sobrescritaPendente && (
          <div className="painel">
            <h3>O ficheiro já existe</h3>
            <p>
              <span className="codigo">{caminho.trim()}</span> já existe. Escrever por cima apaga o
              conteúdo atual.
            </p>
            <button
              className="primario"
              onClick={() => guardarFicheiro(caminho, { avisos: avisosPendentes !== null, sobrescrita: true })}
            >
              <Icone nome="guardar" tamanho={18} />Escrever por cima
            </button>{" "}
            <button onClick={cancelarGuardar}>Cancelar</button>
          </div>
        )}
        {avisosGuardados.length > 0 && (
          <div className="painel">
            <h3>Guardado com {avisosGuardados.length} {avisosGuardados.length === 1 ? "aviso" : "avisos"}</h3>
            {avisosGuardados.map((aviso, i) => (
              <p key={i} className="problema aviso">{aviso}</p>
            ))}
          </div>
        )}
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
