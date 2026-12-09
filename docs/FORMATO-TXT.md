# Formato do mapa / grade em `.txt` — Make It!

> **Este documento é só um apontador.** A gramática completa do
> `.txt` (mapa comercial e grade musical) vive num único lugar, a
> cópia canônica no repositório `radio-core`:
>
> <https://github.com/therobertojr/radio-core/blob/main/docs/FORMATO-TXT.md>
>
> (No disco: `../radio-core/docs/FORMATO-TXT.md`.)
>
> Não existe uma segunda cópia da gramática neste repositório — para
> a gramática não divergir entre programas. Qualquer mudança de
> gramática atualiza a cópia canônica no mesmo commit que o código,
> com os testes do parser.

## Resumo (não substitui a cópia canônica)

- Um ficheiro `.txt` por dia, na pasta `Mapas/` (comerciais) e
  `Grades/` (musical). O `.txt` é o contrato: o operador monta-o no
  Bloco de Notas se quiser; o Make It! é só um editor mais
  confortável do mesmo ficheiro. O Play It! lê o `.txt` puro.
- Formato: `HH:MM <item>[, <item> ...]` — ex.:
  `06:00 VH, 55, 23, VH, 62, 12, VH, 42, VHC, HC`.
- Grade musical por blocos: `BLOCO 06:00-09:00 | PASTA=Musicas_FM |
  REGRA=sem_repetir_artista_1h | META=sertanejo:40%,pop:30%,mpb:30%`
  — ou item a item (`06:05 MUS:1234`).
- Códigos reservados: `VH` (vinheta de hora), `VHC` (vinheta de hora
  certa), `HC` (hora certa — voz `HH`+`MM`); códigos numéricos são
  comerciais (a pasta registada resolve código → ficheiro);
  `MUS:<código>`, `TRILHA:<código>`, `TEXTO:<código>`.
- Códigos personalizáveis (ex.: `VHTV`, `VHTVP1`): criam-se primeiro
  na tela **Cadastro de Códigos** do Make It! (ou à mão no
  `codigos.json`) e só depois se usam no mapa.
- `TEMP` (temperatura) foi **descontinuado em 08/12/2026**: a emissora
  não usa leitura de temperatura. O código continua reservado — não
  pode ser recriado com outro significado — e mapas com `TEMP` dão um
  aviso de validação, sem quebrar o resto do mapa.
- Código desconhecido → aviso de validação, item marcado, sem quebrar
  o resto do mapa. Ficheiro em falta no horário → o Play It! salta o
  item e regista no log; o Make It! mostra “em falta” antes de ir
  ao ar.
- `MUS:<código>-R` (refrão) é erro de validação — o refrão ainda não
  é suportado (ver cópia canónica).
- `MODO=` na linha `BLOCO` marca o modo do relógio operacional do
  bloco (`FIXO`, `DESCARTE` ou `LOCKED`; por padrão, normal) — ou
  `HH:MM FIXO` no mapa.
- Uma grade pode misturar blocos e itens fixos: um ficheiro com linhas
  `BLOCO` e linhas de itens (`06:05 MUS:1234`) é uma grade válida;
  uma grade só com itens fixos (sem `BLOCO`) também é válida.

## No Make It!

- O editor escreve o mesmo `.txt` que o Play It! lê, sem reformatar
  destrutivamente (preserva comentários e ordem).
- Use o padrão `AAAA-MM-DD-<dia>.txt` para o mapa — ex.:
  `2026-12-08-seg.txt`.
- Texto puro (UTF-8, sem BOM); fim de linha `LF` ou `CRLF` — o
  parser aceita os dois.

> **Nota de honestidade:** a aba de Validação do Make It! verifica
> formato, códigos desconhecidos, pastas registadas, buracos,
> blocos sobrepostos e metas por estilo que não somam 100% — e
> **verifica ficheiros em falta** quando há pasta base indicada no
> topo da app (comando `validar_mapa_com_ficheiros`: resolve cada
> item código → ficheiro e assinala os que não existem no disco).
> Sem pasta base, essa verificação não corre — indique a pasta base
> antes de validar. A aba assinala ainda o mesmo ficheiro dentro do
> bloqueio (120 min, triângulo vermelho) no mapa comercial e nos
> itens fixos da grade. A aba **não** verifica repetições de
> artista, porque essa verificação precisa da leitura de ID3, que
> ainda não existe no núcleo. A própria aba diz isto ao operador,
> para ninguém confundir "0 problemas" com "tudo certo no ar".
