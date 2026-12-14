const env = process.env;
module.exports = {
  commands:
    process.env.TICKET_COMMANDS === "true" ||
    (process.env.TICKET_TRANSCRIPTS === "true" &&
      process.env.TICKET_COMMANDS !== "false"),
  staff: env.STAFF_ROLE_ID?.trim() || "1561468812207980634",
  parent: env.TICKET_CATEGORY_ID?.trim() || undefined,
  log: env.LOG_CHANNEL_ID?.trim(),
  transcripts: env.TICKET_TRANSCRIPTS === "true",
  db:
    env.TICKET_DB ||
    require("node:path").join(
      env.RAILWAY_VOLUME_MOUNT_PATH || ".",
      "tickets.sqlite",
    ),
  categories: [
    ["compras", "Compras", "Dúvidas sobre produtos e pedidos", "cart"],
    ["suporte", "Suporte técnico", "Ajuda com um problema técnico", "support"],
    ["licenca", "Licenças", "Ativação e validade", "key"],
    ["pagamento", "Pagamentos", "Pix e confirmação de pagamento", "pix"],
    ["parceria", "Parcerias", "Envie sua proposta", "shop"],
    ["bugs", "Reportar um bug", "Conte o que aconteceu", "settings"],
    ["outros", "Outros assuntos", "Fale com a equipe", "ticket"],
  ],
};
