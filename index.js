require("dotenv").config();
const {
  Client,
  GatewayIntentBits: I,
  PermissionFlagsBits: P,
  Events,
  Partials,
  Options,
} = require("discord.js");
const cfg = require("./config");
const {
  channelName,
  reminder,
  label,
  hour,
  category,
  database,
  row,
  form,
  panel,
  card,
  receipt,
  history,
} = require("./support");
const client = new Client({
  intents: [
    I.Guilds,
    I.GuildMessages,
    I.GuildExpressions,
    ...(cfg.transcripts || cfg.commands ? [I.MessageContent] : []),
  ],
  partials: [Partials.Channel],
  allowedMentions: { parse: [] },
  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 0,
  }),
});
const db = database(cfg.db);
if (process.env.RAILWAY_ENVIRONMENT && !process.env.RAILWAY_VOLUME_MOUNT_PATH)
  console.warn("Confira o volume persistente para os tickets.");
const locks = new Set();
async function exclusive(key, fn, busy) {
  if (locks.has(key)) return busy?.();
  locks.add(key);
  try {
    return await fn();
  } finally {
    locks.delete(key);
  }
}
const report = (e) =>
  console.error("Tickets:", e.code || e.name, e.message?.split("\n")[0]);
const staff = (i) =>
  i.memberPermissions?.has(P.ManageGuild) ||
  i.member?.roles?.cache.has(cfg.staff);
async function log(g, content) {
  const dest = g.channels.cache.get(cfg.log);
  if (
    dest?.isTextBased() &&
    !dest.permissionsFor(g.roles.everyone)?.has(P.ViewChannel)
  )
    await dest.send({ content }).catch(report);
  else console.log("Evento de atendimento", content.split(" ")[0]);
}
const topic = (owner, kind) => "ticket-owner:" + owner + ":" + kind;
function register(ch, owner, kind, request, previous = null) {
  const time = ch.createdTimestamp || Date.now();
  const result = db.run(
    "INSERT INTO tickets(guild,owner,kind,request,channel,opened,last,previous) VALUES(?,?,?,?,?,?,?,?)",
    ch.guild.id,
    owner,
    kind,
    request,
    ch.id,
    time,
    time,
    previous,
  );
  return db.ticket(result.lastInsertRowid);
}
function legacy(ch) {
  const match = /^ticket-owner:(\d+):([a-z]+)$/.exec(ch.topic || "");
  if (
    !match ||
    !category(match[2]) ||
    db.one("SELECT id FROM tickets WHERE channel=?", ch.id)
  )
    return;
  return register(
    ch,
    match[1],
    match[2],
    "Atendimento iniciado no painel anterior.",
  );
}
async function recover(ch, message) {
  const match = /^ticket-owner:(\d+):([a-z]+)$/.exec(ch.topic || "");
  if (
    !match ||
    !category(match[2]) ||
    db.one("SELECT id FROM tickets WHERE channel=?", ch.id)
  )
    return;
  const valid = (m) =>
    m?.author?.id === client.user.id &&
    m.content?.includes("<@" + match[1] + ">") &&
    m.components?.some((r) =>
      r.components.some((b) => /^close:\d+$|^ticket_close$/.test(b.customId)),
    );
  const header = valid(message)
    ? message
    : (await ch.messages.fetch({ after: "0", limit: 10, cache: false })).find(
        valid,
      );
  if (!header) return;
  const current = db.active(ch.id);
  if (current) return current;
  if (
    db.one(
      "SELECT id FROM tickets WHERE channel=? OR (guild=? AND owner=? AND kind=? AND closed IS NULL)",
      ch.id,
      ch.guild.id,
      match[1],
      match[2],
    )
  )
    return;
  const request = header.embeds?.[0]?.fields?.find((f) =>
    f.name.includes("Sua solicitação"),
  )?.value;
  const t = register(
    ch,
    match[1],
    match[2],
    request || "Atendimento recuperado.",
  );
  db.run(
    "UPDATE tickets SET header=?,last=? WHERE id=?",
    header.id,
    Date.now(),
    t.id,
  );
  t.header = header.id;
  console.log("Ticket recuperado", t.id);
  await ch.messages.edit(header.id, card(ch.guild, t)).catch(report);
  return t;
}
async function open(i, g, kind, request, previous = null) {
  const owner = i.user.id;
  return exclusive(
    g.id + topic(owner, kind),
    async () => {
      const existing = db.one(
        "SELECT channel FROM tickets WHERE guild=? AND owner=? AND kind=? AND closed IS NULL",
        g.id,
        owner,
        kind,
      );
      const old =
        existing?.channel ||
        g.channels.cache.find((c) => c.topic === topic(owner, kind))?.id;
      if (old) return i.editReply("Continue no ticket <#" + old + ">.");
      if (
        previous &&
        db.one("SELECT id FROM tickets WHERE previous=?", previous)
      )
        return i.editReply("Este ticket já foi retomado.");
      if (!g.roles.cache.has(cfg.staff) || cfg.staff === g.id)
        return i.editReply("A equipe precisa conferir STAFF_ROLE_ID.");
      if (!request) return i.editReply("Abra outro ticket pelo painel.");
      const allow = [
        P.ViewChannel,
        P.SendMessages,
        P.ReadMessageHistory,
        P.AttachFiles,
      ];
      const ch = await g.channels.create({
        name: kind + "-" + (channelName(i.user.username) || "cliente"),
        type: 0,
        parent: cfg.parent,
        topic: topic(owner, kind),
        permissionOverwrites: [
          { id: g.id, type: 0, deny: [P.ViewChannel] },
          { id: owner, type: 1, allow },
          { id: cfg.staff, type: 0, allow },
          {
            id: client.user.id,
            type: 1,
            allow: [...allow, P.ManageChannels, P.EmbedLinks],
          },
        ],
      });
      let t;
      try {
        t = register(ch, owner, kind, request, previous);
        const msg = await ch.send({
          ...card(g, t),
          content: "<@" + owner + "> <@&" + cfg.staff + ">",
          allowedMentions: { users: [owner], roles: [cfg.staff] },
        });
        db.run("UPDATE tickets SET header=? WHERE id=?", msg.id, t.id);
      } catch (e) {
        if (t) db.run("DELETE FROM tickets WHERE id=?", t.id);
        await ch.delete().catch(report);
        throw e;
      }
      await i.editReply("Seu atendimento está em <#" + ch.id + ">.");
      await log(
        g,
        "#" +
          t.id +
          " aberto por <@" +
          owner +
          "> · " +
          category(kind)[1] +
          " · <#" +
          ch.id +
          ">",
      );
    },
    () => i.editReply("Já estamos abrindo seu ticket."),
  );
}
async function finish(ch, t, reason, who, i) {
  const files = cfg.transcripts ? [await history(ch)] : [];
  t.closed = Date.now();
  t.reason = reason;
  const payload = { ...receipt(t, who), files };
  const delivered = await client.users
    .send(t.owner, payload)
    .then(() => true)
    .catch((e) => {
      report(e);
      return false;
    });
  if (!delivered) {
    await ch
      .send(
        "Não consegui enviar o resumo por mensagem privada. Habilite as mensagens do servidor e peça à equipe para tentar novamente.",
      )
      .catch(report);
    db.run(
      "UPDATE tickets SET warned=NULL,last=? WHERE id=?",
      Date.now(),
      t.id,
    );
    await log(
      ch.guild,
      "#" + t.id + " · DM indisponível. Canal mantido aberto.",
    );
    return i?.editReply("DM indisponível. O canal foi mantido aberto.");
  }
  db.run(
    "UPDATE tickets SET closed=?,reason=? WHERE id=?",
    t.closed,
    reason,
    t.id,
  );
  await log(ch.guild, "#" + t.id + " encerrado por " + who + " · " + reason);
  await i?.editReply("Resumo enviado ao cliente.").catch(report);
  await ch.delete().catch(async (e) => {
    report(e);
    await log(
      ch.guild,
      "Remova manualmente o canal encerrado <#" + ch.id + ">.",
    );
  });
}
async function interact(i) {
  const command = i.commandName;
  const [action, id] = (i.customId || "").split(":");
  const privateReply = i.inGuild() ? { flags: 64 } : {};
  const reply = (content) => i.reply({ ...privateReply, content });
  if (
    command === "ticket-painel" &&
    i.guild &&
    i.memberPermissions.has(P.ManageGuild)
  )
    return i.reply(panel(i.guild));
  if (command === "ticket-stats" && !staff(i))
    return reply("Apenas para a equipe.");
  if (command === "ticket-stats" && i.guild && staff(i)) {
    const s = db.one(
      "SELECT count(*) total,count(closed) done,sum(CASE WHEN closed IS NULL THEN urgent ELSE 0 END) urgent FROM tickets WHERE guild=?",
      i.guild.id,
    );
    return reply(
      "**FPS OG · Atendimento**\nAbertos: " +
        (s.total - s.done) +
        " · Prioritários: " +
        (s.urgent || 0) +
        " · Encerrados: " +
        s.done,
    );
  }
  if (action === "ticket_category_select" && i.guild) {
    const c = category(i.values[0]);
    if (!c) return reply("Atualize o painel.");
    return i.showModal(form("new:" + c[0], c[1], "Como podemos ajudar?", 900));
  }
  if (action === "new" && i.guild && i.isModalSubmit() && category(id)) {
    const request = i.fields.getTextInputValue("answer").trim();
    if (!request) return reply("Descreva o assunto.");
    await i.deferReply(privateReply);
    return open(i, i.guild, id, request);
  }
  if (action === "rate" || action === "vote")
    return reply("Esta opção foi desativada.");
  if (action === "reopen") {
    const t = db.ticket(id);
    if (!t?.closed || t.owner !== i.user.id)
      return reply("Atendimento indisponível.");
    const g = client.guilds.cache.get(t.guild);
    if (!g) return reply("Servidor indisponível.");
    if (Date.now() - t.closed >= 24 * hour)
      return reply(
        "O prazo de 24 horas terminou. Abra um novo ticket pelo painel.",
      );
    await i.deferReply(privateReply);
    await g.members.fetch(i.user.id);
    return open(i, g, t.kind, t.request, t.id);
  }
  if (
    !i.guild ||
    !["take", "ping", "priority", "close", "ticket_close", "finish"].includes(
      action,
    )
  )
    return;
  const ch = i.channel;
  let t = db.active(ch.id) || (action === "ticket_close" && legacy(ch));
  if (!t && i.message) {
    t = await recover(ch, i.message);
    if (t)
      return reply("Ticket recuperado. Use o botão atualizado para continuar.");
  }
  if (!t || (id && Number(id) !== t.id))
    return reply("Este ticket já foi encerrado.");
  const closing = ["close", "ticket_close", "finish"].includes(action);
  if (!staff(i) && !(closing && t.owner === i.user.id))
    return reply("Somente a equipe pode usar esta opção.");
  if (closing && action !== "finish")
    return i.showModal(
      form(
        "finish:" + t.id,
        "Encerrar #" + t.id,
        "Motivo ou solução enviada ao cliente",
        500,
      ),
    );
  await i.deferReply(privateReply);
  return perform(
    ch,
    t,
    action,
    i.user,
    action === "finish" ? i.fields.getTextInputValue("answer").trim() : "",
    (content) => i.editReply(content),
  );
}
async function perform(ch, t, action, user, note, respond) {
  return exclusive(
    t.id,
    async () => {
      const current = db.active(ch.id);
      if (!current) return respond("Já encerrado.");
      if (action === "rename") {
        const name = channelName(note);
        if (!name) return respond("Use !nome seguido do novo nome do canal.");
        if (name === ch.name) return respond("O canal já tem esse nome.");
        await ch.setName(name, "Atendimento #" + t.id + " por " + user.id);
        return respond("Canal atualizado para **" + name + "**.");
      }
      if (action === "finish") {
        const reason = note;
        if (!reason) return respond("Informe um motivo.");
        return finish(ch, current, reason, "<@" + user.id + ">", {
          editReply: respond,
        });
      }
      if (action === "ping") {
        if (Date.now() - current.ping < 5 * 60000)
          return respond("Aguarde 5 minutos entre avisos.");
        await client.users.send(t.owner, reminder(ch, current, user.id, note));
        db.run("UPDATE tickets SET ping=? WHERE id=?", Date.now(), t.id);
        return respond("Aviso enviado.");
      }
      if (action === "take") {
        if (current.agent && current.agent !== user.id)
          return respond("Já existe um responsável.");
        current.agent = user.id;
      } else current.urgent = 1 - current.urgent;
      await ch.messages.edit(current.header, card(ch.guild, current));
      db.run(
        "UPDATE tickets SET agent=?,urgent=?,last=?,warned=NULL WHERE id=?",
        current.agent,
        current.urgent,
        Date.now(),
        t.id,
      );
      await respond("Atendimento atualizado.");
      await log(
        ch.guild,
        "#" +
          t.id +
          " · <@" +
          user.id +
          "> · " +
          (action === "take"
            ? "Assumiu"
            : "Prioridade " + (current.urgent ? "alta" : "normal")),
      );
    },
    () => respond("Outra ação está em andamento."),
  );
}
client.on(Events.InteractionCreate, (i) =>
  interact(i).catch(async (e) => {
    report(e);
    const content =
      e.code === 50007
        ? "O cliente bloqueou mensagens privadas."
        : "Não foi possível concluir. Avise a equipe.";
    if (i.deferred) await i.editReply(content).catch(report);
    else if (!i.replied && i.isRepliable())
      await i
        .reply({ content, ...(i.inGuild() ? { flags: 64 } : {}) })
        .catch(report);
  }),
);
const touch = db.touch;
const shortcuts = new Map(
  Object.entries({
    fechar: "finish",
    nome: "rename",
    renomear: "rename",
    assumir: "take",
    avisar: "ping",
    prioridade: "priority",
    ajuda: "help",
    comandos: "help",
  }),
);
async function onMessage(m) {
  const ch = m.channel;
  if (m.author.bot || !ch.guild) return;
  const marked = ch.topic?.startsWith("ticket-owner:");
  if (marked) touch(Date.now(), ch.id);
  if (!cfg.commands || !m.content?.trimStart().startsWith("!")) return;
  const [cmd, ...args] = m.content.trimStart().slice(1).trim().split(/\s+/);
  const action = shortcuts.get(cmd.toLowerCase());
  if (!action) return;
  const t = db.active(ch.id) || (marked && (await recover(ch)));
  if (!t) {
    if (marked)
      return ch.send(
        "Não consegui vincular o ticket. Confira o histórico do canal e o volume do Railway.",
      );
    return;
  }
  if (!marked) touch(Date.now(), ch.id);
  const respond = (content) =>
    ch.send({ content, allowedMentions: { parse: [] } });
  const team =
    m.member?.permissions?.has(P.ManageGuild) ||
    m.member?.roles?.cache.has(cfg.staff);
  if (action === "help")
    return respond(
      label(ch.guild, "ticket", "**Comandos do ticket**") +
        "\n" +
        "`!fechar [motivo]` — encerrar o atendimento" +
        (team
          ? "\n`!nome novo nome` · `!assumir` · `!prioridade` · `!avisar [mensagem]`"
          : ""),
    );
  if (!team && !(action === "finish" && t.owner === m.author.id))
    return respond("Somente a equipe pode usar esse comando.");
  const note = args.join(" ");
  if (note.length > 500) return respond("Use até 500 caracteres.");
  return perform(
    ch,
    t,
    action,
    m.author,
    note ||
      (action === "finish"
        ? "Atendimento encerrado pelo " +
          (t.owner === m.author.id ? "cliente." : "atendente.")
        : ""),
    respond,
  );
}
client.on(Events.MessageCreate, (m) =>
  onMessage(m).catch((e) => {
    report(e);
    return m.channel
      .send(
        e.code === 50007
          ? "O cliente está com as mensagens privadas bloqueadas."
          : "Não foi possível executar o comando. Confira as permissões do bot.",
      )
      .catch(report);
  }),
);
client.on(Events.ChannelDelete, (ch) =>
  db.run(
    "UPDATE tickets SET closed=?,reason=? WHERE channel=? AND closed IS NULL",
    Date.now(),
    "Canal removido",
    ch.id,
  ),
);
async function cleanup() {
  const now = Date.now();
  for (const item of db.all(
    "SELECT id,channel FROM tickets WHERE closed IS NULL AND last<=? AND (warned IS NULL OR warned<=?) ORDER BY last LIMIT 20",
    now - 24 * hour,
    now - 24 * hour,
  )) {
    const ch = client.channels.cache.get(item.channel);
    if (!ch?.guild?.available) continue;
    await exclusive(item.id, async () => {
      const t = db.active(ch.id);
      if (!t || t.last > now - 24 * hour) return;
      const recent =
        ch.lastMessageId &&
        Number((BigInt(ch.lastMessageId) >> 22n) + 1420070400000n);
      if (recent > Math.max(t.last, t.warned || 0)) {
        touch(recent, ch.id);
        return;
      }
      if (!t.warned) {
        const msg = await ch.send({
          content:
            "<@" +
            t.owner +
            "> Este ticket será encerrado em 24 horas se ninguém responder.",
          allowedMentions: { users: [t.owner] },
        });
        db.run(
          "UPDATE tickets SET warned=? WHERE id=? AND last=?",
          msg.createdTimestamp,
          t.id,
          t.last,
        );
      } else if (t.warned <= now - 24 * hour)
        await finish(ch, t, "Encerrado por inatividade.", "Sistema");
    }).catch(report);
  }
  db.run(db.expireSql, now - 30 * 24 * hour);
}
client.once(Events.ClientReady, async () => {
  console.log(
    "FPS OG · Tickets online",
    cfg.db,
    "· Comandos !",
    cfg.commands ? "ativos" : "desativados por TICKET_COMMANDS",
  );
  for (const t of db.all(
    "SELECT guild,channel FROM tickets WHERE closed IS NULL",
  )) {
    const g = client.guilds.cache.get(t.guild);
    if (g?.available && !g.channels.cache.has(t.channel))
      db.run(
        "UPDATE tickets SET closed=? WHERE channel=?",
        Date.now(),
        t.channel,
      );
  }
  setInterval(
    () => exclusive("cleanup", cleanup).catch(report),
    15 * 60000,
  ).unref();
  for (const [name, description] of [
    ["ticket-painel", "Publicar a central de atendimento"],
    ["ticket-stats", "Consultar os indicadores de atendimento"],
  ]) {
    await client.application.commands
      .create({
        name,
        description,
        defaultMemberPermissions:
          name === "ticket-painel" ? P.ManageGuild : null,
      })
      .catch(report);
  }
});
if (require.main === module) client.login(process.env.DISCORD_TOKEN);
module.exports = { onMessage, client, interact, db, cleanup };
