import { useMemo, useRef, useState } from "react";
import {
  DIAS_SEMANA,
  MODOS_BLOCO,
  NOME_DIA,
  REGRAS_BLOCO,
  caminhoGradePadrao,
  diaDoFicheiro,
  ehCodigoNumerico,
  ehCodigoPersonalizadoConhecido,
  ehCodigoReservado,
  ehItemPrefixado,
  ehRefraoNaoSuportado,
  encontrarBuracos,
  encontrarSobreposicoes,
  gerarGradeTxt,
  normalizarHorario,
  parseGradeTxt,
  type BlocoGrade,
  type DiaSemana,
  type ItemFixoGrade,
  type ModoBloco,
  type PastaRegistada,
  type RegraBloco,
} from "../lib/txt";
import { escreverMapa, existeFicheiro, lerMapa, validarGrade } from "../lib/api";
import { escolherFicheiroTxt, guardarFicheiroTxt } from "../lib/dialogos";
import Icone from "./Icone";

interface Propriedades {
  blocos: BlocoGrade[];
  aoMudarBlocos: (blocos: BlocoGrade[]) => void;
  /** Itens fixos da grade (A1 — vivem na App, como os blocos): o
   * editor preserva-os na volta abrir → guardar e mostra-os abaixo. */
  itensFixos: ItemFixoGrade[];
  aoMudarItensFixos: (itens: ItemFixoGrade[]) => void;
  pastas: string[]; // códigos curtos das pastas registadas, ex.: MUS_FM
  /** Pastas registadas completas (código + caminho): sem elas, o
   * `PASTA=` da grade escreve o código curto em vez do nome da
   * pasta — ver `gerarGradeTxt`/`parseGradeTxt` em `lib/txt.ts`. */
  pastasCompletas?: PastaRegistada[];
  /** Pasta base da rádio (caminho por omissão da grade, AU-M20). */
  pastaBase: string;
  /** Códigos personalizados registados (pré-visualização, AU-C4). */
  codigosConhecidos: readonly string[];
  /** `false` sem sessão de Operador/Admin: só leitura (AU-C3). */
  podeGuardar?: boolean;
  /** `true` só com sessão de Admin (NF-DOC-6): só o Admin pode
   * escolher um bloco com modo LOCKED e alterar/remover um bloco
   * LOCKED. Guardar uma grade com blocos LOCKED que NÃO foram
   * alterados continua permitido ao Operador (H7) — o `.txt`
   * continua editável à mão (limitação conhecida: o editor não é
   * a única via de escrita). */
  ehAdmin?: boolean;
}

let contadorId = 0;
function novoId(): string {
  contadorId += 1;
  return `bloco-novo-${Date.now()}-${contadorId}`;
}

/** Converte "sertanejo:40, pop:30" em { sertanejo: 40, pop: 30 }. */
function lerMetas(texto: string): Record<string, number> {
  const metas: Record<string, number> = {};
  texto
    .split(",")
    .map((parte) => parte.trim())
    .filter(Boolean)
    .forEach((parte) => {
      const [estilo, valor] = parte.split(":").map((p) => p.trim());
      const numero = Number.parseInt((valor ?? "").replace("%", ""), 10);
      if (estilo && !Number.isNaN(numero)) metas[estilo] = numero;
    });
  return metas;
}

/**
 * EditorGrade — calendário seg–dom, blocos por hora, metas por estilo
 * e bloqueio de repetição (guia §5.2).
 *
 * Estado local funcional: os blocos vivem no `App` (para a aba de
 * Validação os ver) e são guardados aqui por dia. O `.txt` gerado
 * segue a gramática de docs/FORMATO-TXT.md §3.1 e pode ser colado
 * no Bloco de Notas — o Play It! lê o ficheiro sem precisar do
 * Make It!.
 *
 * Persistência (AU-M20): "Guardar grade" escreve o `.txt` do dia em
 * `Grades/Grade-Semanal/<dia>.txt` dentro da pasta base, por omissão
 * (com "Guardar como…" para outro caminho); "Abrir grade do dia" lê
 * esse ficheiro de volta. Sem pasta base, só "Guardar como…" existe.
 */
export default function EditorGrade({ blocos, aoMudarBlocos, itensFixos, aoMudarItensFixos, pastas, pastasCompletas, pastaBase, codigosConhecidos, podeGuardar = true, ehAdmin = false }: Propriedades) {
  const [dia, setDia] = useState<DiaSemana>("seg");
  const [inicio, setInicio] = useState("06:00");
  const [fim, setFim] = useState("09:00");
  const [pasta, setPasta] = useState(pastas[0] ?? "MUS_FM");
  const [regra, setRegra] = useState<RegraBloco>("sem_repetir_artista_1h");
  const [modo, setModo] = useState<ModoBloco>("normal");
  const [metasTexto, setMetasTexto] = useState("sertanejo:40, pop:30, mpb:30");
  // Item fixo novo (A1): horário + itens separados por vírgula.
  const [horarioFixo, setHorarioFixo] = useState("06:05");
  const [itensFixosTexto, setItensFixosTexto] = useState("MUS:1234");
  const [avisosCore, setAvisosCore] = useState<string[]>([]);
  const [erroCore, setErroCore] = useState<string | null>(null);
  // Erro inline do formulário (nunca `alert()` — AU-M36).
  const [erro, setErro] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  // AU-M20/AU-M36: guardar a grade valida primeiro e confirma antes
  // de escrever por cima (o mesmo fluxo do EditorMapa).
  const [erroGuardar, setErroGuardar] = useState<string | null>(null);
  const [avisosPendentes, setAvisosPendentes] = useState<string[] | null>(null);
  const [sobrescritaPendente, setSobrescritaPendente] = useState(false);
  const [avisosGuardados, setAvisosGuardados] = useState<string[]>([]);
  // Destino à espera de confirmação ("Guardar mesmo assim" /
  // "Escrever por cima") — pode ser outro que o caminho por omissão.
  const [destinoPendente, setDestinoPendente] = useState<string | null>(null);
  // H7: os blocos como estavam quando a grade foi aberta (ou no
  // arranque) — a referência para saber se um bloco LOCKED foi
  // alterado. Só se bloqueia o guardar quando um LOCKED mudou.
  const blocosAoAbrirRef = useRef<BlocoGrade[] | null>(null);
  if (blocosAoAbrirRef.current === null) {
    blocosAoAbrirRef.current = blocos;
  }

  const blocosDoDia = useMemo(
    () => blocos.filter((b) => b.dia === dia).sort((a, b) => a.inicio.localeCompare(b.inicio)),
    [blocos, dia],
  );
  const itensFixosDoDia = useMemo(
    () => itensFixos.filter((i) => i.dia === dia).sort((a, b) => a.horario.localeCompare(b.horario)),
    [itensFixos, dia],
  );
  const buracos = useMemo(() => encontrarBuracos(blocosDoDia, itensFixosDoDia), [blocosDoDia, itensFixosDoDia]);
  const sobreposicoes = useMemo(() => encontrarSobreposicoes(blocosDoDia), [blocosDoDia]);
  const textoGerado = useMemo(() => gerarGradeTxt(dia, blocos, itensFixos, pastasCompletas, pastaBase), [dia, blocos, itensFixos, pastasCompletas, pastaBase]);

  /** Dois blocos são o mesmo conteúdo (H7): tudo menos o `id`
   * (que o `parseGradeTxt` regenera a cada abertura). */
  function mesmoBloco(a: BlocoGrade, b: BlocoGrade): boolean {
    return (
      a.dia === b.dia &&
      a.inicio === b.inicio &&
      a.fim === b.fim &&
      a.pasta === b.pasta &&
      a.regra === b.regra &&
      a.modo === b.modo &&
      JSON.stringify(a.metas) === JSON.stringify(b.metas)
    );
  }

  function adicionarBloco() {
    setErro(null);
    // NF-DOC-6: MODO=LOCKED só o Admin o define.
    if (modo === "bloqueado" && !ehAdmin) {
      setErro("Só o Admin pode criar um bloco Bloqueado (LOCKED). Inicie sessão como Admin para bloquear um bloco.");
      return;
    }
    // M6: início == fim continua rejeitado, mas início > fim é um
    // bloco noturno válido (ex.: 22:00–06:00) — o parser já o aceita.
    if (!inicio || !fim || inicio === fim) {
      setErro("Escolha um intervalo válido: o início tem de ser diferente do fim (ex.: 06:00–09:00; um bloco noturno é 22:00–06:00).");
      return;
    }
    const metas = lerMetas(metasTexto);
    const soma = Object.values(metas).reduce((acc, valor) => acc + valor, 0);
    if (Object.keys(metas).length > 0 && soma !== 100) {
      setErro(`As metas por estilo somam ${soma}%. Ajuste para somar 100% (ex.: sertanejo:40, pop:30, mpb:30).`);
      return;
    }
    aoMudarBlocos([
      ...blocos,
      { id: novoId(), dia, inicio, fim, pasta, regra, modo, metas },
    ]);
  }

  function removerBloco(id: string) {
    // H7: remover um bloco LOCKED é editá-lo — só o Admin.
    const bloco = blocos.find((b) => b.id === id);
    if (bloco?.modo === "bloqueado" && !ehAdmin) {
      setErro("Só o Admin pode remover um bloco Bloqueado (LOCKED).");
      return;
    }
    aoMudarBlocos(blocos.filter((b) => b.id !== id));
  }

  /** Adiciona um item fixo ao dia (A1): toca exatamente esses
   * ficheiros a essa hora, com `hora_fixa` no motor. */
  function adicionarItemFixo() {
    setErro(null);
    const horario = normalizarHorario(horarioFixo);
    if (horario === null) {
      setErro(`Horário inválido: "${horarioFixo}". Use HH:MM (ex.: 06:05).`);
      return;
    }
    const itens = itensFixosTexto.split(",").map((i) => i.trim()).filter(Boolean);
    if (itens.length === 0) {
      setErro("Indique pelo menos um item (ex.: MUS:1234, VH, 55).");
      return;
    }
    // NF-DOC-4: o sufixo -R (refrão) ainda não é suportado.
    const refroes = itens.filter((item) => ehRefraoNaoSuportado(item));
    if (refroes.length > 0) {
      setErro(`Refrão (-R) ainda não suportado: ${refroes.map((c) => `"${c}"`).join(", ")}. Retire o sufixo -R (ex.: MUS:1234).`);
      return;
    }
    const desconhecidos = itens.filter(
      (item) =>
        !ehCodigoReservado(item) &&
        !ehCodigoNumerico(item) &&
        !ehItemPrefixado(item) &&
        !ehCodigoPersonalizadoConhecido(item, codigosConhecidos),
    );
    if (desconhecidos.length > 0) {
      setErro(`Código desconhecido: ${desconhecidos.map((c) => `"${c}"`).join(", ")}. Registe-o primeiro no Cadastro de Códigos.`);
      return;
    }
    aoMudarItensFixos([
      ...itensFixos,
      { id: `item-fixo-novo-${Date.now()}-${contadorId}`, dia, horario, itens },
    ]);
  }

  function removerItemFixo(id: string) {
    aoMudarItensFixos(itensFixos.filter((i) => i.id !== id));
  }

  async function validarComCore() {
    setErroCore(null);
    try {
      setAvisosCore(await validarGrade(textoGerado, pastaBase));
    } catch (erro) {
      setErroCore(`Não foi possível validar com o radio-core: ${String(erro)}`);
    }
  }

  /**
   * Guardar a grade do dia (AU-M20 + AU-M36), no mesmo fluxo do
   * EditorMapa: validar primeiro (com avisos, espera "Guardar mesmo
   * assim"), confirmar antes de escrever por cima, escrever e mostrar
   * os avisos devolvidos. O destino por omissão é
   * `Grades/Grade-Semanal/<dia>.txt` dentro da pasta base.
   */
  async function guardarGrade(
    caminhoAlvo: string,
    confirmacoes: { avisos: boolean; sobrescrita: boolean },
  ) {
    setErroGuardar(null);
    const destino = caminhoAlvo.trim();
    if (!destino) {
      setErroGuardar("Indique a pasta base da rádio no topo da app para guardar a grade (ou use Guardar como…).");
      return;
    }
    // H7 (NF-DOC-6): guardar uma grade com MODO=LOCKED só o Admin
    // pode QUANDO um bloco LOCKED foi alterado (criado, editado ou
    // removido nesta sessão). Um Operador que abre uma grade com
    // blocos bloqueados e só mexe nos outros blocos guarda na
    // mesma — antes, qualquer grade com LOCKED ficava por guardar.
    // A comparação é contra os blocos como foram abertos (ou como
    // estavam no arranque).
    if (!ehAdmin) {
      const origem = blocosAoAbrirRef.current ?? [];
      const lockedActuais = blocosDoDia.filter((b) => b.modo === "bloqueado");
      const lockedOrigem = origem.filter((b) => b.dia === dia && b.modo === "bloqueado");
      const lockedAlterado =
        lockedActuais.length !== lockedOrigem.length ||
        lockedActuais.some(
          (b) => !lockedOrigem.some((o) => o.id === b.id && mesmoBloco(o, b)),
        );
      if (lockedAlterado) {
        setErroGuardar(
          "Esta grade tem um bloco Bloqueado (LOCKED) que foi criado, alterado ou removido — só o Admin pode guardar alterações a blocos bloqueados. Inicie sessão como Admin para guardar.",
        );
        return;
      }
    }
    let avisos: string[];
    try {
      avisos = await validarGrade(textoGerado, pastaBase);
    } catch (erro) {
      setErroGuardar(`Não foi possível validar antes de guardar: ${String(erro)}`);
      return;
    }
    // O2-N2 (2.ª ronda): ao guardar, correr as mesmas
    // verificações da aba Validação — sobreposições de blocos e
    // metas por estilo ≠ 100% — e mostrá-las ao operador. São
    // avisos, NÃO bloqueiam o guardar (como na Validação): entram
    // na lista que o "Guardar mesmo assim" confirma.
    encontrarSobreposicoes(blocosDoDia).forEach(({ a, b }) => {
      avisos.push(
        `Sobreposição na grade de ${NOME_DIA[dia].toLowerCase()}: o bloco ${a.inicio}–${a.fim} sobrepõe-se ao bloco ${b.inicio}–${b.fim}.`,
      );
    });
    blocosDoDia.forEach((bloco) => {
      const metas = Object.values(bloco.metas);
      if (metas.length === 0) return;
      const soma = metas.reduce((acc, valor) => acc + valor, 0);
      if (soma !== 100) {
        avisos.push(
          `Metas do bloco ${bloco.inicio}–${bloco.fim} (${NOME_DIA[dia].toLowerCase()}) somam ${soma}% — têm de somar 100%.`,
        );
      }
    });
    if (avisos.length > 0 && !confirmacoes.avisos) {
      setAvisosPendentes(avisos);
      setDestinoPendente(destino);
      return;
    }
    if (!confirmacoes.sobrescrita) {
      try {
        if (await existeFicheiro(destino)) {
          setSobrescritaPendente(true);
          setDestinoPendente(destino);
          return;
        }
      } catch {
        // Sem backend: segue sem confirmar a sobrescrita.
      }
    }
    try {
      const avisosGuardado = await escreverMapa(destino, textoGerado, pastaBase);
      setAvisosPendentes(null);
      setSobrescritaPendente(false);
      setDestinoPendente(null);
      setAvisosGuardados(avisosGuardado);
      setMensagem(`Grade de ${NOME_DIA[dia].toLowerCase()} guardada em: ${destino}`);
    } catch (erro) {
      setErroGuardar(`Não foi possível guardar: ${String(erro)}`);
    }
  }

  function cancelarGuardar() {
    setAvisosPendentes(null);
    setSobrescritaPendente(false);
    setDestinoPendente(null);
  }

  /** Caminho por omissão da grade do dia (vazio sem pasta base). */
  function destinoPadrao(): string {
    return pastaBase.trim() === "" ? "" : caminhoGradePadrao(pastaBase, dia);
  }

  /** Guarda no caminho por omissão (`Grades/Grade-Semanal/<dia>.txt`). */
  async function guardarNoPadrao() {
    await guardarGrade(destinoPadrao(), { avisos: false, sobrescrita: false });
  }

  /** Abre o seletor "Guardar como…" (AU-A3) e guarda lá a grade. */
  async function escolherEGuardarGrade() {
    const escolhido = await guardarFicheiroTxt("Guardar grade musical (.txt)", destinoPadrao());
    if (!escolhido) return;
    await guardarGrade(escolhido, { avisos: false, sobrescrita: false });
  }

  /**
   * Lê a grade de um ficheiro e substitui os blocos e os itens fixos
   * desse dia. As linhas que o `parseGradeTxt` não reconhece
   * aparecem como avisos (não são carregadas em silêncio).
   * A1: os itens fixos são preservados — abrir → guardar não os larga.
   * N4: os comentários (`# ...`) e as linhas vazias PERDEM-SE na
   * volta — `parseGradeTxt`/`gerarGradeTxt` só guardam blocos e
   * itens fixos (ver o cabeçalho de `src/lib/txt.ts`).
   * C6: o dia vem do NOME do ficheiro (`ter.txt` → terça): abrir a
   * grade de outro dia com outro dia seleccionado na UI já não a
   * carrega como o dia seleccionado — o editor muda para o dia do
   * ficheiro, avisa, e o "Guardar grade" passa a escrever no
   * ficheiro desse dia. Nomes sem dia (ex.: `mapa.txt`) mantêm o
   * dia seleccionado. Os blocos como ficam depois de abrir são a
   * referência do guarda do LOCKED (H7).
   */
  async function abrirGrade(caminhoAlvo: string) {
    setErroGuardar(null);
    const destino = caminhoAlvo.trim();
    if (!destino) {
      setErroGuardar("Indique a pasta base da rádio no topo da app para abrir a grade do dia (ou use Escolher…).");
      return;
    }
    try {
      const texto = await lerMapa(destino);
      const diaFicheiro = diaDoFicheiro(destino);
      const diaAlvo = diaFicheiro ?? dia;
      const { blocos: lidos, itensFixos: fixosLidos, problemas } = parseGradeTxt(texto, codigosConhecidos, pastasCompletas, pastaBase, diaAlvo);
      const blocosNovos = [...blocos.filter((b) => b.dia !== diaAlvo), ...lidos];
      const fixosNovos = [...itensFixos.filter((i) => i.dia !== diaAlvo), ...fixosLidos];
      aoMudarBlocos(blocosNovos);
      aoMudarItensFixos(fixosNovos);
      blocosAoAbrirRef.current = blocosNovos;
      const avisos: string[] = [];
      if (diaFicheiro && diaFicheiro !== dia) {
        setDia(diaFicheiro);
        avisos.push(
          `Atenção: o ficheiro é da grade de ${NOME_DIA[diaFicheiro].toLowerCase()} e estava seleccionada ${NOME_DIA[dia].toLowerCase()} — a grade foi aberta como ${NOME_DIA[diaFicheiro].toLowerCase()} e o "Guardar grade" escreve em ${diaFicheiro}.txt.`,
        );
      }
      if (problemas.length > 0) {
        avisos.push(
          `Grade aberta com ${problemas.length} ${problemas.length === 1 ? "linha ignorada" : "linhas ignoradas"}: ` +
            problemas.map((p) => `linha ${p.linha}: ${p.mensagem}`).join(" | "),
        );
      }
      if (avisos.length > 0) {
        setErroGuardar(avisos.join(" "));
      } else {
        const nFixos = fixosNovos.filter((i) => i.dia === diaAlvo).length;
        setMensagem(
          `Grade de ${NOME_DIA[diaAlvo].toLowerCase()} aberta de: ${destino}${nFixos > 0 ? ` (${nFixos} ${nFixos === 1 ? "item fixo" : "itens fixos"}).` : "."}`,
        );
      }
    } catch (erro) {
      setErroGuardar(`Não foi possível abrir a grade: ${String(erro)}`);
    }
  }

  /** Abre o seletor nativo de ficheiro (AU-A3) e lê a grade escolhida. */
  async function escolherEAbrirGrade() {
    const escolhido = await escolherFicheiroTxt("Abrir grade musical (.txt)", destinoPadrao());
    if (!escolhido) return;
    await abrirGrade(escolhido);
  }

  return (
    <div>
      <div className="painel">
        <h2>Grade musical — {NOME_DIA[dia]}</h2>
        {!podeGuardar && (
          <p className="problema aviso">
            Só leitura (Visitante): inicie sessão como Operador ou Admin para guardar a grade.
          </p>
        )}
        <p className="dica">
          Um bloco diz ao Play It! que pasta sortear, em que horas e com que regra.
          O bloqueio de repetição é a regra do bloco: <span className="codigo">sem_repetir_2h</span> não
          repete a mesma música em 2 horas; <span className="codigo">sem_repetir_artista_1h</span> não
          repete o mesmo artista em 1 hora. A grade gerada é um <span className="codigo">.txt</span> normal —
          funciona no Bloco de Notas sem o Make It!.
        </p>

        <div className="grade-dias" role="tablist" aria-label="Dia da semana">
          {DIAS_SEMANA.map((d) => (
            <button key={d} className={d === dia ? "ativo" : ""} onClick={() => setDia(d)}>
              {d === "seg" ? "Seg" : d === "ter" ? "Ter" : d === "qua" ? "Qua" : d === "qui" ? "Qui" : d === "sex" ? "Sex" : d === "sab" ? "Sáb" : "Dom"}
              {blocos.some((b) => b.dia === d) ? " •" : ""}
            </button>
          ))}
        </div>

        <div className="linha-form">
          <div>
            <label htmlFor="grade-inicio">Início do bloco</label>
            <input id="grade-inicio" type="time" value={inicio} onChange={(e) => setInicio(e.target.value)} />
          </div>
          <div>
            <label htmlFor="grade-fim">Fim do bloco</label>
            <input id="grade-fim" type="time" value={fim} onChange={(e) => setFim(e.target.value)} />
          </div>
          <div>
            <label htmlFor="grade-pasta">Pasta (código curto)</label>
            <select id="grade-pasta" value={pasta} onChange={(e) => setPasta(e.target.value)}>
              {pastas.map((codigo) => (
                <option key={codigo} value={codigo}>{codigo}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="grade-regra">Regra (bloqueio de repetição)</label>
            <select id="grade-regra" value={regra} onChange={(e) => setRegra(e.target.value as RegraBloco)}>
              {REGRAS_BLOCO.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="grade-modo">Modo (relógio operacional — A2)</label>
            <select id="grade-modo" value={modo} onChange={(e) => setModo(e.target.value as ModoBloco)}>
              {MODOS_BLOCO.map((m) => (
                <option key={m} value={m} disabled={m === "bloqueado" && !ehAdmin}>{m === "normal" ? "Normal" : m === "fixo" ? "Fixo (corta à hora)" : m === "descarte" ? "Descarte (espera o item)" : "Bloqueado (LOCKED)"}{m === "bloqueado" && !ehAdmin ? " — só Admin" : ""}</option>
              ))}
            </select>
            {!ehAdmin && (
              <p className="dica">Só o Admin pode criar, alterar ou remover blocos Bloqueados (LOCKED). Guardar uma grade com blocos bloqueados que não foram alterados continua permitido.</p>
            )}
          </div>
          <div>
            <label htmlFor="grade-metas">Metas por estilo (somam 100%)</label>
            <input
              id="grade-metas"
              type="text"
              value={metasTexto}
              onChange={(e) => setMetasTexto(e.target.value)}
              placeholder="sertanejo:40, pop:30, mpb:30"
            />
          </div>
          <div>
            <button className="primario" onClick={adicionarBloco}><Icone nome="adicionar" tamanho={18} />Adicionar bloco</button>
          </div>
        </div>
        {erro && <p className="problema">{erro}</p>}
        {mensagem && <p className="problema ok">{mensagem}</p>}
      </div>

      <div className="painel">
        <h3>Blocos de {NOME_DIA[dia].toLowerCase()}</h3>
        {blocosDoDia.length === 0 && (
          <p className="dica">Ainda não há blocos neste dia. Adicione o primeiro bloco acima — por exemplo, 06:00–09:00 na pasta MUS_FM.</p>
        )}
        {buracos.length > 0 && (
          <p className="problema aviso">
            <strong>Buracos na grade:</strong>{" "}
            {buracos.map((b) => `${b.inicio}–${b.fim}`).join(", ")} sem cobertura. O Play It! preenche
            com sorteio automático, mas o ideal é cobrir o dia inteiro com blocos.
          </p>
        )}
        {sobreposicoes.map(({ a, b }) => (
          <p key={`${a.id}-${b.id}`} className="problema">
            <strong>Sobreposição:</strong> o bloco {a.inicio}–{a.fim} sobrepõe-se ao bloco {b.inicio}–{b.fim}.
            Ajuste os horários antes de publicar.
          </p>
        ))}
        <table className="tabela">
          <thead>
            <tr><th>Horário</th><th>Pasta</th><th>Regra</th><th>Modo</th><th>Metas</th><th></th></tr>
          </thead>
          <tbody>
            {blocosDoDia.map((bloco) => (
              <tr key={bloco.id}>
                <td><span className="codigo">{bloco.inicio}–{bloco.fim}</span></td>
                <td><span className="codigo">{bloco.pasta}</span></td>
                <td><span className="codigo">{bloco.regra}</span></td>
                <td>{bloco.modo && bloco.modo !== "normal" ? <span className="codigo">{bloco.modo === "fixo" ? "FIXO" : bloco.modo === "descarte" ? "DESCARTE" : "LOCKED"}</span> : "—"}</td>
                <td>
                  {Object.entries(bloco.metas).map(([estilo, valor]) => `${estilo}:${valor}%`).join(", ") || "—"}
                </td>
                <td><button className="perigo" onClick={() => removerBloco(bloco.id)}><Icone nome="remover" tamanho={18} />Remover</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="painel">
        <h3>Itens fixos de {NOME_DIA[dia].toLowerCase()} (A1)</h3>
        <p className="dica">
          Um item fixo toca exatamente esses ficheiros a essa hora (ex.:{" "}
          <span className="codigo">06:05 MUS:1234</span>) — ao contrário dos blocos, não sorteia nada.
          Abrir e guardar a grade preserva-os; a Validação também os vê.
        </p>
        {itensFixosDoDia.length === 0 && (
          <p className="dica">Ainda não há itens fixos neste dia. Adicione o primeiro abaixo — por exemplo, 06:05 MUS:1234.</p>
        )}
        <table className="tabela">
          <thead>
            <tr><th>Horário</th><th>Itens</th><th></th></tr>
          </thead>
          <tbody>
            {itensFixosDoDia.map((item) => (
              <tr key={item.id}>
                <td><span className="codigo">{item.horario}</span></td>
                <td><span className="codigo">{item.itens.join(", ")}</span></td>
                <td><button className="perigo" onClick={() => removerItemFixo(item.id)}><Icone nome="remover" tamanho={18} />Remover</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="linha-form">
          <div>
            <label htmlFor="grade-fixo-horario">Horário do item fixo</label>
            <input id="grade-fixo-horario" type="time" value={horarioFixo} onChange={(e) => setHorarioFixo(e.target.value)} />
          </div>
          <div>
            <label htmlFor="grade-fixo-itens">Itens (separados por vírgula)</label>
            <input
              id="grade-fixo-itens"
              type="text"
              value={itensFixosTexto}
              onChange={(e) => setItensFixosTexto(e.target.value)}
              placeholder="MUS:1234, VH, 55"
            />
          </div>
          <div>
            <button className="primario" onClick={adicionarItemFixo}><Icone nome="adicionar" tamanho={18} />Adicionar item fixo</button>
          </div>
        </div>
      </div>

      <div className="painel">
        <h3>Pré-visualização do ficheiro ({dia}.txt)</h3>
        <pre className="saida">{textoGerado}</pre>
        <p className="dica">
          Caminho por omissão:{" "}
          <span className="codigo">
            {destinoPadrao() || "indique a pasta base da rádio no topo da app"}
          </span>
        </p>
        <button onClick={validarComCore}><Icone nome="verificar" tamanho={18} />Validar com o radio-core</button>{" "}
        <button
          onClick={() => {
            navigator.clipboard?.writeText(textoGerado)
              .then(() => setMensagem("Grade copiada para a área de transferência."))
              .catch(() => setErro("Não foi possível copiar. Selecione o texto e copie manualmente."));
          }}
        >
          <Icone nome="copiar" tamanho={18} />Copiar .txt
        </button>{" "}
        <button className="primario" disabled={!podeGuardar} title={podeGuardar ? undefined : "Só leitura: inicie sessão como Operador ou Admin para guardar."} onClick={guardarNoPadrao}><Icone nome="guardar" tamanho={18} />Guardar grade</button>{" "}
        <button disabled={!podeGuardar} title={podeGuardar ? undefined : "Só leitura: inicie sessão como Operador ou Admin para guardar."} onClick={escolherEGuardarGrade}><Icone nome="guardar" tamanho={18} />Guardar como…</button>{" "}
        <button onClick={() => abrirGrade(destinoPadrao())}><Icone nome="abrir" tamanho={18} />Abrir grade do dia</button>{" "}
        <button onClick={escolherEAbrirGrade}><Icone nome="abrir" tamanho={18} />Escolher…</button>
        {erroGuardar && <p className="problema">{erroGuardar}</p>}
        {avisosPendentes !== null && (
          <div>
            <h3>Validação antes de guardar ({avisosPendentes.length} {avisosPendentes.length === 1 ? "aviso" : "avisos"})</h3>
            {avisosPendentes.map((aviso, i) => (
              <p key={i} className="problema aviso">{aviso}</p>
            ))}
            <button className="primario" onClick={() => guardarGrade(destinoPendente ?? destinoPadrao(), { avisos: true, sobrescrita: false })}>
              <Icone nome="guardar" tamanho={18} />Guardar mesmo assim
            </button>{" "}
            <button onClick={cancelarGuardar}>Cancelar</button>
          </div>
        )}
        {sobrescritaPendente && (
          <div>
            <h3>O ficheiro já existe</h3>
            <p>
              <span className="codigo">{destinoPendente ?? destinoPadrao()}</span> já existe. Escrever por cima apaga o
              conteúdo atual.
            </p>
            <button
              className="primario"
              onClick={() => guardarGrade(destinoPendente ?? destinoPadrao(), { avisos: avisosPendentes !== null, sobrescrita: true })}
            >
              <Icone nome="guardar" tamanho={18} />Escrever por cima
            </button>{" "}
            <button onClick={cancelarGuardar}>Cancelar</button>
          </div>
        )}
        {avisosGuardados.length > 0 && (
          <div>
            <h3>Guardada com {avisosGuardados.length} {avisosGuardados.length === 1 ? "aviso" : "avisos"}</h3>
            {avisosGuardados.map((aviso, i) => (
              <p key={i} className="problema aviso">{aviso}</p>
            ))}
          </div>
        )}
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
          <p className="dica">A validação com o parser canónico do radio-core ainda não foi corrida para esta grade.</p>
        )}
      </div>
    </div>
  );
}
