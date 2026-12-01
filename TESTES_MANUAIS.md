# Testes manuais — Fase 1

O que eu não consigo testar daqui (não controlo a janela do app real). Rode `npm run tauri dev` em `C:\dev\Editor_de_Video` e me diga o resultado de cada item (OK / falhou + print).

1. **Preview vertical:** no topo escolha "9:16". Importe um vídeo, ponha um título no topo e gere legendas. Exporte (1080×1920) e compare o vídeo com o preview: posições e tamanhos devem bater.
2. **Item 5 (Propriedades):** clique num clipe; clique na área vazia da faixa → o painel continua no clipe; Esc → desseleciona. Se o painel ainda "sumir" de outro jeito, grave um vídeo da tela.
3. **Item 6 (chroma):** clipe com fundo verde sozinho → aparece o aviso "Nada embaixo deste clipe". Clique em "Mover este clipe para uma trilha nova acima" e ponha uma imagem na trilha de baixo → a imagem aparece no lugar do verde, no preview e no exportado. Compare também as cores com um vídeo real seu.
4. **Item 9 (remover):** Ctrl+clique em 2 mídias usadas → "Remover (2)" → confirme → somem mídias e clipes; Ctrl+Z restaura. Os arquivos continuam no computador.
5. **Salvar e reabrir:** salve, feche, abra de novo → tudo igual (formato, efeitos, keyframes).
6. **Undo/Redo:** arraste um slider e aperte Ctrl+Z uma vez → volta tudo; Ctrl+Y refaz.
7. **Salvamento automático:** faça mudanças, espere 1 min sem salvar, feche o app pelo Gerenciador de Tarefas. Abra de novo → deve perguntar "Recuperar alterações".
8. **Exportar pelo botão:** teste MP4 Alta e WebM Leve; durante uma exportação, clique em Cancelar → mensagem "Exportação cancelada" e o arquivo incompleto some.
9. **Proxy:** importe um vídeo 4K → aparece "proxy…" e depois "proxy"; o preview fica fluido; a exportação sai em qualidade total.
10. **Esconder IA:** botão "🤖 IA" esconde/mostra; reabra o app → continua como deixou.
11. **Preview com muitos clipes:** com 20+ clipes, o play fica fluido? (minha medição foi inválida: o painel do navegador estava escondido).
12. **Atualizador:** testado por mim em 29/11 com um app de teste separado (0.2.90 → 0.2.91, chave de teste): o botão verde apareceu, baixou, instalou e reabriu na 0.2.91. Para você: com a 0.3.0 instalada, quando sair a próxima versão, o botão "⬆ Atualizar" aparece no topo.
13. **Item 12 (menu do botão direito):** clique com o botão direito na timeline, no preview e nos painéis → não aparece menu nenhum. Aperte Ctrl+P, Ctrl+R e F5 → nada acontece (a janela não imprime nem recarrega). No campo de texto do pedido para a IA, o botão direito ainda mostra recortar/copiar/colar.
14. **Linux:** AppImage e .deb abrem e exportam (não tenho Linux aqui).

## Correções da lista (Fases 2 e 3, feitas em 29/11)

15. **Item 2 (mudar de faixa):** crie uma 2ª trilha de vídeo (+ Trilha de vídeo). Arraste um clipe de vídeo para cima/baixo → ele muda de faixa (a faixa de destino fica com contorno azul). Faça o mesmo com um texto (Texto ↔ Legendas) e com um áudio (+ Trilha de áudio). Vídeo não entra em faixa de áudio nem de texto. Ctrl+Z desfaz o movimento inteiro.
16. **Item 4 (vários de uma vez):** Ctrl+clique em 3 clipes, ou arraste no vazio de uma faixa para desenhar uma caixa → "3 clipes selecionados". Arraste um deles → os 3 andam juntos. No painel, "Volume de todos" muda todos; Delete apaga todos; S divide todos no cursor; Ctrl+D duplica; Ctrl+A seleciona tudo.
17. **Item 8 (direto na timeline):** arraste um ou mais arquivos do Explorer do Windows e solte em cima de uma faixa → entram na biblioteca e na faixa, no ponto onde soltou (um depois do outro). Soltos fora da timeline, só entram na biblioteca. Da biblioteca: selecione vários (Ctrl+clique) e arraste → vão todos.
18. **Item 10 (atalhos):** botão "⌨ Atalhos" no topo → "Mudar" em "Dividir no cursor" → aperte C. Agora C divide e S não. Escolher uma tecla de outra ação troca as duas (aparece o aviso). Ctrl+P e F5 são recusados. Feche e abra o app → continua C. "Restaurar todos" volta ao padrão.
19. **Item 1 (separar áudio):** selecione um vídeo com som → "🔊 Separar áudio do vídeo" (ou Ctrl+Shift+A) → aparece o clipe de áudio com a onda, alinhado, e o vídeo fica mudo (sem som dobrado). Mova ou divida o vídeo → o áudio vai junto (🔗). "Desligar vídeo e áudio" solta os dois. Exporte e confira que o som está certo.
20. **Item 3 (picos do áudio):** um clipe numa faixa de áudio mostra a forma de onda. Dois cliques num pico → marcador amarelo nele. Selecione a música → "Marcar batidas automaticamente" (ajuste a sensibilidade). Arraste um clipe de vídeo perto de um marcador → encaixa nele. Marcador: clique = vai até ele; arrastar = move; dois cliques = apaga; M = marcador no cursor; Shift+→/← pula entre marcadores.
21. **Item 11 (animações):** num título ou legenda, escolha Pop, Deslizar da esquerda, Cair de cima e Zoom. Veja no preview e exporte: o movimento tem de ser igual nos dois.

## Ajustes do seu teste (29/11)

22. **Faixa nova:** com só uma faixa de vídeo, arraste um clipe para a faixa Texto (em cima) ou para a de áudio → aparece uma faixa de vídeo nova com o clipe.
23. **Dois cliques:** dois cliques em qualquer ponto de um clipe → o cursor vai para lá. (Alt + dois cliques num áudio = marcador no pico.)
24. **Empurrar:** arraste um vídeo para cima de outro → o outro é empurrado para depois, sem ficar por baixo. Arraste para o outro lado do vizinho → trocam de lugar.
25. **Botão direito num clipe:** menu com Ir até este ponto, Dividir aqui, Separar áudio, Desligar, Marcador no pico, Marcar batidas, Mover para faixa nova, Selecionar a faixa, Duplicar, Excluir.

## Ajustes do seu teste (30/11)

26. **Zoom no vídeo pelo teclado:** clique num vídeo na timeline e aperte **+** (aproxima 10%), **−** (afasta) e **0** (volta a 100%). Sem nada selecionado, vale para o vídeo de cima no cursor. Para escolher a parte que aparece, use Posição X/Y em "📐 Posição e animação". Ctrl+Z desfaz.
27. **Zoom da timeline:** **Ctrl +** e **Ctrl −**, **Ctrl + rodinha do mouse** em cima da timeline, ou os botões − e + ao lado do controle Zoom. O cursor (agulha) fica no mesmo lugar da tela.
28. **Borda verde do chroma key:** com "Remover cor de fundo" ligado, o contorno verde em volta da pessoa some (fica da cor dela). Se ainda sobrar um contorno, aumente **"Recortar borda"**. Exporte e confira que fica igual ao preview.
