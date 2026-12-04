# Como a IA projeta o desmatamento

Uma explicação visual e interativa de como modelos de risco de desmatamento são treinados e usados, em um diorama 3D com quatro passos:

1. **Floresta** — o território começa 100% florestado.
2. **Pistas** — você liga rodovia, agricultura e urbanização e vê a floresta recuar na hora.
3. **Aprendizado** — você mostra o histórico e a IA aprende os padrões da dinâmica.
4. **Futuro** — a projeção até 2040, com linha do tempo e corte raso das árvores.

A proposta é mostrar a IA como **aliada da projeção**: você olha o histórico, escolhe as pistas e ensina o modelo a reconhecer como o desmatamento avança.

Tudo acontece em um único quadrado 3D. O cenário é **100% ilustrativo**: não usa mapa real, números reais, bases externas nem dados do pipeline.

## Como abrir

Abra `index.html` no navegador:

```text
file:///C:/Users/FerreiraF1/Documents/Modelo_Visual_Linha_de_Base/index.html
```

Mantenha os quatro arquivos juntos na mesma pasta:

- `index.html`
- `app.js`
- `three.min.js`
- `OrbitControls.js`

Funciona offline, sem servidor e sem instalação. É preciso WebGL habilitado (Chrome, Edge ou Firefox).

## Como usar

- **Girar:** arraste com o mouse ou o dedo.
- **Aproximar:** use a roda do mouse ou o gesto de pinça.
- **Floresta:** veja o ponto de partida, sem desmatamento.
- **Pistas:** use os botões **Rodovia**, **Agricultura** e **Urbanização**, no cartão ao lado do mapa. Nenhuma pista vem marcada por padrão; escolha pelo menos uma para continuar. Combine os cenários como quiser: a floresta é desmatada **na hora**.
- **Risco:** toque em **“Ensinar com o passado”**. A IA compara os exemplos, aprende os padrões e calcula o mapa de risco.
- **Futuro:** ao terminar o aprendizado, a página já abre o futuro e inicia a projeção automaticamente, com a barra **Passado ↔ Futuro** visível. Arraste a barra para comparar. As árvores são cortadas da borda para dentro: viram tronco baixo, desaparecem e dão lugar ao próximo corte.
- O cartão **“Onde isso pode ser usado”** fica sempre visível no passo do futuro.
- Atalhos: **← / →** mudam de passo, **R** reinicia.
- **Tela cheia:** botão no canto superior direito.
- **GitHub e LinkedIn:** links no topo e no rodapé.

### No celular

- O layout vira uma coluna: primeiro o mapa 3D, depois o cartão com o texto e os botões das pistas.
- Os botões se reorganizam em duas linhas e a barra do futuro se adapta à largura da tela.
- Gire o mapa com um dedo e aproxime com o gesto de pinça.

## O que o modelo ilustra

- A **borda da agricultura** e a **borda urbana** pesam mais no risco do que a beira da rodovia.
- A rodovia abre uma frente longa, porém mais fraca; a agricultura concentra a expansão.
- O **corredor entre rodovia e agricultura** concentra risco.
- A expansão é **por contágio**: quando uma frente de desmatamento se aproxima de outra, a faixa fina de floresta entre elas tem mais risco e é removida mais rápido.
- A agricultura e a urbanização abrem **corredores em espinha de peixe**: uma espinha principal avança e ramos laterais criam blocos de clareira. Isso fica mais visível quando só uma dessas pistas está ligada.
- O **relevo 3D** modula: áreas planas perdem mais cedo; encostas íngremes resistem.
- O mapa de risco é recalculado **apenas com as pistas selecionadas** e destaca a floresta remanescente, não as áreas já abertas.
- A história começa com **floresta contínua**; o desmatamento aparece ao longo das pistas, sem clareiras isoladas em áreas sem relação com elas.
- A agricultura é um **mosaico de talhões**; a urbanização é uma **malha de quadras** com casas, ruas, praças e árvores.
- O **futuro** vai de 2024 a 2040 e usa corte raso: as árvores da borda viram troncos baixos e depois desaparecem, avançando para dentro da floresta.
- O fechamento mostra **onde esses mapas podem ser usados**: fiscalização, cadeias de suprimentos, carbono/finanças verdes e planejamento territorial.

> **Risco não é destino.** O mapa não diz onde o desmatamento vai acontecer; ele mostra onde o risco de ser desmatado é mais alto.

## Como editar

- Os textos dos quatro passos ficam no objeto `STEPS`, no início do `app.js`.
- As pistas padrão, o relevo e o histórico são gerados em `buildWorld()`.
- O histórico é reconstruído em `buildHistory()` com as pistas selecionadas.
- Os limites `HISTORY_MIN_HAZARD` e `FUTURE_MIN_RISK` evitam desmatamento em áreas sem relação com as pistas.
- A função `contagionScore()` dá mais peso às células cercadas por áreas já abertas, simulando o encontro das frentes.
- Os corredores em espinha de peixe são gerados em `generateBranchField()` e aplicados em `buildHistory()`, `computeRisk()` e `computeProjection()`.
- Os pesos do risco ficam em `computeRisk()`.
- O horizonte do futuro é `YEAR_FUTURE_END` (2040) e a velocidade da animação está em `playFuture()`.
- O corte raso do futuro fica em `updateTrees()` e `updateGroundColors()`.
- A aparência e o layout estão no bloco `<style>` do `index.html`.

## Autor

Criado por **Felipe Ferreira**:

- GitHub: [github.com/felipefalexandre](https://github.com/felipefalexandre)
- LinkedIn: [linkedin.com/in/felipe-ferreira-2240631b6](https://www.linkedin.com/in/felipe-ferreira-2240631b6/)

Conteúdo e código gerados com apoio de IA; revise antes de usar.

## Publicar no GitHub Pages

O projeto é estático e não precisa de build. A forma mais simples é publicar direto da branch `main`, na raiz do repositório.

1. Crie um repositório público chamado `modelo-visual-desmatamento-ia` em [github.com/new](https://github.com/new).
2. Na pasta do projeto, envie os arquivos.

Se o repositório local já estiver inicializado, como neste projeto, basta conferir o remote e fazer o push:

```bash
git remote set-url origin https://github.com/felipefalexandre/modelo-visual-desmatamento-ia.git
git push -u origin main
```

Se estiver começando do zero:

```bash
git init -b main
git add .
git commit -m "Publica explicação visual sobre projeção de desmatamento com IA"
git remote add origin https://github.com/felipefalexandre/modelo-visual-desmatamento-ia.git
git push -u origin main
```

3. No GitHub, abra **Settings → Pages**.
4. Em **Source**, selecione **Deploy from a branch**.
5. Escolha a branch `main` e a pasta `/ (root)`.
6. Salve e aguarde alguns instantes.

O endereço público ficará:

```text
https://felipefalexandre.github.io/modelo-visual-desmatamento-ia/
```

O arquivo `.nojekyll` já está incluído para o GitHub Pages servir os arquivos diretamente, sem processamento do Jekyll.

Se você usar outro nome de repositório, troque apenas o final da URL. Também é possível publicar em uma pasta `docs/`, selecionando `/docs` como pasta de publicação.

## Observação

Este material explica o **conceito** de treino de modelos para simular risco de desmatamento. Ele não calcula um produto oficial, não representa uma região real e não substitui a validação quantitativa do modelo.
