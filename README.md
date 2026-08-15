# Bingo Fácil

Sistema de bingo feito com HTML, CSS e JavaScript puros

## Recursos

- Painel geral com status, premiação, última bola e histórico.
- Aba Cliente somente para visualização dos dados.
- Aba Servidor com sorteio digital, lançamento manual e modo automático.
- Proteção contra bolas repetidas e opção de desfazer a última chamada.
- Painel administrativo para configurar nome, sala, 75/90 bolas e premiação.
- Dados salvos no navegador e sincronizados entre abas abertas no mesmo navegador.
- Backup e restauração das configurações em JSON.
- Leitura automática de `bingo-data.json` no primeiro acesso.
- Chamada em tela cheia com letra e número gigantes para exibição em TV.
- Pop-up opcional, com ativação pelo painel e duração ajustável por barra entre 1 e 30 segundos.
- Narração opcional em português da letra e do número sorteado para acessibilidade.
- Repetição da última bola ou de todo o histórico, sem duplicar os números sorteados.
- Cancelamento de qualquer bola lançada manual ou automaticamente, permitindo sorteá-la novamente.
- Animação de máquina de bingo com manivela e bolas antes da revelação de cada novo sorteio.
- Controle para ativar ou desativar a animação da máquina sem alterar o funcionamento do pop-up.
- Máquina redesenhada com rotor, aro metálico, bolas em movimento, manivela, saída da bola e luzes de funcionamento.
- Cadastro de vários vencedores na mesma rodada, cada um com seu próprio tipo de premiação.
- Seleção do tipo no momento do anúncio: Cinquina, Uma linha, Duas linhas, Cartela cheia ou premiação personalizada.
- Celebração em tela cheia com papel picado, nome do vencedor, tipo do prêmio e anúncio por voz quando a narração estiver ativa.
- Sincronização imediata da modalidade com o painel do Cliente, inclusive quando ela é trocada no seletor do Servidor.
- Opção administrativa para exibir ou ocultar no Cliente a lista e a celebração dos ganhadores.
- Números sorteados mantidos acima dos ganhadores nos painéis de acompanhamento.

## Como anunciar um vencedor

1. Abra a aba **Servidor**.
2. No bloco **Anunciar vencedor**, digite o nome da pessoa.
3. Selecione o tipo conquistado, como **Cinquina** ou **Cartela cheia**.
4. Clique em **Celebrar vencedor**. Repita o processo para registrar outros vencedores.

O modo automático é pausado antes do anúncio. A celebração permanece na tela por 7 segundos, pode ser fechada pelo botão **×** ou pela tecla `Esc` e também aparece nas outras abas abertas. O tipo fica salvo junto de cada vencedor, mesmo se a regra da premiação for alterada depois. Ao iniciar uma nova rodada, todos os vencedores anteriores são removidos.

Crédito exibido no rodapé: **Desenvolvido por Guilherme Tangerina Gambin**.
- Layout responsivo para computador, tablet e celular.

## Publicação

O projeto não possui dependências ou etapa de compilação. O fluxo em `.github/workflows/pages.yml` publica automaticamente o conteúdo no GitHub Pages a cada envio para a branch `main`.

> Por ser uma hospedagem estática, o GitHub Pages não fornece banco de dados. Para sincronização entre computadores diferentes, conecte futuramente um serviço como Supabase ou Firebase.

## Estrutura do JSON

O arquivo `bingo-data.json` alimenta o primeiro acesso. Depois disso, o painel salva o estado no navegador. O mesmo formato é usado nos botões **Exportar backup** e **Importar backup** da Administração.
