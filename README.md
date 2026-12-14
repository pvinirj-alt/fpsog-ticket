# FPS OG · Atendimento

Use Node 22.13+ (recomendado 24), npm ci, npm test e npm start. Uma única instância por banco SQLite.

## Railway

- Mantenha DISCORD_TOKEN e TICKET_CATEGORY_ID. STAFF_ROLE_ID substitui o cargo de equipe original se definido. Use o ID de um cargo deste servidor.
- Monte um volume persistente no serviço de tickets em /data. O bot usa RAILWAY_VOLUME_MOUNT_PATH/tickets.sqlite automaticamente. Para outro caminho, defina TICKET_DB apontando para um arquivo em diretório existente no volume. Sem volume, um deploy pode perder tickets, avaliações e vínculos de reabertura.
- Defina LOG_CHANNEL_ID para um canal privado da equipe. Se todos puderem ver o canal, o bot omite o envio. Revise os demais cargos com acesso.
- Permita ao bot gerenciar canais e permissões, ver canais, ler histórico, enviar mensagens, incorporar links e anexar arquivos. Os emojis vêm do servidor e são omitidos se indisponíveis.
- Opcionalmente ative Message Content Intent no portal Discord antes de definir TICKET_TRANSCRIPTS=true. O arquivo HTML enviado ao cliente inclui até 500 mensagens recentes, sem baixar anexos. Não registre notas internas no ticket.
- Use /ticket-painel como gestor e remova o painel anterior depois de testar. /ticket-stats mostra totais para a equipe. O botão de encerrar antigo continua funcionando em canais com tópico original.

## Operação

Um ticket por cliente e categoria. A equipe assume, prioriza e pode avisar o cliente a cada cinco minutos. Cliente ou equipe encerram com motivo. Com mensagens privadas bloqueadas o canal permanece aberto. Oriente o cliente a liberar mensagens e tente novamente. Se necessário, a equipe pode remover o canal manualmente sem recibo.

O resumo privado permite avaliar uma vez e abrir um canal vinculado em até 24 h com o pedido original. A conversa anterior não é reproduzida. Prioridade é uma marcação visual. A cada 15 minutos o bot verifica até 20 tickets vencidos, avisa após 24 h sem atividade e encerra após mais 24 h sem resposta. O texto do pedido, motivo e comentário é removido do SQLite após 30 dias do fechamento. IDs, datas e notas ficam para estatísticas. Mensagens no Discord seguem a retenção do servidor.

## Atalhos no canal do ticket

Ative Message Content Intent no Discord Developer Portal em Bot antes de definir TICKET_COMMANDS=true no Railway. Se os históricos já estiverem ativos, os comandos também ficam ativos, salvo TICKET_COMMANDS=false. Não é necessário ativar históricos.

- Cliente e equipe podem usar !ajuda e !fechar [motivo]. O fechamento por texto é imediato e envia o resumo privado.
- Equipe pode usar !assumir, !prioridade (alterna alta e normal), !nome novo nome ou !renomear novo nome e !avisar [mensagem]. Avisos têm intervalo de cinco minutos por ticket.
- Novos canais usam categoria e nome de usuário. A identificação interna continua pelo ID do canal. Os atalhos só funcionam em canais registrados no banco com o tópico original.
