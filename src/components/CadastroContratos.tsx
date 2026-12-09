import { useEffect, useState } from "react";
import {
  contratoVazio,
  insercoesProgramadas,
  validarContrato,
  validarIdContrato,
  type Cliente,
  type Contrato,
} from "../lib/comercial";
import {
  estaNoTauri,
  listarFicheirosRegistados,
  type FicheiroRegistado,
} from "../lib/api";

/**
 * Cadastro de Contratos (OPEC mínimo, P0-11, §3.2 C2).
 *
 * Campos: título, ID, categoria, início/fim da validade, agente,
 * agência, ramo de actividade e total de inserções contratadas. O
 * cadastro vive em `contratos.json` na pasta base (a persistência é
 * feita no `App.tsx`, como as pastas); aqui só se edita a lista em
 * memória.
 *
 * O ID do contrato é o código que vai para o mapa do dia — e o
 * código do(s) spot(s) registado(s) em `registos.json`: um contrato
 * com ID `"55"` usa os spots registados com o código `"55"` (o
 * resolvedor sorteia entre eles — o rodízio de comerciais). A tela
 * avisa quando ainda não há nenhum spot registado com esse código.
 *
 * Regra de integridade: um contrato só pode ser removido depois de
 * removida toda a sua programação (na tela "Programar contrato").
 */

export default function CadastroContratos({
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
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null);
  const [form, setForm] = useState<Omit<Contrato, "programacao">>(
    contratoVazio(clientes[0]?.id ?? ""),
  );
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ficheiros, setFicheiros] = useState<FicheiroRegistado[]>([]);

  const selecionado = contratos.find((c) => c.id === selecionadoId) ?? null;
  const aEditar = selecionado !== null;

  // Spots registados (registos.json): para avisar quando o ID do
  // contrato ainda não tem nenhum spot registado com esse código.
  useEffect(() => {
    if (!estaNoTauri() || pastaBase.trim() === "") return;
    listarFicheirosRegistados(pastaBase)
      .then(setFicheiros)
      .catch(() => setFicheiros([]));
  }, [pastaBase]);

  const nomeCliente = (clienteId: string) =>
    clientes.find((c) => c.id === clienteId)?.nome ?? clienteId;

  function comecarNovo() {
    setSelecionadoId(null);
    setForm(contratoVazio(clientes[0]?.id ?? ""));
    setMensagem(null);
    setErro(null);
  }

  function comecarEdicao(contrato: Contrato) {
    setSelecionadoId(contrato.id);
    const { programacao: _programacao, ...resto } = contrato;
    setForm(resto);
    setMensagem(null);
    setErro(null);
  }

  function guardar() {
    if (!podeEscrever) {
      setErro("Sem sessão de Operador ou Admin: inicie sessão para criar ou editar contratos.");
      return;
    }
    const erroValidacao = validarContrato(form, contratos, aEditar ? selecionado?.id : undefined);
    if (erroValidacao) {
      setErro(erroValidacao);
      return;
    }
    const { id } = validarIdContrato(form.id);
    const normalizado: Omit<Contrato, "programacao"> = {
      ...form,
      id: id ?? form.id.trim().toUpperCase(),
      titulo: form.titulo.trim(),
    };
    if (aEditar && selecionado) {
      // A edição preserva a programação existente (só a tela
      // "Programar contrato" a altera).
      const novos = contratos.map((c) =>
        c.id === selecionado.id ? { ...c, ...normalizado } : c,
      );
      aoMudarContratos(novos);
      setMensagem(`Contrato "${normalizado.titulo}" (${normalizado.id}) guardado.`);
    } else {
      aoMudarContratos([...contratos, { ...normalizado, programacao: [] }]);
      setSelecionadoId(normalizado.id);
      setMensagem(`Contrato "${normalizado.titulo}" (${normalizado.id}) criado.`);
    }
    setErro(null);
  }

  function remover(contrato: Contrato) {
    if (!podeEscrever) {
      setErro("Sem sessão de Operador ou Admin: inicie sessão para remover contratos.");
      return;
    }
    if (contrato.programacao.length > 0) {
      setErro(
        `O contrato "${contrato.titulo}" (${contrato.id}) não pode ser removido: ainda tem ${contrato.programacao.length} programação(ões). Remova primeiro a programação do contrato (na tela "Programar contrato") e volte a tentar.`,
      );
      return;
    }
    aoMudarContratos(contratos.filter((c) => c.id !== contrato.id));
    if (selecionadoId === contrato.id) comecarNovo();
    setMensagem(`Contrato "${contrato.titulo}" (${contrato.id}) removido.`);
    setErro(null);
  }

  /** Aviso quando o ID ainda não tem spot registado com esse código. */
  function avisoSpot(id: string): string | null {
    if (id.trim() === "") return null;
    const { id: normalizado } = validarIdContrato(id);
    if (!normalizado) return null;
    const temSpot = ficheiros.some(
      (f) => f.tipo === "comercial" && f.codigo != null && f.codigo.toUpperCase() === normalizado,
    );
    if (temSpot) return null;
    return `Ainda não há nenhum spot registado com o código ${normalizado} (registos.json): registe o spot no Gestor do Play It! (ou no Registrar) com esse código, senão o mapa do dia vai ter um código sem áudio.`;
  }

  return (
    <section>
      <h2>Cadastro de contratos</h2>
      <p>
        Contratos do módulo comercial (OPEC): cada contrato pertence a um cliente e tem um ID —
        que é o código que vai para o mapa do dia. O cadastro guarda-se em{" "}
        <span className="codigo">contratos.json</span> na pasta base da rádio.
      </p>
      {clientes.length === 0 && (
        <p className="aviso">
          Ainda não há clientes: crie primeiro um cliente na aba "Clientes" — um contrato tem de
          pertencer a um cliente.
        </p>
      )}
      {!podeEscrever && (
        <p className="aviso">
          A funcionar como Visitante (só leitura): inicie sessão como Operador ou Admin para
          criar, editar ou remover contratos.
        </p>
      )}
      {erro && <p className="problema">{erro}</p>}
      {mensagem && <p className="problema ok">{mensagem}</p>}

      <table className="tabela">
        <thead>
          <tr>
            <th>ID (código do mapa)</th>
            <th>Título</th>
            <th>Cliente</th>
            <th>Validade</th>
            <th>Inserções (programadas / contratadas)</th>
            <th>Ações</th>
          </tr>
        </thead>
        <tbody>
          {contratos.length === 0 && (
            <tr>
              <td colSpan={6}>Ainda não há contratos — crie o primeiro no formulário abaixo.</td>
            </tr>
          )}
          {contratos.map((c) => (
            <tr
              key={c.id}
              style={selecionadoId === c.id ? { background: "var(--hatch-widget-surface-muted)" } : undefined}
            >
              <td><span className="codigo">{c.id}</span></td>
              <td>{c.titulo}</td>
              <td>{nomeCliente(c.cliente_id)}</td>
              <td>
                {c.valido_de} a {c.valido_ate}
              </td>
              <td>
                {insercoesProgramadas(c)} / {c.total_insercoes}
              </td>
              <td>
                <button className="botao-mini" onClick={() => comecarEdicao(c)} disabled={!podeEscrever}>
                  Editar
                </button>{" "}
                <button className="botao-mini" onClick={() => remover(c)} disabled={!podeEscrever}>
                  Remover
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="formulario" style={{ marginTop: 16 }}>
        <h3>{aEditar ? `Editar contrato ${selecionado?.id ?? ""}` : "Contrato novo"}</h3>
        <label>
          Cliente *
          <select
            value={form.cliente_id}
            onChange={(e) => setForm({ ...form, cliente_id: e.target.value })}
            disabled={!podeEscrever || clientes.length === 0}
          >
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
        </label>
        <label>
          Título do contrato *
          <input
            value={form.titulo}
            onChange={(e) => setForm({ ...form, titulo: e.target.value })}
            placeholder="ex.: Padaria do Zé — campanha de dezembro"
            disabled={!podeEscrever}
          />
        </label>
        <label>
          ID (código que vai para o mapa) *
          <input
            value={form.id}
            onChange={(e) => setForm({ ...form, id: e.target.value })}
            placeholder="ex.: 55"
            disabled={!podeEscrever || aEditar}
          />
        </label>
        {aEditar ? (
          <p className="dica">O ID não se edita: é o código do mapa e dos spots registados.</p>
        ) : (
          <p className="dica">
            Letras A–Z e dígitos 0–9, máx. 10 caracteres (ex.:{" "}
            <span className="codigo">55</span>). Tem de ser igual ao código do spot registado em{" "}
            <span className="codigo">registos.json</span> — é esse código que o Play It! resolve
            para o áudio. {avisoSpot(form.id) ?? "Com o spot já registado, o mapa do dia toca-o."}
          </p>
        )}
        <label>
          Categoria
          <input
            value={form.categoria}
            onChange={(e) => setForm({ ...form, categoria: e.target.value })}
            placeholder="ex.: Comércio, Serviços…"
            disabled={!podeEscrever}
          />
        </label>
        <label>
          Início da validade *
          <input
            type="date"
            value={form.valido_de}
            onChange={(e) => setForm({ ...form, valido_de: e.target.value })}
            disabled={!podeEscrever}
          />
        </label>
        <label>
          Fim da validade *
          <input
            type="date"
            value={form.valido_ate}
            onChange={(e) => setForm({ ...form, valido_ate: e.target.value })}
            disabled={!podeEscrever}
          />
        </label>
        <label>
          Agente (quem vendeu)
          <input
            value={form.agente}
            onChange={(e) => setForm({ ...form, agente: e.target.value })}
            disabled={!podeEscrever}
          />
        </label>
        <label>
          Agência
          <input
            value={form.agencia}
            onChange={(e) => setForm({ ...form, agencia: e.target.value })}
            disabled={!podeEscrever}
          />
        </label>
        <label>
          Ramo de actividade
          <input
            value={form.ramo}
            onChange={(e) => setForm({ ...form, ramo: e.target.value })}
            placeholder="ex.: Supermercado"
            disabled={!podeEscrever}
          />
        </label>
        <label>
          Total de inserções contratadas *
          <input
            type="number"
            min={1}
            value={form.total_insercoes}
            onChange={(e) => setForm({ ...form, total_insercoes: Number(e.target.value) })}
            disabled={!podeEscrever}
          />
        </label>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="botao" onClick={guardar} disabled={!podeEscrever || clientes.length === 0}>
            {aEditar ? "Guardar alterações" : "Criar contrato"}
          </button>
          {aEditar && (
            <button className="botao" onClick={comecarNovo}>
              Cancelar edição
            </button>
          )}
        </div>
        <p className="dica">
          * obrigatório. A programação do contrato (dias e horários) faz-se na aba "Programar
          contrato". Um contrato só pode ser removido depois de removida toda a sua programação.
        </p>
      </div>
    </section>
  );
}
