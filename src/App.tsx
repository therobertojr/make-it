import { useCallback, useEffect, useState } from "react";
import EditorGrade from "./components/EditorGrade";
import EditorMapa from "./components/EditorMapa";
import CadastroPastas, { PASTAS_EXEMPLO } from "./components/CadastroPastas";
import CadastroCodigos from "./components/CadastroCodigos";
import Validacao from "./components/Validacao";
import SeletorTema from "./components/SeletorTema";
import Icone, { type NomeIcone } from "./components/Icone";
import { aplicarTema, carregarTema, guardarTema, type CoresPersonalizadas, type Tema } from "./lib/tema";
import type { BlocoGrade, PastaRegistada } from "./lib/txt";
import { estaNoTauri, guardarPastas, listarPastas } from "./lib/api";

type Aba = "grade" | "mapa" | "pastas" | "codigos" | "validacao";

const ABAS: Array<{ id: Aba; rotulo: string; icone: NomeIcone }> = [
  { id: "grade", rotulo: "Grade musical", icone: "calendario" },
  { id: "mapa", rotulo: "Mapa comercial", icone: "lista" },
  { id: "pastas", rotulo: "Cadastro de pastas", icone: "pasta" },
  { id: "codigos", rotulo: "Cadastro de códigos", icone: "codigo" },
  { id: "validacao", rotulo: "Validação", icone: "validacao" },
];

/**
 * Make It! — editor de grade musical e mapa comercial de rádio.
 *
 * O Make It! é OPCIONAL (guia §5, requisito R5): o Play It! lê os
 * ficheiros `.txt` puros, e o operador pode montar tudo no Bloco de
 * Notas. Esta app é só um editor mais confortável do mesmo ficheiro.
 *
 * Estado da app (scaffold): grade, mapa e pastas vivem em memória
 * neste componente. A persistência definitiva (ficheiros `.txt` na
 * pasta Mapas/Grades + SQLite `radio.db` + `pastas.json`, guia §7)
 * é um TODO documentado no README.md.
 */
export default function App() {
  const [aba, setAba] = useState<Aba>("grade");
  const [tema, setTema] = useState<Tema>(() => carregarTema());

  // Aplicar o tema guardado (claro por omissão) e persistir cada mudança.
  useEffect(() => {
    aplicarTema(tema);
    guardarTema(tema);
  }, [tema]);

  const aoMudarTema = useCallback((novo: Tema, personalizado?: CoresPersonalizadas) => {
    setTema(novo);
    guardarTema(novo, personalizado);
  }, []);

  const [pastaBase, setPastaBase] = useState("");
  const [mensagemPastas, setMensagemPastas] = useState<string | null>(null);
  const [blocos, setBlocos] = useState<BlocoGrade[]>([
    {
      id: "bloco-exemplo-seg-manha",
      dia: "seg",
      inicio: "06:00",
      fim: "09:00",
      pasta: "MUS_FM",
      regra: "sem_repetir_artista_1h",
      metas: { sertanejo: 40, pop: 30, mpb: 30 },
    },
    {
      id: "bloco-exemplo-seg-meio",
      dia: "seg",
      inicio: "09:00",
      fim: "12:00",
      pasta: "MUS_FM",
      regra: "sorteio",
      metas: {},
    },
  ]);
  const [textoMapa, setTextoMapa] = useState("");
  const [pastas, setPastas] = useState<PastaRegistada[]>(PASTAS_EXEMPLO);

  // Com pasta base e Tauri, ler as pastas registadas (pastas.json).
  useEffect(() => {
    if (!estaNoTauri() || pastaBase.trim() === "") return;
    listarPastas(pastaBase)
      .then((lista) => setPastas(lista as PastaRegistada[]))
      .catch(() => {
        /* sem pastas.json: ficam as pastas padrão */
      });
  }, [pastaBase]);

  /** Guarda as pastas em `pastas.json` quando há backend. */
  const aoMudarPastas = useCallback(
    async (novas: PastaRegistada[]) => {
      setPastas(novas);
      if (!estaNoTauri() || pastaBase.trim() === "") return;
      try {
        await guardarPastas(pastaBase, novas);
        setMensagemPastas("Pastas guardadas em pastas.json.");
      } catch (e) {
        setMensagemPastas(`Não foi possível guardar pastas.json: ${String(e)}`);
      }
    },
    [pastaBase],
  );

  return (
    <div className="app">
      <header className="cabecalho">
        <div className="cabecalho-linha">
          <div className="cabecalho-titulo">
            <h1>Make It! — Grade musical e mapa comercial</h1>
            <p>Editor dos ficheiros .txt que o Play It! lê. Opcional — o Bloco de Notas faz o mesmo.</p>
          </div>
          <SeletorTema tema={tema} aoMudarTema={aoMudarTema} />
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
          Pasta base da rádio
          <input
            value={pastaBase}
            onChange={(e) => setPastaBase(e.target.value)}
            placeholder="~/Radio  (ex.: /home/operador/Radio)"
            style={{ flex: 1 }}
          />
        </label>
        {mensagemPastas && <p className="aviso">{mensagemPastas}</p>}
      </header>

      <nav className="abas" aria-label="Secções do Make It!">
        {ABAS.map(({ id, rotulo, icone }) => (
          <button key={id} className={aba === id ? "ativa" : ""} onClick={() => setAba(id)}>
            <Icone nome={icone} tamanho={18} />
            {rotulo}
          </button>
        ))}
      </nav>

      <main className="conteudo">
        {!estaNoTauri() && (
          <p className="problema aviso">
            A correr no navegador (sem Tauri): a edição e a pré-visualização funcionam, mas ler/gravar ficheiros
            e validar com o <span className="codigo">radio-core</span> só funcionam dentro da app Tauri
            (<span className="codigo">npm run dev</span>).
          </p>
        )}
        {aba === "grade" && (
          <EditorGrade
            blocos={blocos}
            aoMudarBlocos={setBlocos}
            pastas={pastas.map((p) => p.codigo)}
          />
        )}
        {aba === "mapa" && <EditorMapa texto={textoMapa} aoMudarTexto={setTextoMapa} />}
        {aba === "pastas" && <CadastroPastas pastas={pastas} aoMudarPastas={aoMudarPastas} />}
        {aba === "codigos" && <CadastroCodigos pastaBase={pastaBase} />}
        {aba === "validacao" && (
          <Validacao textoMapa={textoMapa} blocos={blocos} pastas={pastas} pastaBase={pastaBase} />
        )}
      </main>

      <footer className="rodape">
        Make It! 0.1.0 (scaffold) — offline, sem conta, sem nuvem. O ficheiro .txt é o contrato; esta app é só o editor.
      </footer>
    </div>
  );
}
