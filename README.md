# GTFS Studio | Prefeitura de Itajaí

Painel de criação, edição, visualização e exportação de feeds GTFS (`.zip`) da Secretaria de Desenvolvimento Urbano e Habitação da Prefeitura de Itajaí.

---

## Estrutura de Pastas

```text
gtfs-studio/
├── index.html          # Interface principal do painel
├── README.md           # Instruções de uso e publicação
├── assets/
│   └── logo-pmi.png    # Logo oficial PMI (azul e branco com fundo transparente)
├── css/
│   └── styles.css      # Identidade visual em Azul Del Rey e Branco
└── js/
    ├── storage.js      # Armazenamento local dos feeds (IndexedDB)
    ├── gtfs-engine.js  # Leitura/exportação GTFS (.zip), validação e utilitários de horário
    ├── map-editor.js   # Mapas vetoriais (OpenFreeMap/MapLibre) e edição Leaflet + Geoman
    └── app.js          # Controlador das telas, desfazer (Undo), drag-and-drop e visualizador
```

---

## Como rodar localmente (`localhost:8000`)

1. Extraia o `gtfs-studio.zip`.
2. Abra o terminal dentro da pasta `gtfs-studio` e execute:
   ```bash
   python -m http.server 8000
   ```
3. Acesse `http://localhost:8000` no navegador.

---

## Destaques

- **Meus Feeds:** Carregamento direto por arquivo `.zip`.
- **Mapa Vetorial Nítido:** Usa **OpenFreeMap Positron** (MapLibre GL dentro do Leaflet), mantendo nitidez total mesmo nos zooms mais altos (com fallback para OSM Claro, OpenStreetMap e Satélite Esri).
- **Tabela de Horários:** Digitação direta de partida e chegada (aceita `06:20`, `0620`, `620`, `20` ou `24:30` e formata automaticamente ao sair do campo), botão **Ordenar** para organizar por horário de saída sem interromper a edição, e navegação rápida com `Tab` e `Enter`.
- **Verificação Local Detalhada:** Aponta erros e avisos com nome da linha, variação, calendário e horário (velocidade média irreal, duplicidades, paradas sobrepostas, distância da parada até o shape, datas/vigência). Para publicação oficial, valide o `.zip` final no **MobilityData GTFS Validator**.
- **Desfazer (`Ctrl+Z`):** Reverte alterações em paradas, shapes, horários, linhas e pontos.
