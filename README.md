# GTFS Studio — Painel GIS & Builder 100% Online / Local

Painel web completo para criar, editar, validar e exportar feeds GTFS (`.zip`) diretamente no navegador — **sem backend pago e sem planilhas/GeoJSON externos**.

Já vem pré-carregado com o feed base atual (`data/default_feed.json`: 31 linhas, 63 variações, 527 pontos de ônibus e 2.194 viagens).

---

## Estrutura de Pastas

```text
gtfs-studio/
├── index.html               # Interface principal do painel
├── README.md                # Este guia
├── css/
│   └── styles.css           # Layout da barra lateral, tabelas e ícones de ponto de ônibus
├── js/
│   ├── storage.js           # Persistência no navegador (IndexedDB) + carga do Feed Base
│   ├── gtfs-engine.js       # Engenharia reversa (.zip -> painel), exportação (.zip), ordenação e validador
│   ├── map-editor.js        # Editor GIS online (Leaflet + Leaflet-Geoman) com ícones de ponto de ônibus
│   └── app.js               # Controlador da interface (Meus Feeds, Criar GTFS, Linhas/Variações, Horários, Stops, Configs)
└── data/
    └── default_feed.json    # Feed atual já convertido e pronto em "Meus Feeds"
```

---

## Como rodar localmente (`localhost:8000`)

1. Extraia o `gtfs-studio.zip`.
2. Abra o terminal dentro da pasta `gtfs-studio` e rode:
   ```bash
   python -m http.server 8000
   ```
3. Acesse `http://localhost:8000`.

---

## Principais Recursos

- **Meus Feeds:** Lista todos os feeds salvos no navegador (IndexedDB), permitindo abrir, duplicar, renomear, baixar GTFS `.zip`, salvar backup `.json` ou restaurar o Feed Base original.
- **Criar GTFS:** Clone um feed existente para atualizações rápidas ou comece um projeto do zero.
- **Editar GTFS (.zip) — Engenharia Reversa:** Faça upload de qualquer arquivo GTFS `.zip` para reconstruir linhas, variações, shapes, pontos e tabelas de horários editáveis.
- **Renomeação em Cascata Padrão:** Ao alterar o `route_id` de uma linha, todas as variações, shapes e horários vinculados são atualizados automaticamente.
- **Editor GIS Online (Leaflet + Leaflet-Geoman):**
  - **Selecionar Paradas:** Ícones de ponto de ônibus numerados na ordem da viagem (`1, 2, 3...`).
  - **Shape Inteligente:** Botão único que alterna automaticamente entre **Editar Shape** (quando já existe traçado) e **Desenhar Shape** (quando o shape atual é excluído ou inexistente).
- **Tabela de Horários Editável:** Edição inline sempre mantida em **ordem crescente pelo horário de saída**.
- **Pontos de Ônibus (Stops):** Crie ou arraste pontos diretamente no mapa com atualização automática em todas as viagens.
