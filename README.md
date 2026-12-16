# GTFS Studio | Prefeitura de Itajaí

Painel de criação, edição, visualização e exportação de feeds GTFS (`.zip`) da Secretaria de Desenvolvimento Urbano e Habitação da Prefeitura de Itajaí.

---

## Estrutura de Pastas

```text
gtfs-studio/
├── index.html               # Interface principal do painel
├── README.md                # Instruções de uso e publicação
├── assets/
│   └── logo-pmi-branca.png  # Assinatura institucional branca PMI
├── css/
│   └── styles.css           # Identidade visual em Azul Del Rey e Branco
└── js/
    ├── storage.js           # Armazenamento local dos feeds (IndexedDB)
    ├── gtfs-engine.js       # Leitura e exportação GTFS (.zip), calendar_dates.txt e validação
    ├── map-editor.js        # Mapas Esri/OSM e edição de shapes e paradas (Leaflet + Geoman)
    └── app.js               # Controlador das telas, desfazer (Undo), arrastar paradas e visualizador
```

---

## Como rodar localmente (`localhost:8000`)

1. Extraia o `gtfs-studio.zip`.
2. Abra o terminal dentro da pasta `gtfs-studio` e execute:
   ```bash
   python -m http.server 8000
   ```
3. Acesse `http://localhost:8000` no navegador.
4. Na tela **Meus Feeds**, clique em **Adicionar Feed (.zip)** para carregar o arquivo GTFS e iniciar as edições.

---

## Funcionalidades Principais

- **Meus Feeds:** Gerencia os feeds GTFS salvos localmente a partir de arquivos `.zip`.
- **Criar GTFS:** Duplica um feed existente para atualização ou cria um projeto em branco.
- **Visualizar GTFS:** Abre qualquer feed salvo ou arquivo `.zip` no mapa para consultar os horários previstos em cada ponto de ônibus e visualizar o traçado (`shape`) e todas as paradas de cada viagem.
- **Linhas e Variações:**
  - Renomeação de `route_id` com atualização automática em cascata nas variações e horários.
  - Seleção visual de paradas sobre o traçado com reordenação por **arrastar e soltar** na lista lateral.
  - Edição direta de vértices do `shape` (ou desenho de novo traçado após excluir o atual).
  - **Desfazer (`Ctrl+Z`):** Reverte alterações em paradas, shapes, horários, linhas e pontos.
  - Tabela de horários editável mantida sempre em ordem crescente pelo horário de saída.
- **Configurações do Feed (`calendar_dates.txt`):** Cadastro de vigência, operadoras, calendários regulares, exceções e troca rápida de grade operacional para feriados.
