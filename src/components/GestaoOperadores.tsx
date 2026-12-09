import { useEffect, useState } from "react";
import {
  ativarOperador,
  criarOperador,
  desativarOperador,
  estaNoTauri,
  listarOperadores,
  reporSenhaOperador,
  ROTULO_NIVEL,
  type NivelOperador,
  type OperadorInfo,
} from "../lib/api";

/**
 * Gestão de Operadores — vista de administração (item 0.4, AU-C3).
 *
 * Só o Admin vê esta aba (a App não a mostra a outros níveis, e o
 * backend recusa os comandos sem sessão Admin). Criar, ativar,
 * desativar e repor a senha de operadores. A senha reposta é
 * temporária: o operador tem de trocá-la no próximo login.
 *
 * Regras do backend (radio-core): nome único, no máximo 64
 * caracteres; senha com no mínimo 4 caracteres; não é possível
 * desativar o último administrador ativo.
 */

export default function GestaoOperadores() {
  const [operadores, setOperadores] = useState<OperadorInfo[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [novoNome, setNovoNome] = useState("");
  const [novaSenha, setNovaSenha] = useState("");
  const [novoNivel, setNovoNivel] = useState<NivelOperador>("operador");
  const [reporNome, setReporNome] = useState<string | null>(null);
  const [reporSenha, setReporSenha] = useState("");

  async function carregar() {
    try {
      setOperadores(await listarOperadores());
      setErro(null);
    } catch (e) {
      setErro(`Não foi possível listar os operadores: ${String(e)}`);
    }
  }

  useEffect(() => {
    if (estaNoTauri()) void carregar();
  }, []);

  async function criar() {
    if (novoNome.trim() === "" || novaSenha === "") {
      setErro("Indique o nome e a senha do novo operador.");
      return;
    }
    setErro(null);
    setMensagem(null);
    try {
      const lista = await criarOperador(novoNome.trim(), novaSenha, novoNivel);
      setOperadores(lista);
      setMensagem(`Operador "${novoNome.trim()}" criado (${ROTULO_NIVEL[novoNivel]}).`);
      setNovoNome("");
      setNovaSenha("");
    } catch (e) {
      setErro(String(e));
    }
  }

  async function mudarAtivo(op: OperadorInfo) {
    setErro(null);
    setMensagem(null);
    try {
      const lista = op.ativo
        ? await desativarOperador(op.nome)
        : await ativarOperador(op.nome);
      setOperadores(lista);
      setMensagem(
        op.ativo
          ? `Operador "${op.nome}" desativado (já não consegue entrar).`
          : `Operador "${op.nome}" ativado.`,
      );
    } catch (e) {
      setErro(String(e));
    }
  }

  async function confirmarReposicaoSenha() {
    if (!reporNome) return;
    if (reporSenha.length < 4) {
      setErro("A senha nova tem de ter no mínimo 4 caracteres.");
      return;
    }
    setErro(null);
    setMensagem(null);
    try {
      await reporSenhaOperador(reporNome, reporSenha);
      setMensagem(
        `Senha de "${reporNome}" reposta (temporária — o operador tem de trocá-la no próximo login).`,
      );
      setReporNome(null);
      setReporSenha("");
      await carregar();
    } catch (e) {
      setErro(String(e));
    }
  }

  return (
    <section aria-label="Gestão de operadores">
      <h2>Operadores</h2>
      <p>
        Só o Admin gere operadores. Cada operador tem nome, senha (guardada só como hash) e nível:
        Admin (pode tudo), Operador (edita mapas e grades) ou Visitante (só leitura).
      </p>
      {erro && <p className="problema aviso">{erro}</p>}
      {mensagem && <p className="dica">{mensagem}</p>}

      <table>
        <thead>
          <tr>
            <th>Nome</th>
            <th>Nível</th>
            <th>Ativo</th>
            <th>Troca de senha pendente</th>
            <th>Ações</th>
          </tr>
        </thead>
        <tbody>
          {operadores.map((op) => (
            <tr key={op.nome}>
              <td>{op.nome}</td>
              <td>{ROTULO_NIVEL[op.nivel]}</td>
              <td>{op.ativo ? "Sim" : "Não"}</td>
              <td>{op.trocarSenha ? "Sim" : "Não"}</td>
              <td>
                <button onClick={() => void mudarAtivo(op)}>
                  {op.ativo ? "Desativar" : "Ativar"}
                </button>{" "}
                <button onClick={() => { setReporNome(op.nome); setReporSenha(""); }}>
                  Repor senha
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {reporNome && (
        <div className="troca-senha">
          <h3>Repor a senha de "{reporNome}"</h3>
          <p>A senha reposta é temporária: o operador tem de trocá-la no próximo login.</p>
          <label>
            Senha nova (temporária)
            <input
              type="password"
              value={reporSenha}
              onChange={(e) => setReporSenha(e.target.value)}
              autoComplete="new-password"
            />
          </label>{" "}
          <button className="primario" onClick={() => void confirmarReposicaoSenha()}>
            Repor a senha
          </button>{" "}
          <button onClick={() => setReporNome(null)}>Cancelar</button>
        </div>
      )}

      <h3>Criar operador</h3>
      <label>
        Nome
        <input value={novoNome} onChange={(e) => setNovoNome(e.target.value)} />
      </label>{" "}
      <label>
        Senha
        <input
          type="password"
          value={novaSenha}
          onChange={(e) => setNovaSenha(e.target.value)}
          autoComplete="new-password"
        />
      </label>{" "}
      <label>
        Nível
        <select value={novoNivel} onChange={(e) => setNovoNivel(e.target.value as NivelOperador)}>
          <option value="admin">Admin</option>
          <option value="operador">Operador</option>
          <option value="visitante">Visitante</option>
        </select>
      </label>{" "}
      <button className="primario" onClick={() => void criar()}>
        Criar operador
      </button>
    </section>
  );
}
