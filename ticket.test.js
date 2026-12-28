delete process.env.TICKET_COMMANDS;
process.env.TICKET_DB = ":memory:";
process.env.TICKET_TRANSCRIPTS = "false";
const test = require("node:test"),
  assert = require("node:assert/strict");
const { Collection } = require("discord.js");
const { client, db, interact, cleanup } = require("./index");
const { hour, panel, history } = require("./support");
const cfg = require("./config");
const g = {
  id: "1",
  available: true,
  roles: { cache: new Map([[cfg.staff, true]]) },
  emojis: { cache: new Collection() },
  members: { fetch: async () => true },
  channels: {
    cache: new Collection(),
    create: async (options) => {
      assert.equal(options.permissionOverwrites[0].type, 0);
      const ch = {
        ...options,
        id: String(100 + g.channels.cache.size),
        guild: g,
        createdTimestamp: Date.now(),
        send: async (data) => ({
          id: "88",
          createdTimestamp: Date.now(),
          data,
        }),
        messages: { edit: async () => {} },
        delete: async () => {
          ch.deleted = true;
          ch.topic = null;
        },
      };
      g.channels.cache.set(ch.id, ch);
      client.channels.cache.set(ch.id, ch);
      return ch;
    },
  },
};
client.user = { id: "999" };
client.guilds.cache.set(g.id, g);
let sent;
client.users.send = async (id, msg) => {
  sent = msg;
};
const interaction = (customId, channel, owner = "2", isStaff = false) => ({
  guild: g,
  user: { id: owner },
  customId,
  channel,
  memberPermissions: { has: () => isStaff },
  inGuild: () => true,
  deferReply: async () => {},
  isModalSubmit: () => true,
  fields: { getTextInputValue: () => "Teste" },
  editReply: async (s) => s,
  reply: async (s) => s.content,
});
test("painel usa apenas emojis locais", () => {
  g.emojis.cache.set("1", { name: "cart", id: "1" });
  const p = panel(g);
  const { ContainerBuilder, MessageFlags } = require("discord.js");
  assert.equal(p.flags, MessageFlags.IsComponentsV2);
  assert.equal(p.embeds, undefined);
  const [gallery, text, row] = new ContainerBuilder(p.components[0]).toJSON().components;
  assert.equal(text.content, "Escolha um assunto e abra seu ticket.");
  const menu = row.components[0];
  assert.deepEqual(menu.options.map(o => o.label), ["Compras", "Suporte", "Parcerias", "Bugs"]);
  assert.equal(menu.options[0].emoji.id, "1");
  assert.equal(menu.options[1].emoji, undefined);
  assert.equal(gallery.items[0].media.url, "attachment://" + p.files[0].name);
  const gif = require("node:fs").readFileSync(p.files[0].attachment);
  assert.equal(gif.toString("ascii", 0, 6), "GIF89a");
});
test("categorias antigas mantêm histórico e não aceitam novos pedidos", async () => {
  for (const id of ["outros", "licenca", "pagamento"]) {
    assert.ok(require("./support").category(id));
    assert.equal(await interact(interaction("new:" + id)), "Atualize o painel.");
    const select = interaction("ticket_category_select");
    select.values = [id];
    assert.equal(await interact(select), "Atualize o painel.");
  }
});
test("abertura, exclusão mútua, controle, encerramento, retomada e inatividade", async () => {
  await Promise.all([
    interact(interaction("new:bugs")),
    interact(interaction("new:bugs")),
  ]);
  assert.equal(g.channels.cache.size, 1);
  const ch = g.channels.cache.first();
  await interact(interaction("take:1", ch));
  assert.equal(db.ticket(1).agent, null);
  await interact(interaction("take:1", ch, "3", true));
  assert.equal(db.ticket(1).agent, "3");
  await interact(interaction("finish:1", ch, "4"));
  assert.equal(db.ticket(1).closed, null);
  await interact(interaction("finish:1", ch));
  assert.equal(ch.deleted, true);
  assert.deepEqual(
    sent.components.flatMap((r) => r.components.map((b) => b.custom_id)),
    ["reopen:1"],
  );
  const dm = (customId) => ({
    ...interaction(customId),
    guild: null,
    inGuild: () => false,
  });
  await interact(dm("reopen:1"));
  assert.equal(db.ticket(2).previous, 1);
  db.run("UPDATE tickets SET last=? WHERE id=2", Date.now() - 960 * hour);
  await cleanup();
  assert.equal(db.ticket(2).warned, null);
  db.run("UPDATE tickets SET warned=? WHERE id=2", Date.now() - 25 * hour);
  await cleanup();
  assert.equal(db.ticket(2).closed, null);
  const reopened = g.channels.cache.last();
  assert.ok(!reopened.deleted);
  await interact(interaction("finish:2", reopened));
  assert.ok(db.ticket(2).closed);
  await interact(dm("reopen:1"));
  assert.equal(db.ticket(3), undefined);
  db.run("UPDATE tickets SET closed=? WHERE id=2", Date.now() - 25 * hour);
  assert.match(await interact(dm("reopen:2")), /prazo/);
  await interact(interaction("new:suporte"));
  client.users.send = async () => {
    throw Error("DM bloqueada");
  };
  await interact(interaction("finish:3", g.channels.cache.last()));
  assert.equal(db.ticket(3).closed, null);
});
test("histórico escapa HTML", async () => {
  const file = await history({
    messages: {
      fetch: async () =>
        new Collection([
          [
            "1",
            {
              author: { tag: "user" },
              createdAt: new Date(),
              content: "<script>",
            },
          ],
        ]),
    },
  });
  assert.match(file.attachment.toString(), /&lt;script&gt;/);
});

test("atalhos, canal com nome, aviso personalizado, limites e permissões", async () => {
  const { onMessage } = require("./index");
  assert.equal(cfg.commands, true);
  const i = interaction("new:compras");
  i.user.username = "Vini.FPS";
  await interact(i);
  const ch = g.channels.cache.last();
  ch.url = "https://discord.com/channels/1/" + ch.id;
  assert.equal(ch.name, "compras-vini-fps");
  ch.setName = async (name) => (ch.name = name);
  ch.send = async (data) => data.content ?? data;
  const msg = (content, id = "3") =>
    onMessage({
      content,
      author: { id },
      channel: ch,
      member: { permissions: { has: () => id === "3" } },
    });
  const old = db.active(ch.id);
  db.run("DELETE FROM tickets WHERE id=?", old.id);
  ch.messages.fetch = async () =>
    new Collection([
      [
        "88",
        {
          id: "88",
          author: client.user,
          content: "<@2>",
          components: [{ components: [{ customId: "close:" + old.id }] }],
        },
      ],
    ]);
  assert.match((await msg(" !AJUDA")).embeds[0].title, /Comandos/);
  assert.equal(db.active(ch.id).header, "88");
  await msg("!nome invasao", "2");
  assert.equal(ch.name, "compras-vini-fps");
  await msg("!nome Aguardando Cliente");
  assert.equal(ch.name, "aguardando-cliente");
  await msg("!assumir");
  await msg("!prioridade");
  assert.equal(db.active(ch.id).agent, "3");
  assert.equal(db.active(ch.id).urgent, 1);
  let count = 0;
  client.users.send = async (id, data) => {
    count++;
    sent = data;
  };
  await msg("!avisar Pode enviar o número do pedido?");
  assert.equal(count, 1);
  assert.match(sent.embeds[0].description, /número do pedido/);
  assert.equal(sent.components[0].components[0].url, ch.url);
  await msg("!avisar");
  await interact(interaction("ping:" + db.active(ch.id).id, ch, "3", true));
  assert.equal(count, 3);
  await msg("!fechar", "4");
  assert.ok(db.active(ch.id));
  const prompt = await msg("!fechar Resolvido", "2");
  assert.ok(db.active(ch.id));
  const id = prompt.components[0].components[0].custom_id;
  assert.match(await interact(interaction(id, ch, "3", true)), /Somente/);
  await interact({
    ...interaction(id, ch),
    message: prompt,
    update: async () => {},
    followUp: async () => {},
  });
  assert.equal(sent.embeds[0].fields[3].value, "Resolvido");
  assert.match(sent.embeds[0].fields[2].value, /Menos/);
  assert.ok(sent.files[0].attachment.length);
  assert.equal(ch.deleted, true);
});

test("fila, permissões, repasse, respostas, histórico e indicadores", async () => {
  const { onMessage } = require("./index");
  await interact(interaction("new:parceria"));
  const ch = g.channels.cache.last();
  const changes = [];
  ch.permissionOverwrites = { edit: async (id, opts) => changes.push(opts) };
  ch.permissionsFor = () => ({ has: () => true });
  ch.send = async (data) => data.content ?? data;
  const member = (id) => ({
    id,
    user: { bot: false },
    roles: { cache: new Map(id === "7" ? [[cfg.staff, true]] : []) },
    permissions: { has: () => id === "3" },
  });
  g.members.fetch = async (id) => member(id);
  const msg = (content, id = "3") =>
    onMessage({ content, channel: ch, author: { id }, member: member(id) });
  const current = () => db.active(ch.id);
  assert.match(await msg("!info"), /fila|frente/);
  await msg("!add <@6>", "2");
  assert.equal(changes.length, 0);
  await msg("!add <@6>");
  await msg("!remover <@6>");
  assert.deepEqual(
    changes.map((c) => c.ViewChannel),
    [true, false],
  );
  await msg("!trancar");
  assert.equal(current().locked, 1);
  db.run(
    "UPDATE tickets SET last=? WHERE id=?",
    Date.now() - 26 * hour,
    current().id,
  );
  await cleanup();
  assert.equal(current().warned, null);
  await msg("!destrancar");
  assert.equal(current().locked, 0);
  await msg("!transferir <@6>");
  assert.equal(current().agent, null);
  await msg("!transferir <@7>");
  assert.equal(current().agent, "7");
  assert.match(sent.embeds[0].description, /<@7>/);
  await msg("!salvar ola Tudo bem?");
  await msg("!r ola");
  assert.equal(current().waiting, 1);
  assert.ok(current().firstReply);
  await msg("Sim", "2");
  assert.equal(current().waiting, 0);
  await msg("Certo");
  assert.equal(current().waiting, 1);
  await msg("!apagar ola");
  assert.match(await msg("!r ola"), /indisponível/);
  await msg("!historico");
  assert.match(sent.embeds[0].description, /Compras/);
  await msg("!liberar");
  assert.equal(current().agent, null);
  const stats = await interact({
    ...interaction("", ch, "3", true),
    commandName: "ticket-stats",
    reply: async (data) => data,
  });
  assert.equal(stats.flags, 64);
  assert.match(stats.embeds[0].fields[2].value, /<@3>/);
  const p = await msg("!fechar");
  await interact({
    ...interaction(p.components[0].components[1].custom_id, ch, "3", true),
    message: p,
    update: async () => {},
  });
  assert.ok(current());
});

test("migração mantém o protocolo e aceita reinicialização", () => {
  const copy = require("./support").database(":memory:");
  copy.run(
    "INSERT INTO tickets(guild,owner,channel,kind,request,opened,last) VALUES('1','2','3','bugs','Pedido anterior',1,1)",
  );
  const init = () =>
    require("./desk").desk(
      copy,
      client,
      () => {},
      () => {},
    );
  init();
  init();
  assert.equal(copy.active("3").request, "Pedido anterior");
  assert.equal(copy.active("3").id, 1);
  copy.close();
});
test("atendente assume o próprio ticket por comando e botão", async () => {
  const { onMessage } = require("./index");
  await interact(interaction("new:parceria", null, "8", true));
  const ch = g.channels.cache.last();
  const ticket = () => db.active(ch.id);
  ch.send = async (data) => data.content;
  const send = (content, team = true) =>
    onMessage({
      content,
      channel: ch,
      author: { id: "8" },
      member: { permissions: { has: () => team } },
    });
  await send("!assumir", false);
  assert.equal(ticket().agent, null);
  await send("!assumir");
  assert.equal(ticket().agent, "8");
  await send("!liberar");
  assert.equal(ticket().agent, null);
  await interact(interaction("take:" + ticket().id, ch, "8", true));
  assert.equal(ticket().agent, "8");
  assert.match(await send("!remover <@8>"), /outro membro/);
});
