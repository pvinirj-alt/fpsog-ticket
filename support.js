function duration(ms) {
  const min = Math.floor(ms / 60000);
  return min < 1
    ? "Menos de 1 min"
    : min < 60
      ? min + " min"
      : Math.floor(min / 60) + " h " + (min % 60) + " min";
}
const { DatabaseSync } = require("node:sqlite");
const config = require("./config");
const hour = 3600000;
const { MessageFlags, ComponentType } = require("discord.js");
const activeCategory = (value) => config.categories.find((c) => c[0] === value);
const category = (value) =>
  activeCategory(value) || config.legacyCategories.find((c) => c[0] === value);
function database(path) {
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;" +
      "CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY AUTOINCREMENT,guild TEXT,owner TEXT,kind TEXT,request TEXT,channel TEXT UNIQUE,header TEXT,agent TEXT,urgent INTEGER DEFAULT 0,opened INTEGER,last INTEGER,warned INTEGER,ping INTEGER,closed INTEGER,reason TEXT,previous INTEGER UNIQUE);" +
      "CREATE UNIQUE INDEX IF NOT EXISTS active ON tickets(guild,owner,kind) WHERE closed IS NULL;" +
      "CREATE INDEX IF NOT EXISTS idle ON tickets(last) WHERE closed IS NULL;",
  );
  const active = db.prepare(
    "SELECT * FROM tickets WHERE channel=? AND closed IS NULL",
  );
  const activity = db.prepare(
    "UPDATE tickets SET last=?,warned=NULL WHERE channel=? AND closed IS NULL AND (warned IS NOT NULL OR last<=?)",
  );
  return {
    expireSql:
      "UPDATE tickets SET request='',reason=''" +
      (db
        .prepare("PRAGMA table_info(tickets)")
        .all()
        .some((c) => c.name === "feedback")
        ? ",feedback=''"
        : "") +
      " WHERE closed<? AND request<>''",
    touch: (now, id) => activity.run(now, id, now - 30000),
    run: (sql, ...args) => db.prepare(sql).run(...args),
    one: (sql, ...args) => db.prepare(sql).get(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
    ticket: (id) => db.prepare("SELECT * FROM tickets WHERE id=?").get(id),
    active: (channel) => active.get(channel),
    close: () => db.close(),
  };
}
function emoji(g, name) {
  const e = g.emojis.cache.find(
    (e) =>
      e.name === name &&
      e.available !== false &&
      (!e.roles?.cache.size ||
        e.roles.cache.some((r) => g.members.me?.roles.cache.has(r.id))),
  );
  return e ? { emoji: { id: e.id, name: e.name, animated: !!e.animated } } : {};
}
const row = (...components) => ({ type: 1, components });
const button = (custom_id, label, style = 2) => ({
  type: 2,
  custom_id,
  label,
  style,
});
function form(custom_id, title, label, max_length, required = true) {
  return {
    custom_id,
    title,
    components: [
      row({
        type: 4,
        custom_id: "answer",
        style: 2,
        label,
        max_length,
        required,
      }),
    ],
  };
}
const file = Buffer.from(
  require("node:fs").readFileSync(__dirname + "/banner.b64", "ascii"),
  "base64",
);
function banner() {
  return { attachment: file, name: "fpsog.png" };
}
function panel(g) {
  const name = "atendimento.gif";
  return {
    flags: MessageFlags.IsComponentsV2,
    files: [{ attachment: __dirname + "/" + name, name }],
    components: [
      {
        type: ComponentType.Container,
        accent_color: 0xe8e8e8,
        components: [
          {
            type: ComponentType.MediaGallery,
            items: [{ media: { url: "attachment://" + name }, description: "Atendimento FpsOG Community" }],
          },
          {
            type: ComponentType.TextDisplay,
            content: "Escolha um assunto e abra seu ticket.",
          },
          row({
            type: ComponentType.StringSelect,
            custom_id: "ticket_category_select",
            placeholder: "Selecione o assunto",
            options: config.categories.map(([value, label, , icon]) => ({
              value,
              label,
              ...emoji(g, icon),
            })),
          }),
        ],
      },
    ],
  };
}
function channelName(value) {
  return (value || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, "-")
    .slice(0, 80)
    .replace(/^-+|-+$/g, "");
}
function label(g, name, text) {
  const e = emoji(g, name).emoji;
  return e
    ? "<" + (e.animated ? "a" : "") + ":" + e.name + ":" + e.id + "> " + text
    : text;
}
function brand(g, t) {
  const icon_url = g.iconURL?.({ size: 64 });
  return {
    name: "FpsOG Community   /   Atendimento #" + t.id,
    ...(icon_url ? { icon_url } : {}),
  };
}
function reminder(ch, t, agent, note) {
  const g = ch.guild;
  return {
    embeds: [
      {
        author: brand(g, t),
        color: 0xe9b652,
        title: label(g, "pending", "A equipe aguarda sua resposta"),
        description:
          "Olá, <@" +
          t.owner +
          ">! Volte ao seu ticket para continuar o atendimento." +
          (note ? "\n\n**Mensagem da equipe**\n" + note : ""),
        fields: [
          {
            name: label(g, "ticket", "Assunto"),
            value: category(t.kind)[1],
            inline: true,
          },
          {
            name: label(g, "support", "Enviado por"),
            value: "<@" + agent + ">",
            inline: true,
          },
        ],
        footer: { text: "Responda no canal privado do servidor." },
      },
    ],
    components: [
      row({
        type: 2,
        style: 5,
        label: "Voltar ao atendimento",
        url: ch.url,
        ...emoji(g, "refresh"),
      }),
    ],
  };
}
function card(g, t) {
  const action = (name, label, icon, style) => ({
    ...button(name + ":" + t.id, label, style),
    ...emoji(g, icon),
  });
  return {
    embeds: [
      {
        image: { url: "attachment://fpsog.png" },
        color: t.urgent ? 0xe59b35 : 0x161719,
        author: brand(g, t),
        title: label(g, category(t.kind)[3], category(t.kind)[1]),
        description:
          "Olá, <@" +
          t.owner +
          ">! " +
          (t.agent
            ? "Seu atendimento está com <@" + t.agent + ">."
            : "Recebemos sua solicitação. A equipe vai responder aqui."),
        fields: [
          { name: label(g, "ticket", "Sua solicitação"), value: t.request },
          {
            name: label(g, t.agent ? "success_green" : "pending", "Status"),
            value: t.locked
              ? "Trancado"
              : t.waiting
                ? "Aguardando cliente"
                : t.agent
                  ? "Em atendimento"
                  : "Aguardando equipe",
            inline: true,
          },
          {
            name: label(g, "warning_yellow", "Prioridade"),
            value: t.urgent ? "Alta" : "Normal",
            inline: true,
          },
          {
            name: label(g, "support", "Abertura"),
            value: "<t:" + Math.floor(t.opened / 1000) + ":R>",
            inline: true,
          },
        ],
        footer: {
          text:
            "FpsOG Community  •  " +
            (t.previous
              ? "Retomada de #" + t.previous
              : "Use Encerrar quando a dúvida for resolvida."),
        },
      },
    ],
    components: [
      row(
        action("take", "Assumir", "support", 1),
        action("ping", "Avisar cliente", "pending"),
        action(
          "priority",
          t.urgent ? "Normalizar" : "Priorizar",
          "warning_yellow",
        ),
        action("info", "Fila", "ticket"),
        action("close", "Encerrar", "cancel_red", 4),
      ),
    ],
  };
}
function receipt(t, who, g) {
  const until = Math.floor((t.closed + 24 * hour) / 1000);
  const done = who !== "Sistema";
  return {
    embeds: [
      {
        author: brand(g, t),
        image: { url: "attachment://fpsog.png" },
        color: 0x17191c,
        title: label(g, "success_green", "Atendimento concluído"),
        description:
          "Olá, <@" +
          t.owner +
          ">! " +
          "Obrigado por falar com a FpsOG Community. Confira o resumo do seu atendimento.",
        fields: [
          {
            name: label(g, "ticket", "Assunto"),
            value: category(t.kind)[1],
            inline: true,
          },
          {
            name: label(g, "support", "Atendente"),
            value: t.agent ? "<@" + t.agent + ">" : "Equipe FpsOG Community",
            inline: true,
          },
          {
            name: label(g, "pending", "Duração"),
            value: duration(t.closed - t.opened),
            inline: true,
          },
          {
            name: label(g, "secure", "Motivo do encerramento"),
            value: t.reason,
          },
          {
            name: label(g, "refresh", "Ainda precisa de ajuda?"),
            value:
              "Retome a conversa até <t:" +
              until +
              ":f> (<t:" +
              until +
              ":R>).",
          },
        ],
        footer: { text: "FpsOG Community  •  Protocolo #" + t.id },
        timestamp: new Date(t.closed).toISOString(),
      },
    ],
    components: [
      row({
        ...button("reopen:" + t.id, "Retomar atendimento", 1),
        ...emoji(g, "refresh"),
      }),
    ],
  };
}
async function history(channel) {
  const escape = (s) =>
    String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const lines = [];
  let before;
  for (let i = 0; i < 5; i++) {
    const page = await channel.messages.fetch({
      limit: 100,
      before,
      cache: false,
    });
    for (const m of page.values()) {
      lines.push(
        "<p><b>" +
          escape(m.author.tag) +
          "</b> · " +
          m.createdAt.toISOString() +
          "<br>" +
          escape(m.content || m.embeds[0]?.description || "[sem texto]") +
          "</p>",
      );
    }
    if (page.size < 100) break;
    before = page.last().id;
  }
  return {
    name: "historico.html",
    attachment: Buffer.from(
      "<!doctype html><meta charset=utf-8><title>FpsOG Community</title><style>body{font:16px system-ui;max-width:800px;margin:auto;white-space:pre-wrap;overflow-wrap:anywhere}</style><h2>FpsOG Community · Últimas 500 mensagens de texto</h2>" +
        lines.reverse().join(""),
    ),
  };
}
module.exports = {
  duration,
  brand,
  emoji,
  banner,
  channelName,
  reminder,
  label,
  hour,
  category,
  activeCategory,
  database,
  row,
  button,
  form,
  panel,
  card,
  receipt,
  history,
};
