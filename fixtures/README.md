# Fixtures — só texto, nunca áudio

Esta pasta guarda **exemplos de ficheiros `.txt`** (mapas comerciais
e grades musicais) para testar o parser do `radio-core`, a validação
do Make It! e o fluxo de publicação sem precisar de áudio real.

## O que há aqui

| Ficheiro | Conteúdo |
|---|---|
| `mapas/2026-12-08-seg.txt` | O exemplo 06:00–08:00 do manual oficial do Playlist Digital 5. É o caso de teste nº 1 do parser (ver `docs/FORMATO-TXT.md` §5). |
| `mapas/exemplo-dia-completo.txt` | Um dia inteiro de breaks (06:00–22:00), com `TEMP`, `TRILHA:01` e `TEXTO:02`. |
| `grades/seg.txt` | Grade musical de segunda-feira em blocos, com metas por estilo e regras de repetição. |

## O que NUNCA entra aqui

**Nenhum ficheiro de áudio** (`.mp3`, `.wav`, `.flac`, `.ogg`, `.opus`,
`.m4a`, `.wma`, `.aac`) — nem músicas, nem spots, nem vinhetas. O
`.gitignore` da raiz bloqueia essas extensões. Os testes usam estes
`.txt` e, quando precisarem de áudio, usam ficheiros gerados
localmente (ex.: tons de teste) que nunca são commitados.
