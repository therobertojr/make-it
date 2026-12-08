import { useMemo, useState } from "react";
import {
  DIAS_SEMANA,
  NOME_DIA,
  REGRAS_BLOCO,
  encontrarBuracos,
  encontrarSobreposicoes,
  gerarGradeTxt,
  type BlocoGrade,
  type DiaSemana,
  type RegraBloco,
} from "../lib/txt";
import { validarGrade } from "../lib/api";
import Icone from "./Icone";

interface Propriedades {
  blocos: BlocoGrade[];
  aoMudarBlocos: (blocos: BlocoGrade[]) => void;
  pastas: string[]; // códigos curtos das pastas registadas, ex.: MUS_FM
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
 * TODO (persistência): hoje os blocos vivem só em memória enquanto a
 * app está aberta. Falta gravar a grade semanal em
 * `Grades/Semanal/<dia>.txt` (via `escrever_mapa`) e/ou em SQLite.
 * Ver README.md § "O que ficou como esqueleto / TODO".
 */
export default function EditorGrade({ blocos, aoMudarBlocos, pastas }: Propriedades) {
  const [dia, setDia] = useState<DiaSemana>("seg");
  const [inicio, setInicio] = useState("06:00");
  const [fim, setFim] = useState("09:00");
  const [pasta, setPasta] = useState(pastas[0] ?? "MUS_FM");
  const [regra, setRegra] = useState<RegraBloco>("sem_repetir_artista_1h");
  const [metasTexto, setMetasTexto] = useState("sertanejo:40, pop:30, mpb:30");
  const [avisosCore, setAvisosCore] = useState<string[]>([]);
  const [erroCore, setErroCore] = useState<string | null>(null);

  const blocosDoDia = useMemo(
    () => blocos.filter((b) => b.dia === dia).sort((a, b) => a.inicio.localeCompare(b.inicio)),
    [blocos, dia],
  );
  const buracos = useMemo(() => encontrarBuracos(blocosDoDia), [blocosDoDia]);
  const sobreposicoes = useMemo(() => encontrarSobreposicoes(blocosDoDia), [blocosDoDia]);
  const textoGerado = useMemo(() => gerarGradeTxt(dia, blocos), [dia, blocos]);

  function adicionarBloco() {
    if (!inicio || !fim || inicio >= fim) {
      alert("Escolha um intervalo válido: o início tem de ser anterior ao fim (ex.: 06:00–09:00).");
      return;
    }
    const metas = lerMetas(metasTexto);
    const soma = Object.values(metas).reduce((acc, valor) => acc + valor, 0);
    if (Object.keys(metas).length > 0 && soma !== 100) {
      alert(`As metas por estilo somam ${soma}%. Ajuste para somar 100% (ex.: sertanejo:40, pop:30, mpb:30).`);
      return;
    }
    aoMudarBlocos([
      ...blocos,
      { id: novoId(), dia, inicio, fim, pasta, regra, metas },
    ]);
  }

  function removerBloco(id: string) {
    aoMudarBlocos(blocos.filter((b) => b.id !== id));
  }

  async function validarComCore() {
    setErroCore(null);
    try {
      setAvisosCore(await validarGrade(textoGerado));
    } catch (erro) {
      setErroCore(`Não foi possível validar com o radio-core: ${String(erro)}`);
    }
  }

  return (
    <div>
      <div className="painel">
        <h2>Grade musical — {NOME_DIA[dia]}</h2>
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
            <tr><th>Horário</th><th>Pasta</th><th>Regra</th><th>Metas</th><th></th></tr>
          </thead>
          <tbody>
            {blocosDoDia.map((bloco) => (
              <tr key={bloco.id}>
                <td><span className="codigo">{bloco.inicio}–{bloco.fim}</span></td>
                <td><span className="codigo">{bloco.pasta}</span></td>
                <td><span className="codigo">{bloco.regra}</span></td>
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
        <h3>Pré-visualização do ficheiro ({dia}.txt)</h3>
        <pre className="saida">{textoGerado}</pre>
        <button onClick={validarComCore}><Icone nome="verificar" tamanho={18} />Validar com o radio-core</button>{" "}
        <button
          onClick={() => navigator.clipboard?.writeText(textoGerado).catch(() => alert("Não foi possível copiar. Selecione o texto e copie manualmente."))}
        >
          <Icone nome="copiar" tamanho={18} />Copiar .txt
        </button>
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
