# FpsOG Community · Atendimento

Use Node 22.13+ (recomendado 24), npm ci, npm test e npm start. Uma única instância por banco SQLite.

## Railway

- Mantenha DISCORD_TOKEN e TICKET_CATEGORY_ID. STAFF_ROLE_ID substitui o cargo de equipe original se definido. Use o ID de um cargo deste servidor.
- Monte um volume persistente no serviço de tickets em /data. O bot usa RAILWAY_VOLUME_MOUNT_PATH/tickets.sqlite automaticamente. Para outro caminho, defina TICKET_DB apontando para um arquivo em diretório existente no volume. Sem volume, um deploy pode perder tickets e vínculos de reabertura.
- Defina LOG_CHANNEL_ID para um canal privado da equipe. Se todos puderem ver o canal, o bot omite o envio. Revise os demais cargos com acesso.
- Permita ao bot gerenciar canais e permissões, ver canais, ler histórico, enviar mensagens, incorporar links e anexar arquivos. Os emojis vêm do servidor e são omitidos se indisponíveis.
- Opcionalmente ative Message Content Intent no portal Discord antes de definir TICKET_TRANSCRIPTS=true. O arquivo HTML enviado ao cliente inclui até 500 mensagens recentes, sem baixar anexos. Não registre notas internas no ticket.
- Use /ticket-painel como gestor e remova o painel anterior depois de testar. /ticket-stats mostra totais para a equipe. O botão de encerrar antigo continua funcionando em canais com tópico original.

## Operação

Um ticket por cliente e categoria. A equipe assume, prioriza e pode avisar o cliente sem intervalo obrigatório. Cliente ou equipe encerram com motivo. Com mensagens privadas bloqueadas o canal permanece aberto. Oriente o cliente a liberar mensagens e tente novamente. Se necessário, a equipe pode remover o canal manualmente sem recibo.

O resumo privado permite abrir um canal vinculado em até 24 h com o pedido original. A conversa anterior não é reproduzida. A prioridade alta vem primeiro na fila. Em cada faixa vale a ordem de abertura. A cada 15 minutos o bot verifica até 20 tickets vencidos, avisa após 24 h sem atividade e encerra após mais 24 h sem resposta. O texto do pedido e o motivo são removidos do SQLite após 30 dias do fechamento. IDs e datas ficam para estatísticas. Mensagens no Discord seguem a retenção do servidor.

## Atalhos no canal do ticket

Os comandos vêm ativos por padrão. Ative Message Content Intent em Bot no Discord Developer Portal. Para desativar os atalhos, use TICKET_COMMANDS=false. O histórico é opcional.

- Cliente e equipe podem usar !ajuda e !fechar [motivo]. Quem usa !fechar tem dois minutos para confirmar ou cancelar. O botão Encerrar pede o motivo em um formulário de confirmação.
- Equipe pode usar !assumir, !prioridade (alterna alta e normal), !nome novo nome ou !renomear novo nome e !avisar [mensagem].
- Novos canais usam categoria e nome de usuário. A identificação interna continua pelo ID do canal. Mantenha o tópico original para a recuperação de tickets e o acompanhamento de atividade.

## Equipe

- !info ou botão Fila consulta a posição atual sem atualizar todos os canais. Fora da fila, mostra a situação da conversa.
- !assumir e !transferir @atendente avisam o cliente por DM. !liberar devolve o ticket à fila.
- !add @membro dá acesso ao histórico da conversa. !remover @membro revoga esse acesso. !trancar pausa a escrita do cliente e o prazo de inatividade. !destrancar libera o envio e reinicia o prazo. Administradores do Discord ignoram restrições de canal.
- !historico envia ao privado do atendente até dez protocolos anteriores com data e categoria.
- !salvar pedido Qual é o número do seu pedido? cria uma resposta para toda a equipe. !r lista atalhos, !r pedido envia a resposta, !apagar pedido remove o texto. Os comandos escritos no canal são visíveis aos participantes.
- /ticket-stats mostra um painel privado sob demanda com até 12 pendências, média da primeira resposta e os cinco responsáveis com mais encerramentos manuais. A média considera a primeira mensagem de equipe ou resposta rápida registrada. Inatividade e exclusões manuais de canal não contam no ranking.
- O banco recebe novas colunas e índices no início sem remover registros anteriores. Os indicadores novos passam a ser medidos com esta versão.
