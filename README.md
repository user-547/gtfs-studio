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
    ├── gtfs-engine.js  # Leitura/exportação GTFS (.zip), duração padrão, retorno e verificação
    ├── map-editor.js   # Mapas vetoriais (OpenFreeMap/MapLibre) e edição Leaflet + Geoman
    └── app.js          # Controlador das telas, desfazer (Undo), drag-and-drop e visualizador
```
---

## Destaques

- **Meus Feeds:** Carregamento direto por arquivo `.zip` (sem botões duplicados).
- **Mapa Vetorial Nítido:** Usa **OpenFreeMap Positron** (MapLibre GL dentro do Leaflet), mantendo nitidez total mesmo nos zooms mais altos (com fallback para OSM Claro, OpenStreetMap e Satélite Esri).
- **Tabela de Horários Revisada:**
  - Digitação direta em `HH:MM` (sem seletor de relógio e sem perda de foco ao digitar).
  - **Duração padrão por variação:** calcula a chegada automaticamente e permite aplicar a todos os horários com um clique (permitindo ajustes manuais individuais).
  - **Retorno automático:** ao adicionar um horário, puxa a próxima chegada correspondente do outro sentido (IDA <-> VOLTA).
- **Verificação Local Detalhada:** Aponta erros e avisos com nome da linha, variação, calendário e horário (velocidade média irreal, duplicidades, paradas sobrepostas, distância da parada até o shape, datas/vigência). Para publicação oficial, valide o `.zip` final no **MobilityData GTFS Validator**.
- **Desfazer (`Ctrl+Z`):** Reverte alterações em paradas, shapes, horários, linhas e pontos.
