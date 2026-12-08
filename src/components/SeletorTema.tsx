/**
 * SeletorTema — seletor de tema no cabeçalho do Make It!
 * (Material Design 3: papéis de cor, interruptor, botões.)
 *
 * - Um <select> com os temas embutidos (Claro, Escuro, Estúdio,
 *   Alto contraste) + "Personalizado" quando há papéis próprios.
 * - "Personalizar cores": um interruptor (switch M3) abre os
 *   seletores dos PAPÉIS Material — primária, secundária,
 *   terciária, superfície, variante de superfície, texto sobre a
 *   superfície, erro/"no ar". Cada mudança aplica-se logo
 *   (pré-visualização imediata) e fica guardada em localStorage.
 * - "Repor padrões": volta ao tema Claro e apaga a personalização.
 *
 * O estado do tema vive no `App` (tema ativo + papéis
 * personalizados); este componente só desenha os controlos e chama
 * `aoMudarTema`.
 */
import { useState } from "react";
import {
  ID_TEMA_PERSONALIZADO,
  TEMAS_EMBUTIDOS,
  TEMA_PADRAO,
  coresPersonalizadasDe,
  temaPersonalizado,
  type CoresPersonalizadas,
  type Tema,
} from "../lib/tema";

interface Propriedades {
  tema: Tema;
  aoMudarTema: (tema: Tema, personalizado?: CoresPersonalizadas) => void;
}

const ROTULOS_PAPEIS: Array<{ chave: keyof CoresPersonalizadas; rotulo: string; papel: string }> = [
  { chave: "primaria", rotulo: "Cor primária", papel: "primary" },
  { chave: "secundaria", rotulo: "Cor secundária", papel: "secondary" },
  { chave: "terciaria", rotulo: "Cor terciária", papel: "tertiary" },
  { chave: "superficie", rotulo: "Superfície (fundo)", papel: "surface" },
  { chave: "varianteSuperficie", rotulo: "Variante de superfície (painéis)", papel: "surface-variant" },
  { chave: "sobreSuperficie", rotulo: "Texto (sobre a superfície)", papel: "on-surface" },
  { chave: "erro", rotulo: 'Erro / "no ar"', papel: "error" },
];

export default function SeletorTema({ tema, aoMudarTema }: Propriedades) {
  const [aPersonalizar, setAPersonalizar] = useState(false);
  const [cores, setCores] = useState<CoresPersonalizadas>(() => coresPersonalizadasDe(tema));

  function escolherTema(id: string) {
    if (id === ID_TEMA_PERSONALIZADO) {
      setAPersonalizar(true);
      return;
    }
    const escolhido = TEMAS_EMBUTIDOS.find((t) => t.id === id) ?? TEMA_PADRAO;
    setCores(coresPersonalizadasDe(escolhido));
    setAPersonalizar(false);
    aoMudarTema(escolhido);
  }

  function mudarCor(chave: keyof CoresPersonalizadas, valor: string) {
    const novas = { ...cores, [chave]: valor };
    setCores(novas);
    aoMudarTema(temaPersonalizado(novas), novas);
  }

  function reporPadroes() {
    setCores(coresPersonalizadasDe(TEMA_PADRAO));
    setAPersonalizar(false);
    aoMudarTema(TEMA_PADRAO);
  }

  const valorSelect = tema.id === ID_TEMA_PERSONALIZADO ? ID_TEMA_PERSONALIZADO : tema.id;

  return (
    <div className="seletor-tema">
      <div className="linha-tema">
        <label className="rotulo-painel" htmlFor="seletor-tema">
          Tema
        </label>
        <select id="seletor-tema" value={valorSelect} onChange={(e) => escolherTema(e.target.value)}>
          {TEMAS_EMBUTIDOS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nome}
            </option>
          ))}
          <option value={ID_TEMA_PERSONALIZADO}>Personalizado</option>
        </select>
        <button
          type="button"
          className="botao-texto"
          onClick={() => setAPersonalizar((v) => !v)}
          title="Escolher os papéis de cor do tema (Material Design 3)"
        >
          Personalizar cores
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={aPersonalizar}
          aria-label="Personalizar cores"
          className={`interruptor${aPersonalizar ? " ligado" : ""}`}
          onClick={() => setAPersonalizar((v) => !v)}
        >
          <span className="interruptor-pino" />
        </button>
      </div>
      <span className="dica">{tema.descricao}</span>
      {aPersonalizar && (
        <div className="personalizar">
          <p className="rotulo-painel">Papéis de cor — Material Design 3</p>
          {ROTULOS_PAPEIS.map(({ chave, rotulo, papel }) => (
            <div className="linha-cor" key={chave}>
              <label htmlFor={`cor-${chave}`}>
                {rotulo} <span className="codigo">{papel}</span>
              </label>
              <input
                id={`cor-${chave}`}
                type="color"
                value={cores[chave]}
                onChange={(e) => mudarCor(chave, e.target.value)}
              />
              <span className="codigo">{cores[chave]}</span>
            </div>
          ))}
          <p className="dica">
            Os containers e os textos sobre cada cor derivam-se destes papéis, como no Material You.
          </p>
          <div className="acoes">
            <button type="button" className="botao-contorno" onClick={reporPadroes}>
              Repor padrões
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
