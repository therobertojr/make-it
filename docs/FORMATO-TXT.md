# Formato do mapa / grade em `.txt`

> **Adaptado de `docs/formato-mapa-txt.md` (raiz do projeto), que é a
> especificação canónica da gramática.** Este documento é a cópia de
> trabalho do Make It!: tem a gramática completa, a tabela de códigos
> e os exemplos de que o editor precisa. Em caso de conflito entre os
> dois documentos, **vale o documento da raiz** — e a divergência deve
> ser corrigida no mesmo commit.
>
> Fonte original: `guia-design-automacao-radio.md` §5.1. O parser do
> `radio-core` (partilhado pelo Play It! e pelo Make It!) implementa
> exatamente o que está aqui.
>
> **Princípio:** o `.txt` é o contrato. O operador monta mapa e grade
> no Bloco de Notas se quiser; o Make It! é só um editor mais
> confortável do mesmo ficheiro. O Play It! lê o `.txt` puro, sem
> precisar do Make It! instalado.

> ✅ **Confirmado com a emissora em 08/12/2026:** os códigos
> `VH` / `VHC` / `HC` são os códigos usados na emissora. O código `TEMP` (temperatura) foi descontinuado em 08/12/2026 e já não resolve — mapas com `TEMP` dão um aviso de validação.
> §2.5 (ex.: `VHTV`, `VHTVP1`, `VHTVP2`).

---

## Índice

1. [Ficheiros](#1-ficheiros)
2. [Mapa comercial — gramática](#2-mapa-comercial--gramática)
3. [Grade musical (.txt semanal)](#3-grade-musical-txt-semanal)
4. [Regras do parser (implementação)](#4-regras-do-parser-implementação)
5. [Testes do parser (casos mínimos)](#5-testes-do-parser-casos-mínimos)
6. [Validação antes de ir ao ar (o que o Make It! verifica)](#6-validação-antes-de-ir-ao-ar-o-que-o-make-it-verifica)

---

## 1. Ficheiros

Um ficheiro por dia, na pasta `Mapas/` (comerciais) e `Grades/`
(musical):

```text
Mapas/
  2026-12-08-seg.txt          ← mapa comercial do dia
  2026-12-08-seg-musical.txt  ← grade musical do dia (ou grade semanal)
Grade-Semanal/
  seg.txt  ter.txt  qua.txt  qui.txt  sex.txt  sab.txt  dom.txt
```

Ficheiros no disco (exemplo do guia §7):

```text
~/Radio/  (ou C:\Radio\ no Windows)
  Musicas_FM/  Vinhetas/  Comerciais/  Trilhas/  HoraCerta/  Textos/
  Mapas/2026-12-08-seg.txt
  Grades/Semanal/seg.txt
  Gravacoes/2026-12-08/2026-12-08_06-00-00_mix.mp3
  radio.db            ← SQLite
  pastas.json         ← espelho legível das pastas registadas
```

### 1.1 Nome do ficheiro do mapa

Use o padrão `AAAA-MM-DD-<dia>.txt` — ex.: `2026-12-08-seg.txt`.
O Play It! escolhe o mapa do dia por esta data. Um mapa com o nome
errado (ex.: sem a data) pode ser ignorado — confirme o padrão exato
na configuração do Play It! da emissora.

### 1.2 Codificação e fim de linha

- Texto puro (UTF-8, sem BOM).
- Fim de linha `LF` ou `CRLF` — o parser aceita os dois (o Bloco de
  Notas do Windows escreve `CRLF`; o editor do Linux escreve `LF`).
- Sem formatação: nada de negrito, cores ou tabelas. É texto.

---

## 2. Mapa comercial — gramática

### 2.1 Sintaxe

```text
# Comentário — linha que começa com # é ignorada
# Formato: HH:MM <item>[, <item> ...]
# item = código numérico (comercial) | VH | VHC | HC | TRILHA:<codigo> | TEXTO:<codigo> | MUS:<codigo>
```

- Uma linha por horário de break; os itens são tocados na ordem em
  que aparecem, separados por vírgula (espaços opcionais).
- Aceitar `HH:MM` e `H:MM` (ex.: `6:00` vale como `06:00`).
- Linhas vazias e linhas `# comentário` são ignoradas.
- Um horário pode repetir-se; **a ordem das linhas é a ordem de
  execução**.
- Código desconhecido → aviso de validação, item marcado a vermelho,
  **não** quebra o resto do mapa.
- Ficheiro em falta no horário → o Play It! salta o item e regista no
  log; o Make It! mostra "em falta" antes de ir ao ar.

### 2.2 Códigos reservados

| Código | Significado | Resolução |
|---|---|---|
| `VH` | Vinheta de hora / vinheta genérica | Pasta `Vinhetas/` — sorteio ou ficheiro `VH.mp3` |
| `VHC` | Vinheta de hora certa | Pasta `Vinhetas/` |
| `HC` | Hora certa (voz) | Pasta `HoraCerta/` — ficheiros `HH` + `MM` |
| `55`, `23`… | Comercial / spot por código numérico | Pasta `Comerciais/` — ficheiro cujo nome começa pelo código, ex.: `0055 - Cliente X.mp3` |
| `MUS:<codigo>` | Música por código **[proposta]** | Pasta `Musicas/` |
| `TRILHA:<codigo>` | Trilha | Pasta `Trilhas/` |
| `TEXTO:<codigo>` | Texto ao vivo (`.rtf`/`.txt`) | Pasta `Textos/` |

**Sobre os códigos marcados `[proposta]`:** `MUS:<codigo>` é uma
inferência de design — não é um facto publicado de outro sistema de
automação — e está marcado como tal no guia. Funciona no parser e no editor,
mas se a emissora não usar músicas por código no mapa, o prefixo
simplesmente não é usado. Não invente outros prefixos sem atualizar
esta tabela e a gramática.

**Sobre `VH` / `VHC` / `HC`:** são os códigos usados na
emissora. São o ponto que mais precisa de confirmação com a
emissora (ver o aviso no topo deste documento). Se a emissora usar
códigos diferentes, esta tabela muda primeiro — e só depois o código.

**Sobre `TEMP` (descontinuado em 08/12/2026):** a emissora não usa
leitura de temperatura; o código deixou de resolver e deixou de ser
um código padrão, mas continua reservado para não poder ser recriado
com outro significado. Mapas com `TEMP` dão um aviso de validação
("código descontinuado") e o item é descartado, sem quebrar o mapa.

**Sobre os códigos numéricos:** o código é a chave; a pasta
registada resolve código → ficheiro. O ficheiro chama-se, por
exemplo, `0055 - Cliente X.mp3` (código com zeros à esquerda + nome
do cliente). O zero à esquerda é convenção de organização, não
obrigação do parser: o que o parser vê é o número `55` no mapa, e
quem resolve é a pasta registada.

### 2.3 Exemplo — mapa de exemplo 06:00–08:00

```text
06:00 VH, 55, 23, VH, 62, 12, VH, 42, VHC, HC
06:15 VH, 45, HC, 18, 03, VHC, HC
06:30 VH, 23, 62, 12, 42, 55, VHC, HC
08:00 VH, 23, 62, 12, 42, 55, VHC, HC
```

Às 08h00 o sistema toca uma vinheta `VH`, os comerciais `23`, `62`,
`12`, `42`, `55` e a vinheta de hora certa `VHC` junto com `HC`.
**O código numérico é a chave; a pasta registada resolve código →
ficheiro.**

Este exemplo é também o ficheiro `fixtures/mapas/2026-12-08-seg.txt`
deste repositório — e o caso de teste nº 1 do parser (§5).

### 2.4 Exemplo comentado — um dia na emissora

```text
# Mapa comercial — segunda-feira, 2026-12-08
# Pasta Comerciais/: o nome do ficheiro começa pelo código (0055 - Cliente X.mp3)

06:00 VH, 55, 23, VH, 62, 12, VH, 42, VHC, HC
06:15 VH, 45, HC, 18, 03, VHC, HC
07:00 VH, 12, 42, 55, 23, 62, VHC, HC
07:30 VH, 23, 62, VHC, HC
08:00 VH, 23, 62, 12, 42, 55, VHC, HC
12:00 VH, 55, 23, TRILHA:01, TEXTO:02, VHC, HC
18:00 VH, 62, 12, 42, VHC, HC
```

Este exemplo é o ficheiro `fixtures/mapas/exemplo-dia-completo.txt`
(versão alargada, 06:00–22:00).

---

### 2.5 Códigos personalizáveis

**Confirmado pelo Roberto em 08/12/2026:** os códigos da emissora são
os padrões `VH` / `VHC` / `HC` — mas têm de ser
personalizáveis. O uso típico são vinhetas sazonais: no verão, uma
pasta própria sob o código `VHTV`, e vinhetas de passagem `VHTVP1`,
`VHTVP2`, etc. No inverno, o equivalente seria `VHTI`.

Os códigos personalizados vivem num ficheiro JSON, `codigos.json`,
ao lado dos mapas (o `radio-core` lê-o com
`RegistroCodigos::carregar_de_ficheiro`; o exemplo completo está em
`radio-core/fixtures/codigos-exemplo.json`):

```json
{
  "versao": 1,
  "personalizados": [
    {
      "codigo": "VHTV",
      "descricao": "Vinhetas de verão — sorteio na pasta",
      "tipo": "PastaSorteio",
      "pasta": "Vinhetas/Verao",
      "padrao_arquivo": null,
      "modo": "SorteioNaPasta"
    },
    {
      "codigo": "VHTVP1",
      "descricao": "Vinheta de passagem de verão 1",
      "tipo": "Vinheta",
      "pasta": "Vinhetas/Verao",
      "padrao_arquivo": "passagem1.mp3",
      "modo": "FicheiroExato"
    },
    {
      "codigo": "VHTVP2",
      "descricao": "Vinheta de passagem de verão 2",
      "tipo": "Vinheta",
      "pasta": "Vinhetas/Verao",
      "padrao_arquivo": "passagem2.mp3",
      "modo": "FicheiroExato"
    }
  ]
}
```

**Campos:** `codigo` (o código no mapa); `descricao` (texto para o
operador); `tipo` (`Vinheta` | `VinhetaHora` | `HoraCerta` |
`Comercial` | `Musica` | `Trilha` | `Texto` |
`PastaSorteio`); `pasta` (relativa à pasta da rádio, ex.:
`Vinhetas/Verao`); `padrao_arquivo` (ficheiro exato dentro da pasta,
só no modo `FicheiroExato`; `null` nos outros modos);
`modo` (`FicheiroExato` — toca esse ficheiro; `SorteioNaPasta` —
sorteia um ficheiro da pasta a cada execução; `SequencialNaPasta` —
toca os ficheiros por ordem).

**Regras de validação:** só letras `A–Z` e dígitos `0–9`, no máximo
10 caracteres, sem espaços (minúsculas são normalizadas para
maiúsculas). Não pode colidir com `VH` / `VHC` / `HC` / `TEMP`, nem
ser só numérico — códigos só com dígitos são comerciais.

**Como o Play It! resolve:** ao encontrar `VHTV` no mapa, procura o
código no registro; se existir, resolve pasta + modo (sorteio na
pasta `Vinhetas/Verao`, ou o ficheiro exato `passagem1.mp3` para
`VHTVP1`). Se o código **não** estiver no registro, o parser dá o
erro não-fatal de sempre — “Código desconhecido” — e o item é
descartado sem quebrar o resto do mapa. A validação pré-ar do Make
It! assinala-o como desconhecido se faltar no registro.

**Como criar/editar (Make It! — tela “Cadastro de Códigos”, futura):**
é esta tela que vai escrever o `codigos.json`: um formulário com os
campos acima, com a validação aplicada ao guardar, e a lista dos
códigos existentes com a pasta e o modo de cada um. Até essa tela
existir, o `codigos.json` edita-se à mão — o formato é o mesmo que
a tela vai escrever.

Exemplo de mapa com códigos personalizados:

```text
08:00 VHTV, 55, VHTVP1, VHC, HC
```

## 3. Grade musical (`.txt` semanal)

O operador pode escrever a grade item a item (`06:05 MUS:1234`) se
quiser controlo total, ou por blocos com regras de sorteio. O Make It!
só precisa de gerar o mesmo ficheiro.

### 3.1 Sintaxe de blocos

```text
# seg.txt — blocos musicais de segunda-feira
# BLOCO HH:MM-HH:MM | PASTA=<nome> | REGRA=<regra> | META=<estilo>:<n>
# REGRA: sorteio | sequencial | sem_repetir_2h | sem_repetir_artista_1h

BLOCO 06:00-09:00 | PASTA=Musicas_FM | REGRA=sem_repetir_artista_1h | META=sertanejo:40%,pop:30%,mpb:30%
BLOCO 09:00-12:00 | PASTA=Musicas_FM | REGRA=sorteio
BLOCO 12:00-13:00 | PASTA=Musicas_FM | REGRA=sequencial
```

| Campo | Obrigatório | Significado |
|---|---|---|
| `BLOCO HH:MM-HH:MM` | Sim | Intervalo do bloco. O fim é exclusivo: `06:00-09:00` cobre até às 09:00. |
| `PASTA=<nome>` | Sim | Código curto da pasta registada (ex.: `MUS_FM`). |
| `REGRA=<regra>` | Não (por defeito: `sorteio`) | Como escolher as músicas: ver a tabela abaixo. |
| `META=<estilo>:<n>,...` | Não | Metas por estilo, em percentagem. Têm de somar 100%. |

**Regras de sorteio:**

| Regra | Significado |
|---|---|
| `sorteio` | Escolha aleatória dentro da pasta (sorteio determinístico e auditável: mesma semente + mesmas regras = mesma grade). |
| `sequencial` | Toca os ficheiros por ordem (alfabética ou de cadastro). |
| `sem_repetir_2h` | Não repete a mesma música dentro de 2 horas. |
| `sem_repetir_artista_1h` | Não repete o mesmo artista dentro de 1 hora. |

**Metas por estilo:** `META=sertanejo:40%,pop:30%,mpb:30%` quer dizer
que, em 10 músicas do bloco, cerca de 4 são sertanejo, 3 pop e 3 MPB.
O estilo vem do género (ID3) da música, guardado no cadastro. As
metas têm de somar 100% — o editor do Make It! recusa o bloco se não
somarem.

**Blocos e buracos:** se houver um intervalo sem bloco (ex.: nada
entre as 13:00 e as 18:00), o Play It! preenche com sorteio
automático — mas a validação do Make It! assinala o buraco como
aviso. O ideal é cobrir o dia inteiro com blocos. Dois blocos do
mesmo dia não se podem sobrepor.

### 3.2 Grade item a item (controlo total)

```text
# Grade musical — segunda-feira, 2026-12-08 (itens fixos)
06:05 MUS:1234
06:09 MUS:0871
06:13 VH
06:14 MUS:0452
```

Um item fixo toca exatamente àquela hora, aconteça o que acontecer
com os blocos. Útil para estreias, pedidos de ouvintes ou músicas
que têm de tocar a uma hora certa. O prefixo `MUS:` está marcado
como **[proposta]** (ver §2.2).

---

## 4. Regras do parser (implementação)

Partilhar o mesmo código no Play It! e no Make It! (o parser vive no
`radio-core`, não em cada app):

1. Ignorar linhas vazias e `# comentário`; aceitar `HH:MM` e `H:MM`.
2. Um horário pode repetir-se; a ordem das linhas é a ordem de
   execução.
3. Código desconhecido → erro com nº da linha na validação, item
   marcado, sem quebrar o resto do mapa.
4. Ficheiro em falta → Play It! salta e regista; Make It! assinala
   "em falta" antes de ir ao ar.
5. O Make It! lê e escreve estes `.txt` **sem os reformatar
   destrutivamente** (preservar comentários e ordem). Exportar também
   `.json` para o Play It! e `.csv` para conferência.

---

## 5. Testes do parser (casos mínimos)

Estes casos vêm do guia §8.4, Prompt 1 — o parser tem de passar em
todos:

1. O exemplo das 06:00–08:00 do mapa de exemplo (§2.3)
   é lido sem erros, na ordem, com os códigos certos por horário.
2. Linhas `# comentário` e linhas vazias são ignoradas.
3. `6:00` é aceite como `06:00`.
4. Código desconhecido (ex.: `ZZ`) devolve erro com o nº da linha e
   não impede a leitura do resto do mapa.
5. Um `.txt` escrito pelo Make It! é lido pelo parser sem alterações
   — ida e volta sem perda de comentários nem de ordem.

---

## 6. Validação antes de ir ao ar (o que o Make It! verifica)

- Comerciais sem ficheiro na pasta registada.
- Repetições de artista/música dentro da janela da regra do bloco.
- Buracos na grade (blocos sem cobertura).
- Códigos desconhecidos.

Mensagem de exemplo: "Esta grade tem 3 comerciais sem ficheiro e 1
repetição de artista em 40 min" — com um clique para corrigir.

> **Nota de honestidade (scaffold):** neste momento, a aba de
> Validação do Make It! verifica formato, códigos desconhecidos,
> pastas registadas e buracos — mas **não** verifica ficheiros em
> falta nem repetições, porque essas verificações precisam da
> resolução código → ficheiro e do índice do acervo no `radio-core`
> (TODO nº 3 e 4 do README.md §10). A própria aba diz isto ao
> operador, para ninguém confundir "0 problemas" com "tudo certo
> no ar".
