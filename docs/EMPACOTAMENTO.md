# Empacotamento — Make It!

Como o Make It! é empacotado (Windows `.msi` e Linux `.deb`), que
dependências acompanham o pacote e como reproduzir o build. Configuração
em `src-tauri/tauri.conf.json`; automação em `.github/workflows/ci.yml`.

## ffmpeg — não embutido (NF-M2)

O Make It! **não usa o `ffmpeg` em runtime** (zero referências a
`ffmpeg` em `src-tauri/src` e em `src`) e por isso **não o embarca**:
não há `bundle.externalBin` no `tauri.conf.json`, o CI não o
descarrega e o pacote não o inclui — poupam-se ~80 MB por instalador.
(Isto também resolve o NF-C1 no Make It! pela raiz: sem sidecar
declarado, o build script do Tauri não exige
`src-tauri/binaries/ffmpeg-<target>` e o `cargo test` passa numa
checkout limpa sem download nenhum.) Quem precisa de ffmpeg é o
Play It! (Opus/WMA e Registrar) e o Record It! (conversão
WAV→MP3/AAC/Opus) — ver o `EMPACOTAMENTO.md` de cada um. O script
`scripts/baixar-ffmpeg-dev.sh` foi removido por ficar sem uso.

## WebView2 (Windows)

`tauri.conf.json > bundle.windows.webviewInstallMode:
{"type": "embedBootstrapper", "silent": true}` — o `.msi` traz o
bootstrapper do WebView2 embutido (+~1,8 MB). Atenção: o bootstrapper
**ainda descarrega o runtime da Microsoft na instalação** (precisa de
internet nessa hora). Num PC sem internet e sem WebView2, instale
antes o runtime "Evergreen" a partir de outro PC (ver
`docs/INSTALACAO.md`). O modo totalmente offline (`offlineInstaller`,
+~127 MB) não foi adotado.

## Pacote .deb

- `bundle.linux.deb.depends`: nada declarado — `libwebkit2gtk-4.1-0`
  e `libgtk-3-0` já vêm por omissão do Tauri, e declará-los duplicava
  o `Depends` do `.deb` (NF-B1).
  (O Make It! não usa áudio, por isso não declara `libasound2`.)
  `libsoup-3.0` e `libjavascriptcoregtk-4.1` vêm por transitividade e
  não foram declarados (a confirmar num Ubuntu mínimo).
- `postInstallScript` / `postRemoveScript`
  (`src-tauri/deb/postinst.sh` / `postrm.sh`): correm
  `update-desktop-database` e `gtk-update-icon-cache` para o atalho e
  o ícone aparecerem sem reiniciar a sessão. Nunca falham a
  instalação/remoção (cada comando tolera a ausência da ferramenta).
  Em ambientes com `desktop-file-utils` / `hicolor-icon-theme`, os
  triggers do dpkg já fazem o mesmo; o postinst cobre os mínimos.
- Ícones: vêm de `bundle.icon` (`src-tauri/icons/`) e são instalados
  em `/usr/share/icons/hicolor/`; o `.desktop` declara
  `Icon=make-it`.

## CSP e capacidades

- CSP (igual nas 3 apps): `default-src 'self'; img-src 'self' asset:
  https://asset.localhost; style-src 'self' 'unsafe-inline'`. Não há
  `connect-src`: o frontend não faz nenhuma chamada de rede (runtime
  100% offline). O `'unsafe-inline'` nos estilos existe porque o React
  usa estilos inline; não há scripts inline.
- `src-tauri/capabilities/default.json`: só o núcleo do Tauri
  (`core:default` + `core:window:default`) na janela `main`. A leitura
  de arquivos é feita no lado Rust (comandos Tauri) — sem plugin `fs`
  no frontend. `withGlobalTauri: true` (igual nas 3 apps).
- `$schema` remoto (`https://schema.tauri.app/config/2`) e `version`
  em `tauri.conf.json`, iguais nas 3 apps.

## Build reprodutível

- `cargo --locked` nos testes do CI e `npm ci` (nunca `npm install`).
- `src-tauri/Cargo.lock` é commitado, mas **referencia o radio-core
  por path local**; no push para o GitHub o `Cargo.toml` passa a usar
  a dependência git e o lock tem de ser **regenerado no staging**
  antes do push (ver o manifesto de push). Sem isso, o `--locked` do
  CI falha.
- Lista base de dependências de build do Linux é a mesma nos 3 apps
  (ver o passo "Dependências Tauri (Linux)" do `ci.yml`).

## Licenças de terceiros

Ver `THIRD-PARTY-LICENSES.md` na raiz do repositório (Symphonia
MPL-2.0, cpal Apache-2.0). O arquivo acompanha o pacote instalado
(recurso do Tauri) e o instalador unificado. O Make It! não embarca
ffmpeg (NF-M2), por isso não há seção de ffmpeg neste arquivo.
