import { useMemo, useState } from "react";
import {
  encontrarBuracos,
  validarMapaTxt,
  type BlocoGrade,
  type ItemFixoGrade,
  type PastaRegistada,
  type Problema,
} from "../lib/txt";
import { validarGrade, validarMapa, validarMapaComFicheiros } from "../lib/api";
import { gerarGradeTxt, DIAS_SEMANA, NOME_DIA } from "../lib/txt";
import Icone from "./Icone";

interface Propriedades {
  textoMapa: string;
  blocos: BlocoGrade[];
  /** Itens fixos da grade (A1) — a validação com o radio-core vê a
   * grade completa, blocos + itens fixos. */
  itensFixos: ItemFixoGrade[];
  pastas: PastaRegistada[];
  /** Pasta base da rádio (para validar ficheiros em falta no disco). */
  pastaBase: string;
  /** Códigos personalizados registados (pré-visualização, AU-C4). */
  codigosConhecidos: readonly string[];
}

interface ItemValidacao extends Problema {
  origem: string;
}

/**
 * Validacao — "validação antes de publicar" (guia §5.2 e §6 de
 * formato-mapa-txt.md).
 *
 * Junta, numa só lista:
 * - os problemas de formato do mapa (pré-visualização em TS);
 * - os problemas da grade (buracos, blocos sem pasta registada);
 * - os avisos do parser canónico do `radio-core` (comando Tauri);
 * - os ficheiros em falta no disco (comando
 *   `validar_mapa_com_ficheiros`, quando há pasta base).
 *
 * O que esta aba NÃO verifica (ainda): repetições de artista/música
 * dentro da janela da regra — essa verificação precisa do índice do
 * acervo (ID3 + pasta) no `radio-core`. Está documentada como TODO
 * no README.md e aparece abaixo como verificação pendente, para
 * ninguém pensar que "0 problemas" aqui significa "tudo certo no ar".
 */
export default function Validacao({ textoMapa, blocos, itensFixos, pastas, pastaBase, codigosConhecidos }: Propriedades) {
  const [avisosCore, setAvisosCore] = useState<string[]>([]);
  const [erroCore, setErroCore] = useState<string | null>(null);
  const [aValidar, setAValidar] = useState(false);

  const itens: ItemValidacao[] = useMemo(() => {
    const lista: ItemValidacao[] = [];

    validarMapaTxt(textoMapa, codigosConhecidos).forEach((problema) => {
      lista.push({ ...problema, origem: "Mapa comercial" });
    });

    const codigosPastas = new Set(pastas.map((p) => p.codigo));
    blocos.forEach((bloco) => {
      if (!codigosPastas.has(bloco.pasta)) {
        lista.push({
          nivel: "erro",
          linha: 0,
          mensagem: `Bloco ${bloco.inicio}–${bloco.fim} (${NOME_DIA[bloco.dia].toLowerCase()}) usa a pasta ${bloco.pasta}, que não está registada.`,
          origem: "Grade musical",
        });
      }
    });
    DIAS_SEMANA.forEach((dia) => {
      const doDia = blocos.filter((b) => b.dia === dia);
      // N5: um dia só com itens fixos (sem blocos) é válido — sem
      // o falso buraco de 24 h.
      const fixosDoDia = itensFixos.filter((i) => i.dia === dia);
      encontrarBuracos(doDia, fixosDoDia).forEach((buraco) => {
        lista.push({
          nivel: "aviso",
          linha: 0,
          mensagem: `Buraco na grade de ${NOME_DIA[dia].toLowerCase()}: ${buraco.inicio}–${buraco.fim} sem bloco.`,
          origem: "Grade musical",
        });
      });
    });

    return lista;
  }, [textoMapa, blocos, itensFixos, pastas, codigosConhecidos]);

  const erros = itens.filter((i) => i.nivel === "erro").length;
  const avisos = itens.filter((i) => i.nivel === "aviso").length;

  async function validarComCore() {
    setAValidar(true);
    setErroCore(null);
    try {
      const promessas: Array<Promise<string[]>> = [
        validarMapa(textoMapa, pastaBase),
        ...DIAS_SEMANA.map((dia) => validarGrade(gerarGradeTxt(dia, blocos, itensFixos), pastaBase)),
      ];
      // Com pasta base, validar também ficheiros em falta no disco.
      if (pastaBase.trim() !== "") {
        promessas.push(validarMapaComFicheiros(textoMapa, pastaBase));
      }
      const resultados = await Promise.all(promessas);
      setAvisosCore(resultados.flat());
    } catch (erro) {
      setErroCore(`Não foi possível validar com o radio-core: ${String(erro)}`);
    } finally {
      setAValidar(false);
    }
  }

  return (
    <div>
      <div className="painel">
        <h2>Validação antes de publicar</h2>
        <p className="dica">
          Corra esta validação sempre antes de levar um mapa ou uma grade para o ar. Um código desconhecido ou um
          ficheiro em falta não param o Play It! — ele salta o item e regista no log — mas o ouvinte ouve o buraco.
          Exemplo do que esta aba quer evitar: "Esta grade tem 3 comerciais sem ficheiro e 1 repetição de artista
          em 40 min".
        </p>
        <p>
          {itens.length === 0 ? (
            <span className="etiqueta ok">0 problemas detetados</span>
          ) : (
            <>
              <span className="etiqueta erro">{erros} erros</span>{" "}
              <span className="etiqueta aviso">{avisos} avisos</span>
            </>
          )}
        </p>
        <button className="primario" onClick={validarComCore} disabled={aValidar}>
          <Icone nome="verificar" tamanho={18} />{aValidar ? "A validar…" : "Validar tudo com o radio-core"}
        </button>
        {erroCore && <p className="problema">{erroCore}</p>}
      </div>

      <div className="painel">
        <h3>Problemas encontrados ({itens.length})</h3>
        {itens.length === 0 && (
          <p className="problema ok">
            Nenhum problema de formato, de pasta registada ou de buraco na grade. Lembre-se: isto NÃO verifica
            repetições de artista/música (ver "Verificações pendentes" abaixo).
          </p>
        )}
        {itens.map((item, i) => (
          <p key={i} className={item.nivel === "erro" ? "problema" : "problema aviso"}>
            <span className={item.nivel === "erro" ? "etiqueta erro" : "etiqueta aviso"}>
              {item.nivel === "erro" ? "erro" : "aviso"}
            </span>{" "}
            <strong>{item.origem}</strong>
            {item.linha > 0 ? ` — linha ${item.linha}` : ""}: {item.mensagem}
          </p>
        ))}
      </div>

      {avisosCore.length > 0 && (
        <div className="painel">
          <h3>Avisos do radio-core ({avisosCore.length})</h3>
          {avisosCore.map((aviso, i) => (
            <p key={i} className="problema aviso">{aviso}</p>
          ))}
        </div>
      )}

      <div className="painel">
        <h3>Verificações pendentes (TODO — não implementadas)</h3>
        <p className="problema aviso">
          <strong>Ficheiros em falta:</strong> agora verificados — indique a
          pasta base da rádio no topo da app e corra "Validar tudo com o
          radio-core": os itens sem ficheiro aparecem nos avisos do
          radio-core como "ficheiro em falta".
        </p>
        <p className="problema aviso">
          <strong>Repetições:</strong> mesma música ou mesmo artista dentro da janela da regra do bloco. Precisa
          do índice do acervo (ID3 + pasta) no `radio-core`.
          <small>Hoje, o bloqueio de repetição só existe como regra escrita no bloco — o sorteio que a aplica vive no Play It!.</small>
        </p>
      </div>
    </div>
  );
}
