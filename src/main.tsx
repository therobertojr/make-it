import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { aplicarTema, carregarTema } from "./lib/tema";

// Aplicar o tema guardado (claro por omissão) antes do primeiro
// render, para a app nunca desenhar com o tema errado.
aplicarTema(carregarTema());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
