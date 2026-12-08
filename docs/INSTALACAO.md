# Instalação — Make It!

> Guia passo a passo para instalar tudo o que o Make It! precisa,
> no **Windows 10/11** e no **Linux (Ubuntu/Debian)**. Comandos exatos,
> sem atalhos. Se algum comando falhar, vá a §6 (solução de problemas)
> antes de tentar outra coisa.

---

## Índice

1. [O que vai ser instalado](#1-o-que-vai-ser-instalado)
2. [Pré-requisitos — Windows 10/11](#2-pré-requisitos--windows-1011)
3. [Pré-requisitos — Linux (Ubuntu/Debian)](#3-pré-requisitos--linux-ubuntudebian)
4. [Clonar os 4 repositórios lado a lado](#4-clonar-os-4-repositórios-lado-a-lado)
5. [Dependência do radio-core: git ou path](#5-dependência-do-radio-core-git-ou-path)
6. [Primeira compilação (verificar que está tudo certo)](#6-primeira-compilação-verificar-que-está-tudo-certo)
7. [Solução de problemas](#7-solução-de-problemas)

---

## 1. O que vai ser instalado

| Ferramenta | Para quê | Versão mínima |
|---|---|---|
| **Git** | Clonar os repositórios | qualquer recente |
| **Rust (via rustup)** | Compilar o `radio-core` e a camada Tauri | stable mais recente |
| **Node.js 20+** | Frontend React/TypeScript/Vite | 20 LTS |
| **npm** | Instalar dependências do frontend | vem com o Node.js |
| **FFmpeg** | Decodificação de áudio de reserva (Opus do WhatsApp, WMA) — ver guia §11.2 | qualquer recente |
| **Dependências de sistema do Tauri (só Linux)** | WebKitGTK, etc. — a janela do Tauri usa o WebView nativo | ver §3.2 |
| **Visual Studio Build Tools (só Windows)** | Compilador C++ que o Rust precisa no Windows | ver §2.2 |

Nada disto precisa de conta, subscrição ou internet depois de
instalado: o Make It! corre 100% offline. A internet só é precisa
nesta instalação (para descarregar as ferramentas e as dependências)
e para atualizar o `radio-core` quando ele vive no GitHub (§5).

---

## 2. Pré-requisitos — Windows 10/11

### 2.1 Git

1. Descarregue o Git em <https://git-scm.com/download/win>.
2. Corra o instalador e aceite as opções por defeito.
3. Verifique no **PowerShell** (ou no Terminal do Windows):

```powershell
git --version
```

Deve mostrar algo como `git version 2.4x.x`.

### 2.2 Visual Studio Build Tools (o compilador C++)

O Rust no Windows precisa do compilador C++ da Microsoft. Sem isto,
o `cargo build` falha com erros sobre `link.exe`.

1. Descarregue o **Visual Studio Build Tools** em
   <https://visualstudio.microsoft.com/downloads/> (secção
   "Tools for Visual Studio" → "Build Tools for Visual Studio").
2. No instalador, marque a carga de trabalho **"Desenvolvimento para
   desktop com C++"** (em inglês: *Desktop development with C++*).
3. Conclua a instalação e **reinicie o computador** (o instalador
   pede; não salte este passo — as variáveis de ambiente só ficam
   certas depois do reinício).

> Alternativa: instalar o Visual Studio Community completo e marcar
> a mesma carga de trabalho. Para este projeto, os Build Tools
> chegam.

### 2.3 Rust (via rustup)

1. Descarregue o **rustup** em <https://rustup.rs> (o botão
   "Download" descarrega o `rustup-init.exe`).
2. Corra o instalador e aceite a instalação por defeito (tecla `1` —
   *Proceed with standard installation*).
3. **Feche e reabra o PowerShell** (o instalador altera o `PATH`).
4. Verifique:

```powershell
rustc --version
cargo --version
```

Deve mostrar algo como `rustc 1.8x.x` e `cargo 1.8x.x`. Se o comando
não for encontrado, o `PATH` não ficou certo — ver §7.1.

### 2.4 Node.js 20+

1. Descarregue o instalador **Node.js 20 LTS** em
   <https://nodejs.org> (botão LTS, versão 20.x).
2. Corra o instalador e aceite as opções por defeito (inclui o npm).
3. **Feche e reabra o PowerShell**.
4. Verifique:

```powershell
node --version
npm --version
```

Deve mostrar `v20.x.x` e `10.x.x` (ou superior). Se mostrar uma
versão 18 ou inferior, desinstale o Node.js antigo primeiro.

### 2.5 FFmpeg

O FFmpeg é o fallback de decodificação para Opus (áudio do WhatsApp)
e WMA (guia §11.2). No Make It! ele não é usado diretamente em v1,
mas faz parte do conjunto do projeto e deve estar instalado no PC
do ar — instale-o já aqui para não ter de voltar a isto.

1. Descarregue uma build estática em <https://www.gyan.dev/ffmpeg/builds/>
   (ficheiro `ffmpeg-release-essentials.zip`).
2. Extraia para `C:\ffmpeg` (deve ficar `C:\ffmpeg\bin\ffmpeg.exe`).
3. Adicione `C:\ffmpeg\bin` ao `PATH`:
   - Prima `Win + R`, escreva `sysdm.cpl`, Enter → separador
     "Avançadas" → "Variáveis de Ambiente" → em "Variáveis do
     sistema", edite `Path` → "Novo" → `C:\ffmpeg\bin` → OK.
4. **Feche e reabra o PowerShell** e verifique:

```powershell
ffmpeg -version
```

### 2.6 WebView2 (Windows)

O Tauri 2 usa o **WebView2** (Edge) para desenhar a janela. O
Windows 11 já o traz; no Windows 10 ele vem com o Windows Update ou
com o Edge. Se a janela do Make It! abrir em branco, instale o
runtime WebView2 em
<https://developer.microsoft.com/microsoft-edge/webview2/>.

---

## 3. Pré-requisitos — Linux (Ubuntu/Debian)

### 3.1 Git, ferramentas de build e FFmpeg

```bash
sudo apt-get update
sudo apt-get install -y git build-essential curl wget file libssl-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev ffmpeg
```

Verifique:

```bash
git --version
ffmpeg -version
```

### 3.2 Dependências de sistema do Tauri

O Tauri 2 precisa destas bibliotecas para a janela (WebKitGTK) e
para o empacotamento. São as mesmas que o CI instala (ver
`.github/workflows/ci.yml`).

```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  libappindicator3-dev \
  librsvg2-dev \
  patchelf \
  libsoup-3.0-dev
```

> **Nota sobre versões do WebKitGTK:** em Ubuntu 22.04 o pacote é
> `libwebkit2gtk-4.0-dev`; em Ubuntu 24.04 é `libwebkit2gtk-4.1-dev`.
> Se o `apt-get install` disser que o pacote não existe, troque
> `4.1` por `4.0` e tente outra vez. O Tauri 2 aceita os dois. Ver
> §7.4.

### 3.3 Rust (via rustup)

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Aceite a instalação por defeito (tecla `1`). Depois:

```bash
source "$HOME/.cargo/env"
rustc --version
cargo --version
```

Para que o `cargo` funcione em todos os terminais novos, o instalador
adiciona a linha certa ao `~/.profile` (ou `~/.bashrc`). Se abrir um
terminal novo e o `cargo` não for encontrado, corra o `source` acima
outra vez e verifique o ficheiro `~/.profile`.

### 3.4 Node.js 20+

**Não use o Node.js do `apt` do Ubuntu** — costuma ser uma versão
antiga (18 ou inferior). Use o repositório oficial NodeSource:

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
node --version   # deve mostrar v20.x.x
npm --version    # deve mostrar 10.x.x
```

---

## 4. Clonar os 4 repositórios lado a lado

Os 4 repositórios do projeto vivem **lado a lado** na mesma pasta.
Isto é importante por dois motivos: (1) a alternativa local da
dependência `radio-core` (`path = "../radio-core"`, ver §5) só
funciona assim; (2) os mapas/grades de exemplo e o guia vivem na
raiz do projeto.

```bash
# A pasta do projeto (exemplo no Linux; no Windows use
# C:\radio-automacao ou a pasta que preferir)
mkdir -p ~/workspace/radio-automacao/repos
cd ~/workspace/radio-automacao/repos

git clone https://github.com/therobertojr/radio-core
git clone https://github.com/therobertojr/play-it
git clone https://github.com/therobertojr/make-it
git clone https://github.com/therobertojr/record-it
```

A estrutura final fica assim:

```text
~/workspace/radio-automacao/
├── guia-design-automacao-radio.md
├── AGENTS.md
├── docs/
│   └── formato-mapa-txt.md
└── repos/
    ├── radio-core/
    ├── play-it/
    ├── make-it/        ← este repositório
    └── record-it/
```

> **Se os repositórios ainda não existirem no GitHub** (estão a ser
> construídos em paralelo), trabalhe com as pastas locais que os
> agentes criaram — o importante é a estrutura lado a lado. Quando
> os repos forem criados, o `git clone` acima passa a funcionar.

Depois de clonar, instale as dependências do frontend do Make It!:

```bash
cd ~/workspace/radio-automacao/repos/make-it
npm ci
```

Use `npm ci` (e não `npm install`): ele instala exatamente as versões
do `package-lock.json`, sem as alterar. Se o `package-lock.json` ainda
não existir (primeira instalação), use `npm install` uma vez e faça
commit do ficheiro gerado.

---

## 5. Dependência do radio-core: git ou path

O `src-tauri/Cargo.toml` do Make It! declara o `radio-core` por `git`:

```toml
radio-core = { git = "https://github.com/therobertojr/radio-core", branch = "main" }
```

### 5.1 Durante o desenvolvimento — use `path` (recomendado)

Com os 4 repos lado a lado (§4), troque a linha por:

```toml
radio-core = { path = "../radio-core" }
```

Vantagens: funciona offline, compila mais depressa e permite mexer
no core e no Make It! ao mesmo tempo (o Cargo recompila o core
quando ele muda). Depois da troca, corra:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

### 5.2 Para empacotar uma release — volte a `git`

Antes de gerar o instalador final (ou de fazer push de uma release),
volte a pôr a linha `git`. Motivo: quem clonar só o `make-it` não
tem o `../radio-core` ao lado, e o build falha. A versão `git` é a
que está no repositório por defeito por causa disto.

### 5.3 Regra

**Nunca faça commit com as duas linhas ativas ao mesmo tempo.** É
uma ou a outra. Se o `cargo build` disser `failed to load manifest`
ou `no matching package named radio-core`, a primeira coisa a
verificar é esta linha e o caminho `../radio-core`.

---

## 6. Primeira compilação (verificar que está tudo certo)

```bash
cd ~/workspace/radio-automacao/repos/make-it

# 1. Tipos TypeScript (não pode haver erros)
npm run typecheck

# 2. Build do frontend (gera dist/)
npm run build

# 3. Testes Rust (parser e comandos Tauri)
cargo test --manifest-path src-tauri/Cargo.toml

# 4. Correr a app em desenvolvimento
npm run dev
```

Se os 4 passos passarem, a instalação está certa. A app abre com a
grade de exemplo de segunda-feira e o mapa de exemplo das 06:00.
O passo seguinte é o primeiro uso — ver `docs/EXECUCAO.md` §5.

> **Nota:** neste scaffold, o passo 3 (`cargo test`) exige que o
> `radio-core` já exista e exporte os nomes do contrato (README.md
> §7). Enquanto o core estiver a ser construído em paralelo, o
> `cargo test` falha com "unresolved import" — isso é esperado e
> está documentado no README.md §10, item 1. Os passos 1, 2 e 4
> (frontend) não dependem do core para compilar o TypeScript; o
> `npm run dev` abre a app, mas a validação com o core só funciona
> depois de o core existir.

---

## 7. Solução de problemas

### 7.1 `cargo` ou `rustc` não é reconhecido (Windows)

- Feche e reabra o PowerShell **depois** de instalar o rustup.
- Verifique se existe `C:\Users\<o seu utilizador>\.cargo\bin` no
  `PATH` (ver §2.5 para o caminho das variáveis de ambiente).
- Em último caso: `C:\Users\<o seu utilizador>\.cargo\bin\cargo --version`.

### 7.2 `cargo build` falha com `link.exe not found` (Windows)

Faltam os Build Tools do C++ (§2.2). Instale a carga de trabalho
"Desenvolvimento para desktop com C++", **reinicie** e tente outra vez.

### 7.3 `node --version` mostra uma versão antiga

Desinstale o Node.js antigo (Painel de Controlo → Programas, ou
`sudo apt-get remove nodejs` no Linux) e instale o 20 LTS (§2.4 /
§3.4). Não tente correr o projeto com Node 18 ou inferior: o Vite 5
e o Tauri CLI 2 exigem Node 18.18+ e o projeto está fixado no 20.

### 7.4 `libwebkit2gtk-4.1-dev` não existe (Linux)

No Ubuntu 22.04 o pacote chama-se `libwebkit2gtk-4.0-dev`. Instale
esse. No Ubuntu 24.04 / Debian 12, use o `4.1`. O comando exato está
em §3.2.

### 7.5 A janela abre em branco (Windows)

Instale o runtime WebView2 (§2.6). Se já estiver instalado, corra a
app a partir do PowerShell (`npm run dev`) e veja o erro no terminal.

### 7.6 `npm ci` falha com erro de rede

O `npm ci` precisa de internet para descarregar as dependências
(só na instalação). Verifique a rede e o proxy da emissora, apague
a pasta `node_modules` e tente outra vez:

```bash
rm -rf node_modules package-lock.json
npm install
```

### 7.7 `failed to load manifest` / `radio-core` não encontrado (Rust)

Ver §5: a linha do `radio-core` no `src-tauri/Cargo.toml` está a
`git` ou a `path`? Se está a `path`, confirme que a pasta
`../radio-core` existe e tem um `Cargo.toml`. Se está a `git`,
confirme que o repositório existe e que há internet.

---

## 8. Instalador unificado da suíte (para os colegas da emissora)

Este guia acima é para instalar a partir do código (desenvolvimento).
Para **usar** o programa, não é preciso compilar nada: há instaladores
prontos na aba **Releases** do GitHub.

- **Instalar os 3 programas de uma só vez:** descarregue
  `AutomacaoRadio-0.1.0-Windows-x64.exe` (Windows) ou
  `automacao-radio-0.1.0-linux.tar.gz` (Linux) na Release da suíte, em
  https://github.com/therobertojr/play-it/releases — guia completo em
  `instalador/README.md` no repositório do Play It!.
- **Instalar só o Make It!:** o `.msi` (Windows) ou o `.deb` (Linux)
  desta app, na Release do repositório do Make It!.

O instalador unificado não é assinado por certificado de código: no
Windows aparece o aviso do SmartScreen ("editor desconhecido") — é
esperado; clique em "Mais informações" e depois em "Executar mesmo
assim".
