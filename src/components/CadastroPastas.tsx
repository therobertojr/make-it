import { useEffect, useState } from "react";
import type { PastaRegistada } from "../lib/txt";

interface Propriedades {
  pastas: PastaRegistada[];
  aoMudarPastas: (pastas: PastaRegistada[]) => void;
}

const CHAVE_ARMAZENAMENTO = "make-it:pastas";
const TIPOS = ["musica", "vinheta", "comercial", "trilha", "hora_certa", "temperatura", "texto"] as const;
type TipoPasta = (typeof TIPOS)[number];

const NOME_TIPO: Record<TipoPasta, string> = {
  musica: "Músicas",
  vinheta: "Vinhetas",
  comercial: "Comerciais",
  trilha: "Trilhas",
  hora_certa: "Hora certa",
  temperatura: "Temperatura",
  texto: "Textos ao vivo",
};

/** Exemplos iniciais — as pastas que o guia §7 usa no disco. */
export const PASTAS_EXEMPLO: PastaRegistada[] = [
  { codigo: "MUS_FM", nome: "Músicas FM", caminho: "C:\\Radio\\Musicas_FM", tipo: "musica" },
  { codigo: "VIN", nome: "Vinhetas", caminho: "C:\\Radio\\Vinhetas", tipo: "vinheta" },
  { codigo: "COM", nome: "Comerciais", caminho: "C:\\Radio\\Comerciais", tipo: "comercial" },
  { codigo: "TRI", nome: "Trilhas", caminho: "C:\\Radio\\Trilhas", tipo: "trilha" },
  { codigo: "HC", nome: "Hora certa", caminho: "C:\\Radio\\HoraCerta", tipo: "hora_certa" },
  { codigo: "TXT", nome: "Textos ao vivo", caminho: "C:\\Radio\\Textos", tipo: "texto" },
];

/**
 * CadastroPastas — registar uma pasta e dar-lhe um nome/código curto
 * (guia §5.2), igual ao "Registar pasta / Ligação" do Playlist Digital.
 *
 * O código curto é o que aparece na grade (`PASTA=MUS_FM`) e é a
 * chave que resolve código numérico → ficheiro no mapa comercial:
 * o comercial `55` é o ficheiro cujo nome começa por `0055` dentro
 * da pasta registada com o tipo "comercial".
 *
 * TODO (persistência): hoje as pastas são guardadas em
 * `localStorage` do WebView, para o scaffold funcionar sem backend.
 * O destino final, segundo o guia §7, é SQLite (`folders`) + um
 * `pastas.json` legível ao lado, partilhado com o Play It!. Quando o
 * `radio-core` expuser o registo de pastas, trocar o `localStorage`
 * por comandos Tauri. Ver README.md § "O que ficou como esqueleto / TODO".
 */
export default function CadastroPastas({ pastas, aoMudarPastas }: Propriedades) {
  const [codigo, setCodigo] = useState("");
  const [nome, setNome] = useState("");
  const [caminho, setCaminho] = useState("");
  const [tipo, setTipo] = useState<TipoPasta>("musica");
  const [erro, setErro] = useState<string | null>(null);

  // Carregar do armazenamento local na primeira abertura.
  useEffect(() => {
    try {
      const guardado = window.localStorage.getItem(CHAVE_ARMAZENAMENTO);
      if (guardado) {
        const lido = JSON.parse(guardado) as PastaRegistada[];
        if (Array.isArray(lido) && lido.length > 0) aoMudarPastas(lido);
      }
    } catch {
      // localStorage indisponível ou corrompido: manter os exemplos.
    }
    // Só na montagem — o `App` é dono da lista a partir daqui.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Guardar sempre que a lista muda.
  useEffect(() => {
    try {
      window.localStorage.setItem(CHAVE_ARMAZENAMENTO, JSON.stringify(pastas));
    } catch {
      // Sem armazenamento local: as pastas vivem só nesta sessão.
    }
  }, [pastas]);

  function registar() {
    setErro(null);
    const codigoLimpo = codigo.trim().toUpperCase();
    if (!/^[A-Z0-9_]{2,12}$/.test(codigoLimpo)) {
      setErro("O código curto tem de ter 2 a 12 caracteres: só letras, números e _ (ex.: MUS_FM, VIN, COM).");
      return;
    }
    if (pastas.some((p) => p.codigo === codigoLimpo)) {
      setErro(`Já existe uma pasta com o código ${codigoLimpo}. Escolha outro código curto.`);
      return;
    }
    if (!nome.trim() || !caminho.trim()) {
      setErro("Preencha o nome e o caminho da pasta.");
      return;
    }
    aoMudarPastas([...pastas, { codigo: codigoLimpo, nome: nome.trim(), caminho: caminho.trim(), tipo }]);
    setCodigo("");
    setNome("");
    setCaminho("");
  }

  function remover(codigoRemover: string) {
    aoMudarPastas(pastas.filter((p) => p.codigo !== codigoRemover));
  }

  return (
    <div>
      <div className="painel">
        <h2>Cadastro de pastas</h2>
        <p className="dica">
          Registe cada pasta do acervo uma vez e dê-lhe um código curto. É esse código que a grade usa
          (<span className="codigo">PASTA=MUS_FM</span>) e é a pasta registada que resolve os códigos do mapa
          comercial (o comercial <span className="codigo">55</span> é o ficheiro <span className="codigo">0055 - Cliente X.mp3</span> dentro
          da pasta de comerciais). Sem pasta registada, o Play It! não sabe onde procurar o ficheiro.
        </p>
        <div className="linha-form">
          <div>
            <label htmlFor="pasta-codigo">Código curto</label>
            <input id="pasta-codigo" value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="MUS_FM" />
          </div>
          <div>
            <label htmlFor="pasta-nome">Nome</label>
            <input id="pasta-nome" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Músicas FM" />
          </div>
          <div>
            <label htmlFor="pasta-tipo">Tipo</label>
            <select id="pasta-tipo" value={tipo} onChange={(e) => setTipo(e.target.value as TipoPasta)}>
              {TIPOS.map((t) => (
                <option key={t} value={t}>{NOME_TIPO[t]}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pasta-caminho">Caminho no disco</label>
            <input id="pasta-caminho" value={caminho} onChange={(e) => setCaminho(e.target.value)} placeholder="C:\Radio\Musicas_FM" />
          </div>
          <div>
            <button className="primario" onClick={registar}>Registar pasta</button>
          </div>
        </div>
        {erro && <p className="problema">{erro}</p>}
      </div>

      <div className="painel">
        <h3>Pastas registadas ({pastas.length})</h3>
        {pastas.length === 0 && <p className="dica">Nenhuma pasta registada. Registe pelo menos a pasta de músicas e a de comerciais.</p>}
        <table className="tabela">
          <thead>
            <tr><th>Código</th><th>Nome</th><th>Tipo</th><th>Caminho</th><th></th></tr>
          </thead>
          <tbody>
            {pastas.map((pasta) => (
              <tr key={pasta.codigo}>
                <td><span className="codigo">{pasta.codigo}</span></td>
                <td>{pasta.nome}</td>
                <td>{NOME_TIPO[pasta.tipo]}</td>
                <td><span className="codigo">{pasta.caminho}</span></td>
                <td><button className="perigo" onClick={() => remover(pasta.codigo)}>Remover</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="dica">
          Nota: neste scaffold as pastas ficam guardadas no navegador interno da app (localStorage). O destino
          final é o SQLite partilhado com o Play It! mais um <span className="codigo">pastas.json</span> legível
          (guia §7) — ver o TODO no topo deste ficheiro.
        </p>
      </div>
    </div>
  );
}
