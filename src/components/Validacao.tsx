import { useMemo, useState } from "react";
import {
  encontrarBuracos,
  encontrarSobreposicoes,
  validarMapaTxt,
  parseMapaTxt,
  horarioParaMinutos,
  ehCodigoNumerico,
  ehCodigoReservado,
  ehItemPrefixado,
  type BlocoGrade,
  type ItemFixoGrade,
  type PastaRegistada,
  type Problema,
} from "../lib/txt";
import { validarBloqueiosGrade, validarGrade, validarMapa, validarMapaComFicheiros, type AvisoBloqueio } from "../lib/api";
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

/** Bloqueio padrão por omissão (min) — o mesmo do `radio-core`
 * (`BloqueiosRepeticao::default`: 120 min mesma música/spot). */
const BLOQUEIO_MESMA_MUSICA_MIN = 120;

/** Cor do triângulo de aviso (o código visual da referência, G3 —
 * igual a `CorAviso` em `radio-core/src/schedule.rs`). */
type CorTriangulo = "amarelo" | "vermelho" | "branco" | "azul";

interface AvisoTriangulo {
  cor: CorTriangulo;
  mensagem: string;
  /** Hora do item ("HH:MM") para ordenar e mostrar. */
  hora: string;
  /** Identificação do item (código). */
  item: string;
}

const CORES_TRIANGULO: Record<CorTriangulo, string> = {
  amarelo: "#f0b429",
  vermelho: "#d32f2f",
  branco: "#ffffff",
  azul: "#1976d2",
};

/** Triângulo de aviso (G3): a cor diz a regra quebrada e a mensagem
 * aparece ao passar o rato (`title`). O branco leva um contorno
 * cinzento (sombra) para se ver sobre fundo claro. */
function TrianguloAviso({ cor, mensagem }: { cor: CorTriangulo; mensagem: string }) {
  return (
    <span
      title={mensagem}
      role="img"
      aria-label={`Aviso (${cor}): ${mensagem}`}
      style={{
        display: "inline-block",
        width: 0,
        height: 0,
        borderLeft: "7px solid transparent",
        borderRight: "7px solid transparent",
        borderBottom: `12px solid ${CORES_TRIANGULO[cor]}`,
        verticalAlign: "middle",
        marginRight: 6,
        filter: cor === "branco" ? "drop-shadow(0 0 1px #757575)" : undefined,
      }}
    />
  );
}

/** Um token do mapa/grade que identifica um ficheiro fixo (comercial
 * numérico ou MUS:código): repetir o mesmo dentro do bloqueio é a
 * mesma música/spot. Vinhetas (VH/VHC), hora certa (HC) e sorteios
 * de pasta (códigos personalizados) rodam por desenho e não contam;
 * trilhas e textos também não. */
function tokenDeFicheiroFixo(token: string): string | null {
  const limpo = token.trim().toUpperCase();
  if (ehCodigoNumerico(limpo)) return limpo;
  if (/^MUS:.+$/.test(limpo)) return limpo;
  return null;
}

/** Repetições e códigos sem conteúdo numa lista de ocorrências
 * (minuto, token) de um só dia, por ordem de hora. */
function verificarRepeticoesEmLista(
  ocorrencias: Array<{ minuto: number; hora: string; token: string }>,
  codigosConhecidos: readonly string[],
): AvisoTriangulo[] {
  const avisos: AvisoTriangulo[] = [];
  const vistos = new Map<string, { minuto: number; hora: string }>();
  const brancos = new Set<string>();
  const conhecidos = new Set(codigosConhecidos.map((c) => c.toUpperCase()));
  for (const o of ocorrencias) {
    const token = o.token.trim().toUpperCase();
    // Branco: código personalizado sem pasta nem ficheiro (o
    // `validarMapaTxt` já o assinala como erro de formato; aqui
    // aparece com o código visual G3).
    if (
      !ehCodigoReservado(token) &&
      !ehCodigoNumerico(token) &&
      !ehItemPrefixado(token) &&
      !conhecidos.has(token) &&
      !brancos.has(token)
    ) {
      brancos.add(token);
      avisos.push({
        cor: "branco",
        mensagem: `O código ${token} não está associado a nenhum conteúdo (sem pasta nem ficheiro) — o item vai ser saltado no ar.`,
        hora: o.hora,
        item: token,
      });
    }
    // Vermelho: o mesmo ficheiro fixo dentro do bloqueio padrão.
    const fixo = tokenDeFicheiroFixo(token);
    if (fixo) {
      const anterior = vistos.get(fixo);
      if (anterior && o.minuto - anterior.minuto < BLOQUEIO_MESMA_MUSICA_MIN) {
        avisos.push({
          cor: "vermelho",
          mensagem: `O mesmo ${ehCodigoNumerico(fixo) ? "comercial" : "ficheiro"} (${fixo}) volta às ${o.hora}, só ${o.minuto - anterior.minuto} min depois — o bloqueio padrão é de ${BLOQUEIO_MESMA_MUSICA_MIN} min.`,
          hora: o.hora,
          item: fixo,
        });
      }
      vistos.set(fixo, { minuto: o.minuto, hora: o.hora });
    }
  }
  return avisos;
}

/** Avisos de bloqueio/repetição (G3) do mapa comercial e dos itens
 * fixos da grade. Só o que é detectável aqui é assinalado: o mesmo
 * ficheiro fixo dentro de 120 min (vermelho) e o código sem
 * pasta/ficheiro (branco). O azul (bloco impossível) e o branco por
 * código sem ficheiro no validador do `radio-core` chegam pelo
 * comando `validar_bloqueios_grade` (em `validarComCore`, com pasta
 * base indicada); o amarelo (mesmo artista) precisa da ID3 do
 * acervo, que o núcleo ainda não lê. */
function verificarRepeticoes(
  textoMapa: string,
  itensFixos: ItemFixoGrade[],
  codigosConhecidos: readonly string[],
): AvisoTriangulo[] {
  const ocorrencias: Array<{ minuto: number; hora: string; token: string }> = [];
  const { linhas } = parseMapaTxt(textoMapa, codigosConhecidos);
  for (const linha of linhas) {
    if (linha.tipo !== "break") continue;
    const minuto = horarioParaMinutos(linha.horario);
    if (minuto === null) continue;
    for (const token of linha.itens) {
      ocorrencias.push({ minuto, hora: linha.horario, token });
    }
  }
  ocorrencias.sort((a, b) => a.minuto - b.minuto);
  const avisos = verificarRepeticoesEmLista(ocorrencias, codigosConhecidos);
  // Itens fixos da grade, dia a dia (não se comparam dias diferentes).
  for (const dia of DIAS_SEMANA) {
    const doDia: Array<{ minuto: number; hora: string; token: string }> = [];
    for (const fixo of itensFixos.filter((i) => i.dia === dia)) {
      const minuto = horarioParaMinutos(fixo.horario);
      if (minuto === null) continue;
      for (const token of fixo.itens) {
        doDia.push({ minuto, hora: fixo.horario, token });
      }
    }
    doDia.sort((a, b) => a.minuto - b.minuto);
    avisos.push(...verificarRepeticoesEmLista(doDia, codigosConhecidos));
  }
  avisos.sort(
    (a, b) => (horarioParaMinutos(a.hora) ?? 0) - (horarioParaMinutos(b.hora) ?? 0),
  );
  return avisos;
}

/**
 * Validacao — "validação antes de publicar" (guia §5.2 e §6 de
 * formato-mapa-txt.md).
 *
 * Junta, numa só lista:
 * - os problemas de formato do mapa (pré-visualização em TS);
 * - os problemas da grade (buracos, blocos sem pasta registada,
 *   blocos sobrepostos e metas que não somam 100% — H6);
 * - os avisos do parser canónico do `radio-core` (comando Tauri);
 * - os ficheiros em falta no disco (comando
 *   `validar_mapa_com_ficheiros`, quando há pasta base).
 *
 * O que esta aba NÃO verifica (ainda): repetições de artista — o
 * amarelo precisa da leitura de ID3, que ainda não existe no núcleo
 * (o cadastro não guarda artista). Os triângulos azul (bloco
 * impossível) e branco (código sem ficheiro, vindo do validador do
 * `radio-core`) chegam pelo comando `validar_bloqueios_grade`
 * (botão "Validar tudo", com pasta base indicada) — ver "Avisos de
 * bloqueio e repetição".
 *
 * Repetições (P0-10, G3): o mapa comercial e os itens fixos da grade
 * já são verificados contra os bloqueios — o mesmo ficheiro fixo
 * dentro de 120 min (triângulo vermelho) e o código sem pasta nem
 * ficheiro (triângulo branco) aparecem em "Avisos de bloqueio e
 * repetição". O azul (bloco impossível de preencher sem repetir)
 * vem do validador do `radio-core` (`schedule.rs`:
 * `validar_bloqueios` / `validar_bloco_pode_quebrar`) pelo comando
 * Tauri `validar_bloqueios_grade`; o amarelo (mesmo artista) vive
 * no mesmo validador, mas não dispara sem metadados de artista.
 * Os avisos de bloqueio NÃO impedem a gravação: servem para orientar
 * a programação, não para a bloquear.
 */
export default function Validacao({ textoMapa, blocos, itensFixos, pastas, pastaBase, codigosConhecidos }: Propriedades) {
  const [avisosCore, setAvisosCore] = useState<string[]>([]);
  const [erroCore, setErroCore] = useState<string | null>(null);
  const [aValidar, setAValidar] = useState(false);
  /** Triângulos do validador do `radio-core` (amarelo/branco/azul,
   * por dia — a hora traz o dia, ex.: "seg 06:05"). O vermelho do
   * comando não entra aqui: esta aba já o assinala por CÓDIGO (o
   * mesmo comercial dentro de 120 min) e duplicava. */
  const [avisosBloqueiosCore, setAvisosBloqueiosCore] = useState<AvisoTriangulo[]>([]);
  const [erroBloqueios, setErroBloqueios] = useState<string | null>(null);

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
      // H6: sobreposições de blocos do mesmo dia — antes, a aba
      // dizia "0 problemas detetados" com blocos sobrepostos.
      encontrarSobreposicoes(doDia).forEach(({ a, b }) => {
        lista.push({
          nivel: "erro",
          linha: 0,
          mensagem: `Sobreposição na grade de ${NOME_DIA[dia].toLowerCase()}: o bloco ${a.inicio}–${a.fim} sobrepõe-se ao bloco ${b.inicio}–${b.fim}.`,
          origem: "Grade musical",
        });
      });
      // H6: metas por estilo de cada bloco têm de somar 100%.
      doDia.forEach((bloco) => {
        const metas = Object.values(bloco.metas);
        if (metas.length === 0) return;
        const soma = metas.reduce((acc, valor) => acc + valor, 0);
        if (soma !== 100) {
          lista.push({
            nivel: "erro",
            linha: 0,
            mensagem: `Metas do bloco ${bloco.inicio}–${bloco.fim} (${NOME_DIA[dia].toLowerCase()}) somam ${soma}% — têm de somar 100%.`,
            origem: "Grade musical",
          });
        }
      });
    });

    return lista;
  }, [textoMapa, blocos, itensFixos, pastas, codigosConhecidos]);

  const erros = itens.filter((i) => i.nivel === "erro").length;
  const avisos = itens.filter((i) => i.nivel === "aviso").length;

  const avisosTriangulo: AvisoTriangulo[] = useMemo(
    () => verificarRepeticoes(textoMapa, itensFixos, codigosConhecidos),
    [textoMapa, itensFixos, codigosConhecidos],
  );

  /** "HH:MM" de um minuto de agenda (≥ 1440 = dia seguinte). */
  function horaDeMinuto(minuto: number): string {
    const h = Math.floor((minuto % 1440) / 60);
    const m = minuto % 60;
    const base = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    return minuto >= 1440 ? `${base} (+1d)` : base;
  }

  /** Do aviso do `radio-core` para o triângulo desta aba, com o dia
   * na hora (ex.: "seg 06:05"). O vermelho fica de fora (ver o
   * comentário em `avisosBloqueiosCore`). */
  function trianguloDeAvisoCore(dia: string, aviso: AvisoBloqueio): AvisoTriangulo | null {
    if (aviso.cor !== "amarelo" && aviso.cor !== "branco" && aviso.cor !== "azul") {
      return null;
    }
    return {
      cor: aviso.cor,
      mensagem: aviso.mensagem,
      hora: `${dia} ${horaDeMinuto(aviso.minuto_agenda)}`,
      item: aviso.titulo,
    };
  }

  async function validarComCore() {
    setAValidar(true);
    setErroCore(null);
    setAvisosBloqueiosCore([]);
    setErroBloqueios(null);
    try {
      const promessas: Array<Promise<string[]>> = [
        validarMapa(textoMapa, pastaBase),
        ...DIAS_SEMANA.map((dia) => validarGrade(gerarGradeTxt(dia, blocos, itensFixos, pastas, pastaBase), pastaBase)),
      ];
      // Com pasta base, validar também ficheiros em falta no disco.
      if (pastaBase.trim() !== "") {
        promessas.push(validarMapaComFicheiros(textoMapa, pastaBase));
      }
      const resultados = await Promise.all(promessas);
      setAvisosCore(resultados.flat());
    } catch (erro) {
      setErroCore(`Não foi possível validar com o radio-core: ${String(erro)}`);
    }
    // Bloqueios de repetição do `radio-core` (P0-10, G3), dia a dia
    // — separado da validação acima para um falhanço aqui não a
    // deitar abaixo. Sem pasta base não há pastas nem cadastro no
    // disco para validar.
    if (pastaBase.trim() !== "") {
      try {
        const porDia = await Promise.all(
          DIAS_SEMANA.map((dia) =>
            validarBloqueiosGrade(gerarGradeTxt(dia, blocos, itensFixos, pastas, pastaBase), pastaBase),
          ),
        );
        const triangulos: AvisoTriangulo[] = [];
        porDia.forEach((avisos, indice) => {
          for (const aviso of avisos) {
            const triangulo = trianguloDeAvisoCore(DIAS_SEMANA[indice], aviso);
            if (triangulo) triangulos.push(triangulo);
          }
        });
        setAvisosBloqueiosCore(triangulos);
      } catch (erro) {
        setErroBloqueios(`Não foi possível validar os bloqueios com o radio-core: ${String(erro)}`);
      }
    }
    setAValidar(false);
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
            Nenhum problema de formato, de pasta registada, de buraco,
            de sobreposição de blocos ou de metas na grade. As
            repetições estão em "Avisos de bloqueio e repetição"
            abaixo (o amarelo ainda depende da leitura de ID3 — ver
            "Verificações pendentes").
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
        <h3>Avisos de bloqueio e repetição ({avisosTriangulo.length + avisosBloqueiosCore.length})</h3>
        <p className="dica">
          Estes avisos não impedem a gravação — servem para orientar a programação: o bloqueio AVISA, não
          impede. Vermelho = mesma música/spot dentro do bloqueio padrão (120 min); amarelo = mesmo artista
          dentro do bloqueio específico (60 min); branco = código sem pasta nem ficheiro; azul = impossível
          preencher o bloco sem repetir. Passe o rato sobre o triângulo para ver a mensagem.
        </p>
        {avisosTriangulo.length + avisosBloqueiosCore.length === 0 ? (
          <p className="problema ok">
            Nenhuma repetição dentro dos bloqueios no mapa nem nos itens fixos da grade.
          </p>
        ) : (
          [...avisosTriangulo, ...avisosBloqueiosCore].map((aviso, i) => (
            <p key={i} className="problema aviso">
              <TrianguloAviso cor={aviso.cor} mensagem={aviso.mensagem} />
              <strong>{aviso.hora}</strong> — {aviso.item}: {aviso.mensagem}
            </p>
          ))
        )}
        <p className="dica">
          O amarelo (artista) ainda não aparece: precisa da leitura de ID3, que ainda não existe no
          núcleo. O azul (bloco impossível) e o branco do validador do `radio-core` aparecem depois de
          correr "Validar tudo com o radio-core" com a pasta base indicada.
        </p>
        {erroBloqueios && <p className="problema">{erroBloqueios}</p>}
      </div>

      <div className="painel">
        <h3>Verificações pendentes (TODO — não implementadas)</h3>
        <p className="problema aviso">
          <strong>Ficheiros em falta:</strong> agora verificados — indique a
          pasta base da rádio no topo da app e corra "Validar tudo com o
          radio-core": os itens sem ficheiro aparecem nos avisos do
          radio-core como "ficheiro em falta".
        </p>
        <p className="problema aviso">
          <strong>Repetições (parcial):</strong> o mapa e os itens fixos já são verificados aqui — o mesmo
          ficheiro fixo dentro de 120 min (triângulo vermelho) e o código sem pasta/ficheiro (triângulo
          branco). O azul (bloco impossível de preencher sem repetir) vem do validador do `radio-core`
          (`schedule.rs`: `validar_bloqueios` e `validar_bloco_pode_quebrar`) pelo comando Tauri
          `validar_bloqueios_grade` — corra "Validar tudo com o radio-core" com a pasta base indicada.
          Falta o amarelo (mesmo artista): precisa da leitura de ID3, que ainda não existe no núcleo.
          <small>O bloqueio de repetição também existe como regra escrita no bloco — o sorteio que a aplica vive no Play It!.</small>
        </p>
      </div>
    </div>
  );
}
