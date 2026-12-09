import { useMemo, useState } from "react";
import {
  DIAS_SEMANA_CURTO,
  MESES,
  formatarMapaDia,
  gerarMapaDia,
  hojeISO,
  insercoesProgramadas,
  programacaoCobreData,
  validarProgramacao,
  type Cliente,
  type Contrato,
  type Paridade,
  type ProgramacaoContrato,
} from "../lib/comercial";
import { escreverMapa, estaNoTauri, existeFicheiro, gerarMapaDia as gerarMapaDiaBackend } from "../lib/api";

/**
 * Programar contrato (OPEC mínimo, P0-11, §3.2 C4).
 *
 * Calendário + "Lançar" N inserções por dia no período seleccionado
 * + dias pares/ímpares + dias da semana (Dom–Sáb) + escolha de
 * horários, gerando as entradas do mapa do dia.
 *
 * DECISÃO C7 (bateria v0.2.0-beta.1): "Guardar mapa do dia" funde
 * os comerciais programados NO MAPA DO DIA PRINCIPAL — o backend
 * (`gerar_mapa_dia`) lê o mapa principal do dia, quando existe, e
 * devolve UM mapa do dia com os comerciais inseridos nos horários
 * programados (mantendo o resto da programação); sem mapa
 * principal, o mapa do dia é só os comerciais. O ficheiro guardado
 * é sempre o do mapa do dia — o ficheiro órfão
 * `Mapas/comercial-AAAA-MM-DD.txt` já não se escreve (o Play It!
 * nunca o lia, por isso os comerciais programados não iam ao ar).
 * Guardar duas vezes não duplica: o backend salta as inserções que
 * já estão no mapa.
 */

const ROTULO_PARIDADE: Array<{ id: Paridade; rotulo: string }> = [
  { id: "todos", rotulo: "Todos os dias" },
  { id: "pares", rotulo: "Só dias pares" },
  { id: "impares", rotulo: "Só dias ímpares" },
];

function diasNoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
}

export default function ProgramarContrato({
  contratos,
  aoMudarContratos,
  clientes,
  pastaBase,
  podeEscrever,
}: {
  contratos: Contrato[];
  aoMudarContratos: (novos: Contrato[]) => void;
  clientes: Cliente[];
  pastaBase: string;
  podeEscrever: boolean;
}) {
  const [contratoId, setContratoId] = useState<string>(contratos[0]?.id ?? "");
  // Os contratos chegam de forma assíncrona (pasta base): se o id
  // guardado já não existir (ou ainda não houver nenhum), cai-se
  // para o primeiro contrato da lista.
  const contratoIdEfetivo = contratos.some((c) => c.id === contratoId)
    ? contratoId
    : (contratos[0]?.id ?? "");
  const contrato = contratos.find((c) => c.id === contratoIdEfetivo) ?? null;

  // ── Nova programação (formulário) ──────────────────────────────────
  const [dataInicio, setDataInicio] = useState(hojeISO());
  const [dataFim, setDataFim] = useState(hojeISO());
  const [lancar, setLancar] = useState(2);
  const [paridade, setParidade] = useState<Paridade>("todos");
  const [diasSemana, setDiasSemana] = useState<boolean[]>([true, true, true, true, true, true, true]);
  const [horarios, setHorarios] = useState<string[]>(["07:00", "12:30"]);
  const [novoHorario, setNovoHorario] = useState("18:00");
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // ── Calendário (mês em vista) ──────────────────────────────────────
  const hoje = hojeISO();
  const [mesVista, setMesVista] = useState<{ ano: number; mes: number }>(() => ({
    ano: Number(hoje.slice(0, 4)),
    mes: Number(hoje.slice(5, 7)) - 1,
  }));

  // ── Mapa do dia ────────────────────────────────────────────────────
  const [dataMapa, setDataMapa] = useState(hojeISO());
  const [mensagemMapa, setMensagemMapa] = useState<string | null>(null);
  const [erroMapa, setErroMapa] = useState<string | null>(null);

  const programadas = contrato ? insercoesProgramadas(contrato) : 0;
  const nomeCliente = (clienteId: string) =>
    clientes.find((c) => c.id === clienteId)?.nome ?? clienteId;

  /** A programação em rascunho, para a pré-visualização no calendário. */
  const rascunho: ProgramacaoContrato | null = useMemo(() => {
    if (dataInicio === "" || dataFim === "" || dataFim < dataInicio) return null;
    return {
      data_inicio: dataInicio,
      data_fim: dataFim,
      insercoes_por_dia: lancar,
      dias_semana: diasSemana,
      paridade,
      horarios,
    };
  }, [dataInicio, dataFim, lancar, diasSemana, paridade, horarios]);

  const insercoesDia = useMemo(
    () => gerarMapaDia(dataMapa, contratos),
    [dataMapa, contratos],
  );
  const textoMapaDia = useMemo(
    () => formatarMapaDia(dataMapa, insercoesDia),
    [dataMapa, insercoesDia],
  );

  function clicarDia(diaISO: string) {
    // Primeiro clique = início do período; segundo clique (dia
    // posterior) = fim; um dia anterior recomeça o período.
    if (dataInicio === "" || diaISO < dataInicio || (dataInicio === dataFim && diaISO <= dataFim)) {
      setDataInicio(diaISO);
      setDataFim(diaISO);
      return;
    }
    setDataFim(diaISO);
  }

  function alternarDiaSemana(indice: number) {
    setDiasSemana(diasSemana.map((d, i) => (i === indice ? !d : d)));
  }

  function adicionarHorario() {
    const h = novoHorario.trim();
    if (!/^\d{2}:\d{2}$/.test(h)) {
      setErro(`O horário ${JSON.stringify(h)} é inválido: use o formato HH:MM (ex.: 07:00).`);
      return;
    }
    if (horarios.includes(h)) {
      setErro(`O horário ${h} já está na lista.`);
      return;
    }
    setHorarios([...horarios, h].sort());
    setErro(null);
  }

  function programar() {
    if (!podeEscrever) {
      setErro("Sem sessão de Operador ou Admin: inicie sessão para programar contratos.");
      return;
    }
    if (!contrato) {
      setErro("Escolha primeiro um contrato.");
      return;
    }
    const { programacao, erro: erroValidacao } = validarProgramacao(
      {
        data_inicio: dataInicio,
        data_fim: dataFim,
        insercoes_por_dia: lancar,
        dias_semana: diasSemana,
        paridade,
        horarios,
      },
      contrato,
    );
    if (erroValidacao || !programacao) {
      setErro(erroValidacao ?? "Programação inválida.");
      return;
    }
    const novos = contratos.map((c) =>
      c.id === contrato.id ? { ...c, programacao: [...c.programacao, programacao] } : c,
    );
    aoMudarContratos(novos);
    setMensagem(
      `Programado: ${programacao.insercoes_por_dia} inserção(ões) por dia, de ${programacao.data_inicio} a ${programacao.data_fim} (${programacao.horarios.join(", ")}).`,
    );
    setErro(null);
  }

  function removerProgramacao(indice: number) {
    if (!podeEscrever) {
      setErro("Sem sessão de Operador ou Admin: inicie sessão para remover programação.");
      return;
    }
    if (!contrato) return;
    const novos = contratos.map((c) =>
      c.id === contrato.id
        ? { ...c, programacao: c.programacao.filter((_, i) => i !== indice) }
        : c,
    );
    aoMudarContratos(novos);
    setMensagem("Programação removida.");
    setErro(null);
  }

  async function guardarMapaDia() {
    setMensagemMapa(null);
    setErroMapa(null);
    if (!podeEscrever) {
      setErroMapa("Sem sessão de Operador ou Admin: inicie sessão para guardar o mapa do dia.");
      return;
    }
    if (!estaNoTauri() || pastaBase.trim() === "") {
      setErroMapa(
        "Sem pasta base (ou fora do Tauri): o texto dos comerciais está no quadro abaixo — copie as linhas para o mapa do dia em Mapas/, mantendo a ordem por hora.",
      );
      return;
    }
    const base = pastaBase.replace(/[/\\]+$/, "");
    const separador = base.includes("\\") ? "\\" : "/";
    try {
      // O mapa que se guarda é o do backend (canónico, a partir dos
      // contratos em disco) — com os comerciais fundidos no mapa do
      // dia principal (C7). A pré-visualização mostra SÓ os
      // comerciais: compara-se com `texto_comercial` do backend
      // (não com o mapa fundido). Se os dois diferirem, os
      // contratos em disco não estão actualizados (a última
      // gravação pode ter falhado): aborta-se em vez de guardar um
      // mapa que o operador não viu.
      const gerado = await gerarMapaDiaBackend(dataMapa, pastaBase);
      if (gerado.textoComercial !== textoMapaDia) {
        setErroMapa(
          "Os comerciais gerados pelo backend diferem da pré-visualização — os contratos em disco podem não estar actualizados. Volte à aba Contratos, confirme que está tudo guardado e tente outra vez.",
        );
        return;
      }
      const caminho = `${base}${separador}Mapas${separador}${gerado.ficheiro}`;
      if (await existeFicheiro(caminho)) {
        const confirmar = window.confirm(
          `O ficheiro ${gerado.ficheiro} já existe. Quer escrever por cima com o mapa do dia actualizado (com os comerciais programados fundidos)?`,
        );
        if (!confirmar) return;
      }
      await escreverMapa(caminho, gerado.texto, pastaBase);
      setMensagemMapa(
        gerado.fundidoNoPrincipal
          ? `Mapa do dia guardado em Mapas/${gerado.ficheiro} (${gerado.insercoes} inserção(ões), ${gerado.jaPresentes} já estavam no mapa). Os comerciais foram fundidos no mapa do dia — o Play It! lê esse ficheiro como mapa do dia.`
          : `Mapa do dia guardado em Mapas/${gerado.ficheiro} (${gerado.insercoes} inserção(ões)). Não havia mapa principal para o dia, por isso o mapa do dia é só os comerciais — o Play It! lê esse ficheiro como mapa do dia.`,
      );
    } catch (e) {
      setErroMapa(
        `Não foi possível guardar o mapa do dia: ${String(e)} — verifique se a pasta Mapas existe na pasta base da rádio e volte a tentar.`,
      );
    }
  }

  // ── Grelha do calendário ───────────────────────────────────────────
  const { ano, mes } = mesVista;
  const primeiroDiaSemana = new Date(Date.UTC(ano, mes, 1)).getUTCDay();
  const totalDias = diasNoMes(ano, mes);
  const celulas: Array<string | null> = [];
  for (let i = 0; i < primeiroDiaSemana; i++) celulas.push(null);
  for (let d = 1; d <= totalDias; d++) {
    celulas.push(`${ano}-${String(mes + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }

  function mudarMes(delta: number) {
    let novoMes = mes + delta;
    let novoAno = ano;
    if (novoMes < 0) {
      novoMes = 11;
      novoAno -= 1;
    } else if (novoMes > 11) {
      novoMes = 0;
      novoAno += 1;
    }
    setMesVista({ ano: novoAno, mes: novoMes });
  }

  return (
    <section>
      <h2>Programar contrato</h2>
      <p>
        Calendário de programação do contrato: escolha o período no calendário (ou nas datas),
        o nº de inserções por dia ("Lançar"), os dias pares/ímpares, os dias da semana e os
        horários — e o mapa do dia gera-se a partir daqui.
      </p>
      {contratos.length === 0 && (
        <p className="aviso">
          Ainda não há contratos: crie primeiro um contrato na aba "Contratos".
        </p>
      )}
      {!podeEscrever && (
        <p className="aviso">
          A funcionar como Visitante (só leitura): inicie sessão como Operador ou Admin para
          programar contratos e guardar o mapa do dia.
        </p>
      )}
      {erro && <p className="problema">{erro}</p>}
      {mensagem && <p className="problema ok">{mensagem}</p>}

      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        Contrato
        <select
          value={contratoIdEfetivo}
          onChange={(e) => {
            setContratoId(e.target.value);
            setMensagem(null);
            setErro(null);
          }}
          disabled={contratos.length === 0}
          style={{ flex: 1 }}
        >
          {contratos.map((c) => (
            <option key={c.id} value={c.id}>
              {c.id} — {c.titulo} ({nomeCliente(c.cliente_id)})
            </option>
          ))}
        </select>
      </label>
      {contrato && (
        <p className="dica">
          Validade: {contrato.valido_de} a {contrato.valido_ate} · Inserções programadas:{" "}
          {programadas} de {contrato.total_insercoes} contratadas
          {programadas > contrato.total_insercoes
            ? " — atenção: já programou mais do que o contratado."
            : ""}
        </p>
      )}

      {contrato && contrato.programacao.length > 0 && (
        <table className="tabela">
          <thead>
            <tr>
              <th>Período</th>
              <th>Por dia</th>
              <th>Dias da semana</th>
              <th>Paridade</th>
              <th>Horários</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {contrato.programacao.map((p, i) => (
              <tr key={i}>
                <td>
                  {p.data_inicio} a {p.data_fim}
                </td>
                <td>{p.insercoes_por_dia}</td>
                <td>
                  {p.dias_semana
                    .map((marcado, d) => (marcado ? DIAS_SEMANA_CURTO[d] : null))
                    .filter(Boolean)
                    .join(", ")}
                </td>
                <td>{ROTULO_PARIDADE.find((r) => r.id === p.paridade)?.rotulo ?? p.paridade}</td>
                <td>{p.horarios.join(", ")}</td>
                <td>
                  <button className="botao-mini" onClick={() => removerProgramacao(i)} disabled={!podeEscrever}>
                    Remover
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="formulario" style={{ marginTop: 16 }}>
        <h3>Nova programação</h3>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button className="botao-mini" onClick={() => mudarMes(-1)}>‹ mês anterior</button>
          <strong>
            {MESES[mes]} de {ano}
          </strong>
          <button className="botao-mini" onClick={() => mudarMes(1)}>mês seguinte ›</button>
          <span className="dica">
            Clique num dia para o início do período e noutro dia (posterior) para o fim. Os dias
            com fundo carregado são os dias em que o comercial vai ao ar com os filtros actuais.
          </span>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(7, 1fr)",
            gap: 2,
            marginTop: 8,
            maxWidth: 560,
          }}
        >
          {DIAS_SEMANA_CURTO.map((d) => (
            <div key={d} style={{ textAlign: "center", fontWeight: "bold", fontSize: 12 }}>
              {d}
            </div>
          ))}
          {celulas.map((diaISO, i) => {
            if (diaISO === null) return <div key={`vazio-${i}`} />;
            const noPeriodo = dataInicio !== "" && dataFim !== "" && diaISO >= dataInicio && diaISO <= dataFim;
            const coberto = rascunho !== null && programacaoCobreData(rascunho, diaISO);
            const ehHoje = diaISO === hoje;
            return (
              <button
                key={diaISO}
                onClick={() => clicarDia(diaISO)}
                disabled={!podeEscrever}
                title={diaISO}
                style={{
                  padding: "6px 0",
                  textAlign: "center",
                  cursor: "pointer",
                  border: ehHoje ? "2px solid var(--hatch-widget-accent)" : "1px solid var(--hatch-widget-border)",
                  background: coberto
                    ? "var(--hatch-widget-accent)"
                    : noPeriodo
                      ? "var(--hatch-widget-surface-muted)"
                      : "var(--hatch-widget-surface)",
                  color: coberto ? "var(--hatch-widget-on-accent)" : "var(--hatch-widget-text)",
                  borderRadius: 4,
                }}
              >
                {Number(diaISO.slice(8, 10))}
              </button>
            );
          })}
        </div>
        <p className="dica">
          Sábado, 12/12/2026, por exemplo: se só "Seg–Sex" estiver marcado, o sábado não fica com
          fundo carregado — não há inserção nesse dia.
        </p>

        <label>
          Início do período
          <input
            type="date"
            value={dataInicio}
            onChange={(e) => {
              setDataInicio(e.target.value);
              if (dataFim !== "" && e.target.value > dataFim) setDataFim(e.target.value);
            }}
            disabled={!podeEscrever}
          />
        </label>
        <label>
          Fim do período
          <input
            type="date"
            value={dataFim}
            onChange={(e) => setDataFim(e.target.value)}
            disabled={!podeEscrever}
          />
        </label>
        <label>
          Lançar (inserções por dia)
          <input
            type="number"
            min={1}
            value={lancar}
            onChange={(e) => setLancar(Math.max(1, Number(e.target.value) || 1))}
            disabled={!podeEscrever}
          />
        </label>
        <label>
          Paridade dos dias
          <select value={paridade} onChange={(e) => setParidade(e.target.value as Paridade)} disabled={!podeEscrever}>
            {ROTULO_PARIDADE.map((r) => (
              <option key={r.id} value={r.id}>
                {r.rotulo}
              </option>
            ))}
          </select>
        </label>
        <fieldset style={{ border: "1px solid var(--hatch-widget-border)", borderRadius: 4 }}>
          <legend>Dias da semana</legend>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            {DIAS_SEMANA_CURTO.map((rotulo, i) => (
              <label key={rotulo} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={diasSemana[i]}
                  onChange={() => alternarDiaSemana(i)}
                  disabled={!podeEscrever}
                />
                {rotulo}
              </label>
            ))}
          </div>
        </fieldset>
        <label>
          Horários ({horarios.length} de {lancar} escolhidos — têm de ser iguais ao "Lançar")
          <span style={{ display: "flex", gap: 8, marginTop: 4 }}>
            <input
              type="time"
              value={novoHorario}
              onChange={(e) => setNovoHorario(e.target.value)}
              disabled={!podeEscrever}
            />
            <button className="botao-mini" onClick={adicionarHorario} disabled={!podeEscrever}>
              Adicionar horário
            </button>
          </span>
        </label>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {horarios.map((h) => (
            <span
              key={h}
              className="codigo"
              style={{ padding: "2px 6px", border: "1px solid var(--hatch-widget-border)", borderRadius: 4 }}
            >
              {h}{" "}
              <button
                onClick={() => setHorarios(horarios.filter((x) => x !== h))}
                disabled={!podeEscrever}
                title={`Remover ${h}`}
                style={{ border: "none", background: "none", cursor: "pointer", color: "inherit" }}
              >
                ×
              </button>
            </span>
          ))}
          {horarios.length === 0 && <span className="dica">Nenhum horário escolhido.</span>}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="botao" onClick={programar} disabled={!podeEscrever || !contrato}>
            Programar
          </button>
        </div>
      </div>

      <div className="formulario" style={{ marginTop: 16 }}>
        <h3>Mapa do dia</h3>
        <p>
          Gera o mapa do dia a partir de <strong>todos</strong> os contratos
          programados — não só do contrato seleccionado acima — e
          funde os comerciais no mapa do dia principal (C7).
        </p>
        <label>
          Data do mapa
          <input type="date" value={dataMapa} onChange={(e) => setDataMapa(e.target.value)} />
        </label>
        {erroMapa && <p className="problema">{erroMapa}</p>}
        {mensagemMapa && <p className="problema ok">{mensagemMapa}</p>}
        <label>
          Pré-visualização dos comerciais do dia ({insercoesDia.length} inserção(ões))
          <textarea
            value={textoMapaDia}
            readOnly
            rows={Math.max(4, insercoesDia.length + 1)}
            style={{ width: "100%", fontFamily: "monospace" }}
          />
        </label>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="botao" onClick={guardarMapaDia} disabled={!podeEscrever}>
            Guardar mapa do dia
          </button>
        </div>
        <p className="dica">
          "Guardar mapa do dia" funde os comerciais programados no
          mapa do dia principal: se já houver um mapa para o dia em{" "}
          <span className="codigo">Mapas/</span>, os comerciais
          entram nele nos horários programados (o resto da
          programação fica); se não houver, o mapa do dia é só os
          comerciais. Guardar duas vezes não duplica. Contratos fora
          da validade (ou sem programação nesse dia) não geram nada —
          um dia sem inserções guarda o mapa principal sem alterações
          (ou só o cabeçalho, sem mapa principal).
        </p>
      </div>
    </section>
  );
}
