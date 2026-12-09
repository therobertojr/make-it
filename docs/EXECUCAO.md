# Execução — Make It!

> Como correr o Make It! em desenvolvimento e em produção, como gerar
> o instalador, o primeiro uso passo a passo e a solução dos problemas
> mais comuns. Pressupõe a instalação feita (`docs/INSTALACAO.md`).

---

## Índice

1. [Correr em desenvolvimento](#1-correr-em-desenvolvimento)
2. [Correr em produção (app instalada)](#2-correr-em-produção-app-instalada)
3. [Gerar o instalador](#3-gerar-o-instalador)
4. [Atualizar o radio-core](#4-atualizar-o-radio-core)
5. [Primeiro uso — passo a passo](#5-primeiro-uso--passo-a-passo)
6. [Publicar o .txt na pasta Mapas/ do Play It!](#6-publicar-o-txt-na-pasta-mapas-do-play-it)
7. [Solução de problemas comuns](#7-solução-de-problemas-comuns)

---

## 1. Correr em desenvolvimento

```bash
cd ~/workspace/radio-automacao/repos/make-it
npm run dev
```

O que acontece:

1. O Vite serve o frontend em `http://localhost:1420`.
2. O Tauri CLI compila a camada Rust (primeira vez demora 1–3
   minutos; depois é incremental) e abre a janela da app.
3. Cada vez que guardar um ficheiro em `src/`, a janela recarrega
   sozinha (hot reload). Mudanças em `src-tauri/` obrigam a
   reiniciar o `npm run dev` (o Rust não tem hot reload).

### 1.1 Só o frontend, no navegador

```bash
npm run dev:web
```

Abre o Vite em `http://localhost:1420` no navegador. Serve para
trabalhar na UI sem compilar Rust. **Limitações honestas:** ler e
gravar ficheiros e validar com o `radio-core` NÃO funcionam no
navegador — a app mostra um aviso amarelo no topo a dizer isso.
A edição da grade e do mapa e a pré-visualização funcionam na
mesma.

### 1.2 Verificar tipos e build do frontend

```bash
npm run typecheck   # TypeScript estrito, sem emitir ficheiros
npm run build       # tsc + vite build -> gera dist/
npm run preview     # serve o dist/ gerado, para testar o build
```

### 1.3 Testes Rust

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

Exige o `radio-core` com os nomes do contrato (README.md §7). Ver
`docs/INSTALACAO.md` §6, nota final.

---

## 2. Correr em produção (app instalada)

Depois de instalada (ver §3), o Make It! é uma aplicação normal:

- **Windows:** Menu Iniciar → "Make It!" (ou o atalho no ambiente
  de trabalho, se o instalador o criar).
- **Linux:** menu de aplicações → "Make It!" (ficheiro `.desktop`
  instalado pelo `.deb`; no `.AppImage`, corra o ficheiro
  descarregado e marque-o como executável — ver §3.2).

A app é 100% offline: não precisa de internet, conta ou servidor.
Os ficheiros que ela produz (`.txt`) ficam nas pastas que o operador
indicar — por defeito, o operador guarda-os na pasta `Mapas/` e
`Grades/` do Play It! (ver §6).

Não há "servidor do Make It!" a correr em segundo plano. Quando
fecha a janela, a app termina. A grade e o mapa já publicados
continuam no ar no Play It! — o Make It! não precisa de estar aberto
para a rádio tocar.

---

## 3. Gerar o instalador

### 3.1 Antes de gerar: voltar o radio-core para `git`

Ver `docs/INSTALACAO.md` §5.2: a linha do `radio-core` no
`src-tauri/Cargo.toml` tem de ser a versão `git` (e não `path`),
para que a máquina de build (ou o CI) consiga resolver a
dependência sem ter o repositório ao lado.

```toml
radio-core = { git = "https://github.com/therobertojr/radio-core", branch = "main" }
```

### 3.2 Gerar localmente

```bash
cd ~/workspace/radio-automacao/repos/make-it
npm run build:tauri
```

O Tauri Bundler gera os instaladores em:

```text
src-tauri/target/release/bundle/
├── msi/
│   └── Make It!_0.1.0_x64_pt-BR.msi      ← Windows
├── deb/
│   └── make-it_0.1.0_amd64.deb           ← Linux (Debian/Ubuntu)
└── appimage/
    └── make-it_0.1.0_amd64.AppImage      ← Linux (portátil)
```

Os nomes exatos dos ficheiros variam com a versão e a arquitetura;
o que interessa é a pasta `bundle/` e a extensão (`.msi`, `.deb`,
`.AppImage`).

### 3.3 Instalar o .msi (Windows)

1. Faça duplo clique no `.msi`.
2. Se o Windows SmartScreen disser que a app é de um "editor
   desconhecido", clique em "Mais informações" → "Executar mesmo
   assim". (Isto acontece porque o instalador não está assinado com
   certificado de código — normal em software interno. Assinar o
   instalador é uma decisão da emissora, fora do v1.)
3. Siga o assistente e aceite a pasta por defeito
   (`C:\Program Files\Make It!`).

### 3.4 Instalar o .deb / .AppImage (Linux)

**.deb (Ubuntu/Debian):**

```bash
sudo apt-get install ./make-it_0.1.0_amd64.deb
```

(O `apt-get install ./ficheiro.deb` resolve as dependências
sozinho; o velho `dpkg -i` deixa dependências por resolver.)

**.AppImage (qualquer distribuição):**

```bash
chmod +x make-it_0.1.0_amd64.AppImage
./make-it_0.1.0_amd64.AppImage
```

O `.AppImage` não instala nada: é um ficheiro só, portátil — útil
para testar o Make It! num PC sem instalar.

### 3.5 Gerar pelo CI (GitHub Actions)

Cada push para `main` corre `.github/workflows/ci.yml`: testes nos
dois SOs e, se passarem, o build dos instaladores. Os instaladores
ficam em "Actions" → corrida → "Artifacts" (`make-it-ubuntu-latest`
e `make-it-windows-latest`). Isto é o caminho recomendado para
distribuir a app na emissora: um só build, igual para todos.

---

## 4. Atualizar o radio-core

O `radio-core` está a ser construído em paralelo. Quando ele mudar:

**Com a dependência por `git`:**

```bash
cd ~/workspace/radio-automacao/repos/make-it
cargo update -p radio-core
cargo test --manifest-path src-tauri/Cargo.toml
```

**Com a dependência por `path` (dev local):**

```bash
cd ~/workspace/radio-automacao/repos/radio-core
git pull
cd ../make-it
cargo test --manifest-path src-tauri/Cargo.toml
```

Se o core mudar um nome do contrato (ex.: renomear `parse_map`),
o erro de compilação aparece em `src-tauri/src/lib.rs` — é esse o
ficheiro a ajustar. A UI (`src/`) não muda, porque fala com o core
só através dos 4 comandos Tauri.

---

## 5. Primeiro uso — passo a passo

> Siga estes passos na ordem, no PC onde o Make It! está instalado.
> No fim, tem uma grade de segunda-feira e um mapa comercial prontos
> a publicar. Tempo estimado: 15–20 minutos.

### Passo 1 — Cadastrar as pastas (5 minutos)

1. Abra o Make It! e vá à aba **Cadastro de pastas**.
2. Registe as pastas do acervo, uma de cada vez. Exemplo (ajuste os
   caminhos aos da emissora):

   | Código curto | Nome | Tipo | Caminho (exemplo Windows) |
   |---|---|---|---|
   | `MUS_FM` | Músicas FM | Músicas | `C:\Radio\Musicas_FM` |
   | `VIN` | Vinhetas | Vinhetas | `C:\Radio\Vinhetas` |
   | `COM` | Comerciais | Comerciais | `C:\Radio\Comerciais` |
   | `TRI` | Trilhas | Trilhas | `C:\Radio\Trilhas` |
   | `HC` | Hora certa | Hora certa | `C:\Radio\HoraCerta` |
   | `TXT` | Textos ao vivo | Textos ao vivo | `C:\Radio\Textos` |

   O código curto tem 2 a 12 caracteres: só letras, números e `_`.
   Na grade, o `PASTA=` leva o NOME da pasta (ex.: `PASTA=Musicas_FM`),
   como manda a gramática (§5.1 do FORMATO-TXT.md) — é o nome que o
   Play It! resolve no ar. O código curto (`MUS_FM`) é só a chave do
   editor: o Make It! converte o código no nome ao guardar a grade e
   o nome no código ao abri-la. Grades antigas com `PASTA=<código>`
   não tocam o bloco no ar — volte a guardá-las no editor, que as
   reescreve com o nome.
3. Confirme que cada pasta registada existe mesmo no disco e tem
   ficheiros dentro. Uma pasta registada com o caminho errado é o
   erro mais comum do primeiro uso — a app não consegue adivinhar
   onde estão os áudios.

### Passo 2 — Montar a grade de segunda a domingo (5 minutos)

1. Vá à aba **Grade musical**.
2. Escolha o dia (**Seg**) nos botões de dia.
3. Adicione o primeiro bloco: início `06:00`, fim `09:00`, pasta
   `MUS_FM`, regra `sem_repetir_artista_1h`, metas
   `sertanejo:40, pop:30, mpb:30`.
4. Adicione os restantes blocos do dia (ex.: 09:00–12:00 sorteio,
   12:00–13:00 sequencial). Se ficar um buraco (ex.: nada entre as
   13:00 e as 18:00), a app avisa — o Play It! preenche com sorteio
   automático, mas o ideal é cobrir o dia inteiro.
5. Repita para os outros dias (Ter–Dom). Os dias com blocos ficam
   marcados com um ponto (`Seg •`).
6. Veja a **pré-visualização do ficheiro** em baixo: é exatamente o
   `.txt` que vai ser guardado (`seg.txt`).
7. Carregue em **Validar com o radio-core**. Se houver sobreposição
   de blocos ou metas que não somam 100%, corrija antes de
   continuar.

### Passo 3 — Montar o mapa comercial do dia (5 minutos)

1. Vá à aba **Mapa comercial**.
2. O editor abre com o mapa de exemplo 06:00–08:00. Adapte-o ao dia: edite os horários e os códigos dos
   comerciais de cada break.
3. Para um novo break, escolha a hora em "Novo break às" e carregue
   em **Adicionar break**. Para reordenar, arraste a linha para
   cima/baixo.
4. Se preferir escrever diretamente, mude para o modo **Texto
   direto** e escreva o `.txt` como no Bloco de Notas. Linhas com
   `#` são comentários e são preservadas.
5. Regra de ouro: o código numérico é a chave. O comercial `55` é o
   ficheiro `0055 - Cliente X.mp3` dentro da pasta de comerciais
   registada no passo 1. Se o ficheiro não existir, o Play It! salta
   o item no ar — veja a validação no passo 4.

### Passo 4 — Validar antes de ir ao ar (2 minutos)

1. Vá à aba **Validação**.
2. Carregue em **Validar tudo com o radio-core**.
3. Leia a lista:
   - **Erros** (vermelho): têm de ser corrigidos. Ex.: código
     desconhecido (`ZZ`), bloco a usar uma pasta não registada.
   - **Avisos** (laranja): reveja. Ex.: buraco na grade.
   - **Avisos do radio-core** (abaixo): incluem os ficheiros em falta
     no disco e os itens **fora da validade** à hora atual — um
     comercial cujo registo expirou não vai ao ar (o Play It! salta o
     item); corrija a validade no Gestor do Play It! ou tire o código
     do mapa.
4. **Leia também "Verificações pendentes"**: a validação NÃO verifica
   repetições de artista — está escrito na própria aba, para ninguém
   pensar que "0 problemas" significa "tudo certo no ar".

Os ficheiros registados (tipo, código único, validade) consultam-se
na aba **Cadastro de Códigos**, secção **Ficheiros registados**. O
cadastro edita-se no Gestor do Play It! (ou no Registrar); aqui só se
consulta.

### Passo 5 — Publicar o .txt (2 minutos)

Ver §6, logo abaixo.

---

## 6. Publicar o .txt na pasta Mapas/ do Play It!

"Publicar" significa: pôr o ficheiro `.txt` onde o Play It! o vai
ler. O Play It! lê os mapas da pasta `Mapas/` e as grades da pasta
`Grades/` (guia §7):

```text
~/Radio/  (ou C:\Radio\ no Windows)
├── Mapas/
│   └── 2026-12-08-seg.txt        ← mapa comercial do dia
├── Grades/
│   └── Semanal/
│       ├── seg.txt               ← grade de segunda-feira
│       ├── ter.txt
│       └── ...
```

### 6.1 A partir do Make It! (recomendado)

1. Na aba **Mapa comercial**, escreva o caminho completo no campo
   "Caminho do ficheiro .txt" — ex.:
   `C:\Radio\Mapas\2026-12-08-seg.txt` (Windows) ou
   `/home/operador/Radio/Mapas/2026-12-08-seg.txt` (Linux).
2. Carregue em **Guardar .txt**. A app valida o conteúdo com o
   parser do `radio-core` ANTES de escrever: se o mapa for inválido,
   o ficheiro antigo não é substituído (nunca se estraga um mapa que
   está no ar por um erro de digitação).
3. Para a grade: copie o texto da pré-visualização (botão **Copiar
   .txt**) e guarde-o como `Grades/Semanal/<dia>.txt` — ou guarde-o
   diretamente com um editor de texto.

### 6.2 À mão (sem o Make It!)

Copie o texto gerado para um ficheiro com o Bloco de Notas (Windows)
ou com o editor de texto do Linux, e guarde-o com o nome certo na
pasta certa. É exatamente o mesmo ficheiro — o Play It! não distingue
um `.txt` feito no Make It! de um feito no Bloco de Notas.

### 6.3 Nome do ficheiro do mapa

Use o padrão `AAAA-MM-DD-<dia>.txt` — ex.: `2026-12-08-seg.txt`.
O Play It! escolhe o mapa do dia por esta data. Um mapa com o nome
errado (ex.: sem a data) pode ser ignorado — confirme o padrão exato
na configuração do Play It! da emissora.

### 6.4 Depois de publicar

1. No Play It!, confirme que o mapa do dia aparece na fila do dia.
2. Veja a hora do primeiro break: se o mapa publicado for o das
   06:00 e o Play It! mostrar outra coisa, o ficheiro foi parar à
   pasta errada ou com o nome errado — ver §7.2.
3. Guarde uma cópia do mapa do dia (o `.txt` é pequeno; uma cópia
   por dia numa pasta `Mapas/Backup/` chega).

---

## 7. Solução de problemas comuns

### 7.1 A app abre, mas "Validar com o radio-core" falha

A validação com o core só funciona dentro da app Tauri com o
`radio-core` resolvido. Causas, por ordem:

1. Está a correr no navegador (`npm run dev:web`)? É esperado —
   corra `npm run dev`.
2. O `radio-core` não está resolvido / não exporta os nomes do
   contrato? Verifique a dependência no `Cargo.toml` (git ou path)
   e os nomes em `src-tauri/src/lib.rs` (`_verificar_contrato`). A
   validação rápida (pré-visualização, em TypeScript) continua a
   funcionar e mostra os erros de formato.
3. A dependência está a `path` mas a pasta `../radio-core` não
   existe? Ver `docs/INSTALACAO.md` §5.

### 7.2 O Play It! não mostra o mapa que publiquei

1. O ficheiro está na pasta `Mapas/` certa? (Há um `Mapas/` no PC
   do ar e, às vezes, outro no PC do OPEC — o que conta é o do PC
   do ar.)
2. O nome tem a data certa (`2026-12-08-seg.txt`)? Um nome errado
   faz o Play It! ignorar o ficheiro.
3. O conteúdo é válido? Abra o ficheiro no Bloco de Notas e veja se
   tem linhas `HH:MM ...`. Se o "Guardar .txt" recusou guardar, a
   app disse porquê — leia a mensagem.
4. O Play It! já releu a pasta? Se o Play It! só lê os mapas ao
   arranque, reinicie-o (ou use a opção de recarregar, se existir).

### 7.3 Um comercial não foi ao ar (silêncio no break)

1. O código no mapa está certo? (`55` e não `555` ou `5`.)
2. O ficheiro existe na pasta de comerciais registada? O nome tem
   de começar pelo código: `0055 - Cliente X.mp3`. Um ficheiro
   `55.mp3` também vale, se o Play It! aceitar o código sem zeros
   à esquerda — confirme na configuração do Play It!.
3. O ficheiro abre? Um MP3 corrompido faz o Play It! saltar o item
   e registar no log — veja o log do Play It! (Blocos Executados).
4. A pasta registada no Make It! é a mesma pasta que o Play It! usa?
   Se o OPEC registou `C:\Radio\Comerciais` e o PC do ar lê
   `D:\Radio\Comerciais`, os códigos não resolvem.

### 7.4 As metas por estilo não somam 100%

O editor recusa adicionar o bloco e diz quanto somam. Ajuste os
números (ex.: `sertanejo:40, pop:30, mpb:30` soma 100). Se não quiser
metas, apague o campo — o bloco fica só com a regra de sorteio.

### 7.5 A janela abre em branco

Ver `docs/INSTALACAO.md` §7.5 (WebView2 no Windows; WebKitGTK no
Linux). Corra `npm run dev` no terminal e leia o erro que aparece.

### 7.6 Perdi a grade / o mapa que estava a montar

A grade e o mapa guardam-se com os botões "Guardar grade" /
"Guardar mapa" (ver `docs/EXECUCAO.md` §5). Se fechar a app sem
guardar, as edições por guardar perdem-se. **Guarde o `.txt` com
frequência** até haver gravação automática.
