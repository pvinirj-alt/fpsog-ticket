const { PermissionFlagsBits: P } = require("discord.js");
const cfg = require("./config");
const {
  duration,
  category,
  label,
  brand,
  emoji,
  row,
  card,
} = require("./support");
function desk(db, client, log, report) {
  const fields = db.all("PRAGMA table_info(tickets)").map((c) => c.name);
  for (const name of ["waiting", "firstReply", "locked", "resolved"])
    if (!fields.includes(name))
      db.run("ALTER TABLE tickets ADD COLUMN " + name + " INTEGER");
  db.run(
    "CREATE INDEX IF NOT EXISTS queue ON tickets(guild,urgent DESC,opened,id) WHERE closed IS NULL AND agent IS NULL",
  );
  db.run("CREATE INDEX IF NOT EXISTS past ON tickets(guild,owner,closed)");
  db.run(
    "CREATE TABLE IF NOT EXISTS replies(guild TEXT,name TEXT,body TEXT,PRIMARY KEY(guild,name))",
  );
  function position(t) {
    if (t.locked) return "Conversa pausada pela equipe.";
    if (t.waiting) return "Aguardando a resposta do cliente.";
    if (t.agent) return "Em atendimento com <@" + t.agent + ">";
    const n = db.one(
      "SELECT count(*) n FROM tickets WHERE guild=? AND closed IS NULL AND agent IS NULL AND COALESCE(waiting,0)=0 AND COALESCE(locked,0)=0 AND (urgent>? OR (urgent=? AND (opened<? OR (opened=? AND id<?))))",
      t.guild,
      t.urgent,
      t.urgent,
      t.opened,
      t.opened,
      t.id,
    ).n;
    return n === 0
      ? "Você é o próximo da fila."
      : n +
          1 +
          "º na fila · " +
          n +
          (n === 1 ? " atendimento à frente" : " atendimentos à frente");
  }
  function dashboard(g) {
    const s = db.one(
      "SELECT count(*) total,count(closed) done,avg(firstReply-opened) speed FROM tickets WHERE guild=?",
      g.id,
    );
    const best = db.all(
      "SELECT agent,count(*) n FROM tickets WHERE guild=? AND resolved=1 AND agent IS NOT NULL GROUP BY agent ORDER BY n DESC,agent LIMIT 5",
      g.id,
    );
    const active = db.all(
      "SELECT * FROM tickets WHERE guild=? AND closed IS NULL ORDER BY urgent DESC,opened,id LIMIT 12",
      g.id,
    );
    return {
      embeds: [
        {
          color: 0x18191d,
          title: label(g, "support", "Central da equipe"),
          description:
            "**" +
            (s.total - s.done) +
            "** em aberto   •   **" +
            s.done +
            "** encerrados",
          fields: [
            {
              name: "Tempo médio até a primeira resposta",
              value: s.speed == null ? "Sem registros" : duration(s.speed),
            },
            {
              name: label(g, "pending", "Pendentes · até 12"),
              value:
                active
                  .map(
                    (t) =>
                      (t.urgent ? "**Alta** · " : "") +
                      "<#" +
                      t.channel +
                      "> · " +
                      (t.locked
                        ? "Trancado"
                        : t.waiting
                          ? "Aguardando cliente"
                          : t.agent
                            ? "<@" + t.agent + ">"
                            : "Na fila"),
                  )
                  .join("\n") || "Fila vazia",
            },
            {
              name: label(g, "success_green", "Resolvidos por atendente"),
              value:
                best
                  .map((r, i) => i + 1 + ". <@" + r.agent + "> · " + r.n)
                  .join("\n") || "Ainda não há atendimentos resolvidos.",
            },
          ],
          footer: { text: "FpsOG Community  •  Atualizado ao abrir o painel" },
        },
      ],
    };
  }
  async function refresh(ch, t) {
    if (t.header)
      await ch.messages.edit(t.header, card(ch.guild, t)).catch(report);
  }
  async function assign(ch, t, agent) {
    const g = ch.guild;
    db.run(
      "UPDATE tickets SET agent=?,waiting=0,last=?,warned=NULL WHERE id=?",
      agent,
      Date.now(),
      t.id,
    );
    t.agent = agent;
    t.waiting = 0;
    await refresh(ch, t);
    if (!agent) return "Ticket devolvido à fila.";
    const sent = await client.users
      .send(t.owner, {
        embeds: [
          {
            author: brand(g, t),
            color: 0x17191c,
            title: label(g, "support", "Seu atendimento começou"),
            description:
              "<@" +
              agent +
              "> assumiu seu ticket de **" +
              category(t.kind)[1] +
              "**. Continue a conversa no canal privado.",
          },
        ],
        components: [
          row({
            type: 2,
            style: 5,
            label: "Abrir conversa",
            url: ch.url,
            ...emoji(g, "ticket"),
          }),
        ],
      })
      .then(() => true)
      .catch((e) => {
        report(e);
        return false;
      });
    return (
      "Responsável: <@" +
      agent +
      ">." +
      (sent
        ? " Cliente avisado."
        : " Não consegui avisar o cliente no privado.")
    );
  }
  async function state(ch, t, waiting, first = false) {
    if (!!t.waiting === waiting && (!first || t.firstReply)) return;
    db.run(
      "UPDATE tickets SET waiting=?,firstReply=COALESCE(firstReply,?) WHERE id=? AND closed IS NULL",
      +waiting,
      first ? Date.now() : null,
      t.id,
    );
    if (!!t.waiting !== waiting) {
      t.waiting = +waiting;
      await refresh(ch, t);
    }
  }
  async function extra(ch, t, action, user, note, respond) {
    const g = ch.guild;
    const audit = (detail) =>
      log(g, "#" + t.id + " · <@" + user.id + "> · " + detail);
    if (action === "history") {
      const rows = db.all(
        "SELECT id,kind,closed FROM tickets WHERE guild=? AND owner=? AND closed IS NOT NULL ORDER BY closed DESC LIMIT 10",
        g.id,
        t.owner,
      );
      const body = rows
        .map(
          (r) =>
            "**#" +
            r.id +
            "** · " +
            category(r.kind)[1] +
            " · <t:" +
            Math.floor(r.closed / 1000) +
            ":d>",
        )
        .join("\n");
      await client.users.send(user.id, {
        embeds: [
          {
            author: brand(g, t),
            title: "Atendimentos anteriores",
            description: body || "Nenhum atendimento anterior.",
          },
        ],
      });
      await audit("Consultou histórico");
      return respond("Histórico enviado ao seu privado.");
    }
    if (action === "save" || action === "delete" || action === "reply") {
      const [key, ...rest] = note.split(" "),
        name = key.toLowerCase(),
        body = rest.join(" ");
      if (action === "reply" && !name)
        return respond(
          "Respostas rápidas · " +
            (db
              .all(
                "SELECT name FROM replies WHERE guild=? ORDER BY name LIMIT 40",
                g.id,
              )
              .map((r) => r.name)
              .join(", ") || "Crie uma com !salvar nome texto."),
        );
      if (!/^[a-z0-9_-]{1,24}$/.test(name))
        return respond("Use um nome curto, sem espaços ou acentos.");
      if (action === "save") {
        if (!body)
          return respond("Exemplo: !salvar pedido Qual é o número do pedido?");
        db.run(
          "INSERT OR REPLACE INTO replies VALUES(?,?,?)",
          g.id,
          name,
          body,
        );
        await audit("Salvou resposta " + name);
        return respond("Resposta salva. Use !r " + name + ".");
      }
      if (action === "delete") {
        db.run("DELETE FROM replies WHERE guild=? AND name=?", g.id, name);
        await audit("Removeu resposta " + name);
        return respond("Resposta removida.");
      }
      const r = db.one(
        "SELECT body FROM replies WHERE guild=? AND name=?",
        g.id,
        name,
      );
      if (!r)
        return respond("Resposta indisponível. Use !r para consultar a lista.");
      await respond(r.body);
      await audit("Enviou resposta " + name);
      return state(ch, t, true, true);
    }
    if (action === "lock" || action === "unlock") {
      const lock = action === "lock";
      await ch.permissionOverwrites.edit(
        t.owner,
        { SendMessages: !lock, SendMessagesInThreads: !lock },
        { type: 1 },
      );
      db.run(
        "UPDATE tickets SET locked=?,last=?,warned=NULL WHERE id=?",
        +lock,
        Date.now(),
        t.id,
      );
      t.locked = +lock;
      await refresh(ch, t);
      await audit(lock ? "Trancou" : "Destrancou");
      return respond(
        lock
          ? "Envio de mensagens pausado para o cliente."
          : "O cliente já pode responder.",
      );
    }
    if (action === "release") {
      if (t.locked) return respond("Use !destrancar antes de devolver à fila.");
      const result = await assign(ch, t, null);
      await audit("Devolveu à fila");
      return respond(result);
    }
    if (
      action === "take" ||
      action === "transfer" ||
      action === "add" ||
      action === "remove"
    ) {
      const id = action === "take" ? user.id : /^<@!?(\d+)>$/.exec(note)?.[1];
      if (!id || (action !== "take" && id === t.owner) || id === client.user.id)
        return respond("Mencione outro membro do servidor.");
      if (action === "take" && t.agent)
        return respond("Responsável atual: <@" + t.agent + ">.");
      if (action !== "take") {
        const member = await g.members.fetch(id).catch(() => null);
        if (!member || member.user.bot)
          return respond("Escolha um membro deste servidor.");
        const team =
          member.roles.cache.has(cfg.staff) ||
          member.permissions.has(P.ManageGuild);
        if (
          action === "transfer" &&
          (!team ||
            !ch.permissionsFor(member).has([P.ViewChannel, P.SendMessages]))
        )
          return respond("Escolha um atendente com acesso ao canal.");
        if (action === "add" || action === "remove") {
          if (team || id === t.agent)
            return respond("O acesso da equipe é gerenciado pelo cargo.");
          if (action === "add")
            await ch.permissionOverwrites.edit(member, {
              ViewChannel: true,
              SendMessages: true,
              ReadMessageHistory: true,
              AttachFiles: true,
            });
          else
            await ch.permissionOverwrites.edit(member, {
              ViewChannel: false,
              SendMessages: false,
            });
          await audit(
            (action === "add" ? "Adicionou " : "Removeu ") + "<@" + id + ">",
          );
          return respond(
            "Acesso de <@" +
              id +
              "> " +
              (action === "add" ? "liberado." : "removido."),
          );
        }
      }
      const result = await assign(ch, t, id);
      await audit("Atribuiu a <@" + id + ">");
      return respond(result);
    }
  }
  return { position, dashboard, extra, state };
}
module.exports = { desk };
