import { useState } from "react";
import {
  clienteVazio,
  contratosDoCliente,
  proximoIdCliente,
  type Cliente,
  type ClienteNovo,
  type Contrato,
} from "../lib/comercial";

/**
 * Cadastro de Clientes (OPEC mínimo, P0-11, §3.2 C1).
 *
 * Os 15 campos do cadastro comercial: nome, local de cobrança,
 * razão social, contato, classe, endereço, telefones, fax, bairro,
 * e-mail, CEP, cidade, UF, CNPJ e inscrição estadual. O cadastro
 * vive em `clientes.json` na pasta base (a persistência é feita no
 * `App.tsx`, como as pastas); aqui só se edita a lista em memória.
 *
 * Regra de integridade: um cliente só pode ser removido depois de
 * removidos todos os seus contratos — a remoção é recusada com uma
 * mensagem clara enquanto houver contratos.
 */

const CAMPOS_TEXTO: Array<{ id: keyof ClienteNovo; rotulo: string; placeholder?: string }> = [
  { id: "local_cobranca", rotulo: "Local de cobrança" },
  { id: "razao_social", rotulo: "Razão social" },
  { id: "contato", rotulo: "Contato" },
  { id: "classe", rotulo: "Classe", placeholder: "ex.: Ouro, Prata…" },
  { id: "endereco", rotulo: "Endereço" },
  { id: "telefones", rotulo: "Telefones", placeholder: "(43) 99999-0001; (43) 3422-0002" },
  { id: "fax", rotulo: "Fax" },
  { id: "bairro", rotulo: "Bairro" },
  { id: "email", rotulo: "E-mail" },
  { id: "cep", rotulo: "CEP", placeholder: "86800-000" },
  { id: "cidade", rotulo: "Cidade" },
  { id: "uf", rotulo: "UF", placeholder: "PR" },
  { id: "cnpj", rotulo: "CNPJ" },
  { id: "inscricao_estadual", rotulo: "Inscrição estadual" },
];

export default function CadastroClientes({
  clientes,
  contratos,
  aoMudarClientes,
  podeEscrever,
}: {
  clientes: Cliente[];
  contratos: Contrato[];
  aoMudarClientes: (novos: Cliente[]) => void;
  podeEscrever: boolean;
}) {
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null);
  const [form, setForm] = useState<ClienteNovo>(clienteVazio());
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const selecionado = clientes.find((c) => c.id === selecionadoId) ?? null;
  const aEditar = selecionado !== null;

  function comecarNovo() {
    setSelecionadoId(null);
    setForm(clienteVazio());
    setMensagem(null);
    setErro(null);
  }

  function comecarEdicao(cliente: Cliente) {
    setSelecionadoId(cliente.id);
    const { id: _id, ...resto } = cliente;
    setForm(resto);
    setMensagem(null);
    setErro(null);
  }

  function guardar() {
    if (!podeEscrever) {
      setErro("Sem sessão de Operador ou Admin: inicie sessão para criar ou editar clientes.");
      return;
    }
    if (form.nome.trim() === "") {
      setErro("O nome do cliente não pode estar vazio.");
      return;
    }
    if (aEditar && selecionado) {
      const novos = clientes.map((c) =>
        c.id === selecionado.id ? { ...form, id: selecionado.id } : c,
      );
      aoMudarClientes(novos);
      setMensagem(`Cliente "${form.nome.trim()}" guardado.`);
    } else {
      const novo: Cliente = { ...form, nome: form.nome.trim(), id: proximoIdCliente(clientes) };
      aoMudarClientes([...clientes, novo]);
      setSelecionadoId(novo.id);
      setMensagem(`Cliente "${novo.nome}" criado (${novo.id}).`);
    }
    setErro(null);
  }

  function remover(cliente: Cliente) {
    if (!podeEscrever) {
      setErro("Sem sessão de Operador ou Admin: inicie sessão para remover clientes.");
      return;
    }
    const dosCliente = contratosDoCliente(contratos, cliente.id);
    if (dosCliente.length > 0) {
      setErro(
        `O cliente "${cliente.nome}" não pode ser removido: ainda tem ${dosCliente.length} contrato(s) (${dosCliente.map((c) => c.id).join(", ")}). Remova primeiro os contratos do cliente e volte a tentar.`,
      );
      return;
    }
    aoMudarClientes(clientes.filter((c) => c.id !== cliente.id));
    if (selecionadoId === cliente.id) comecarNovo();
    setMensagem(`Cliente "${cliente.nome}" removido.`);
    setErro(null);
  }

  return (
    <section>
      <h2>Cadastro de clientes</h2>
      <p>
        Clientes do módulo comercial (OPEC): cada contrato pertence a um cliente. O cadastro
        guarda-se em <span className="codigo">clientes.json</span> na pasta base da rádio.
      </p>
      {!podeEscrever && (
        <p className="aviso">
          A funcionar como Visitante (só leitura): inicie sessão como Operador ou Admin para
          criar, editar ou remover clientes.
        </p>
      )}
      {erro && <p className="problema">{erro}</p>}
      {mensagem && <p className="problema ok">{mensagem}</p>}

      <table className="tabela">
        <thead>
          <tr>
            <th>Nome</th>
            <th>Cidade / UF</th>
            <th>Contato</th>
            <th>Telefones</th>
            <th>Contratos</th>
            <th>Ações</th>
          </tr>
        </thead>
        <tbody>
          {clientes.length === 0 && (
            <tr>
              <td colSpan={6}>Ainda não há clientes — crie o primeiro no formulário abaixo.</td>
            </tr>
          )}
          {clientes.map((c) => {
            const n = contratosDoCliente(contratos, c.id).length;
            return (
              <tr key={c.id} style={selecionadoId === c.id ? { background: "var(--hatch-widget-surface-muted)" } : undefined}>
                <td>
                  {c.nome} <span className="codigo">{c.id}</span>
                </td>
                <td>
                  {c.cidade}
                  {c.cidade && c.uf ? " / " : ""}
                  {c.uf}
                </td>
                <td>{c.contato}</td>
                <td>{c.telefones}</td>
                <td>{n}</td>
                <td>
                  <button className="botao-mini" onClick={() => comecarEdicao(c)} disabled={!podeEscrever}>
                    Editar
                  </button>{" "}
                  <button className="botao-mini" onClick={() => remover(c)} disabled={!podeEscrever}>
                    Remover
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="formulario" style={{ marginTop: 16 }}>
        <h3>{aEditar ? `Editar cliente ${selecionado?.id ?? ""}` : "Cliente novo"}</h3>
        <label>
          Nome do cliente *
          <input
            value={form.nome}
            onChange={(e) => setForm({ ...form, nome: e.target.value })}
            placeholder="ex.: Padaria do Zé"
            disabled={!podeEscrever}
          />
        </label>
        {CAMPOS_TEXTO.map(({ id, rotulo, placeholder }) => (
          <label key={id}>
            {rotulo}
            <input
              value={form[id]}
              onChange={(e) => setForm({ ...form, [id]: e.target.value })}
              placeholder={placeholder}
              disabled={!podeEscrever}
            />
          </label>
        ))}
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="botao" onClick={guardar} disabled={!podeEscrever}>
            {aEditar ? "Guardar alterações" : "Criar cliente"}
          </button>
          {aEditar && (
            <button className="botao" onClick={comecarNovo}>
              Cancelar edição
            </button>
          )}
        </div>
        <p className="dica">
          * obrigatório. Os outros campos podem ficar vazios e ser preenchidos depois. Um cliente
          só pode ser removido depois de removidos todos os seus contratos.
        </p>
      </div>
    </section>
  );
}
