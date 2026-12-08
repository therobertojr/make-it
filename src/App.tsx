import { useState } from "react";
import EditorGrade from "./components/EditorGrade";
import EditorMapa from "./components/EditorMapa";
import CadastroPastas, { PASTAS_EXEMPLO } from "./components/CadastroPastas";
import Validacao from "./components/Validacao";
import type { BlocoGrade, PastaRegistada } from "./lib/txt";
import { estaNoTauri } from "./lib/api";

type Aba = "grade" | "mapa" | "pastas" | "validacao";

const ABAS: Array<{ id: Aba; rotulo: string }> = [
  { id: "grade", rotulo: "Grade musical" },
  { id: "mapa", rotulo: "Mapa comercial" },
  { id: "pastas", rotulo: "Cadastro de pastas" },
  { id: "validacao", rotulo: "Validação" },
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

  return (
    <div className="app">
      <header className="cabecalho">
        <h1>Make It! — Grade musical e mapa comercial</h1>
        <p>Editor dos ficheiros .txt que o Play It! lê. Opcional — o Bloco de Notas faz o mesmo.</p>
      </header>

      <nav className="abas" aria-label="Secções do Make It!">
        {ABAS.map(({ id, rotulo }) => (
          <button key={id} className={aba === id ? "ativa" : ""} onClick={() => setAba(id)}>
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
        {aba === "pastas" && <CadastroPastas pastas={pastas} aoMudarPastas={setPastas} />}
        {aba === "validacao" && <Validacao textoMapa={textoMapa} blocos={blocos} pastas={pastas} />}
      </main>

      <footer className="rodape">
        Make It! 0.1.0 (scaffold) — offline, sem conta, sem nuvem. O ficheiro .txt é o contrato; esta app é só o editor.
      </footer>
    </div>
  );
}
