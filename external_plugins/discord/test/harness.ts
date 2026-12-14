// Imported first by every test file: it points the server's state dir at a
// scratch directory before server.ts reads the env at module load.
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ChannelType, Constants, MessageReferenceType, MessageType } from 'discord.js'

export const STATE_DIR = mkdtempSync(join(tmpdir(), 'discord-channel-test-'))
process.env.DISCORD_STATE_DIR = STATE_DIR
process.env.DISCORD_BOT_TOKEN ??= 'test-token-not-a-real-bot'

export const BOT_ID = '100000000000000001'

export function writeAccess(access: Record<string, unknown>): void {
  mkdirSync(STATE_DIR, { recursive: true })
  writeFileSync(join(STATE_DIR, 'access.json'), JSON.stringify(access, null, 2))
}

export function cleanup(): void {
  rmSync(STATE_DIR, { recursive: true, force: true })
}

type MsgOpts = {
  id?: string
  content?: string
  authorId?: string
  username?: string
  bot?: boolean
  channel?: any
  reference?: { messageId: string } | null
  mentions?: string[]
  mentionsBot?: boolean
  /** @everyone or @here, which discord.js counts as mentioning every member. */
  everyone?: boolean
  /** The author's DMs refuse the bot, as Discord does with error 50007. */
  dmsClosed?: boolean
  attachments?: any[]
  embeds?: any[]
  reference_author?: string
  type?: MessageType
}

export function mkChannel(o: {
  id?: string
  type?: number
  name?: string
  parentId?: string | null
  messages?: Record<string, any>
} = {}): any {
  const type = o.type ?? ChannelType.GuildText
  const isThread =
    type === ChannelType.PublicThread ||
    type === ChannelType.PrivateThread ||
    type === ChannelType.AnnouncementThread
  const store = o.messages ?? {}
  const ch: any = {
    id: o.id ?? '200000000000000001',
    type,
    name: o.name ?? 'general',
    parentId: o.parentId ?? null,
    sent: [] as any[],
    isThread: () => isThread,
    isTextBased: () => true,
    sendTyping: async () => {},
    messages: {
      calls: [] as any[],
      fetch: async (arg: any) => {
        ch.messages.calls.push(arg)
        if (typeof arg === 'object' && arg !== null && !('id' in arg)) {
          return new Map(Object.entries(store).map(([k, v]) => [k, v])) as any
        }
        const id = typeof arg === 'string' ? arg : arg?.id
        const m = store[id]
        if (!m) throw Object.assign(new Error('Unknown Message'), { code: 10008 })
        return m
      },
    },
    threads: {
      active: new Map<string, any>(),
      archived: new Map<string, any>(),
      create: async (opts: any) => {
        ch.threadsCreated.push(opts)
        return { id: '300000000000000009', name: opts.name }
      },
      fetchActive: async () => ({ threads: ch.threads.active }),
      fetchArchived: async () => ({ threads: ch.threads.archived }),
    },
    threadsCreated: [] as any[],
    send: async (payload: any) => {
      const sent = {
        id: `9000000000000000${ch.sent.length + 10}`,
        ...payload,
        delete: async () => {},
      }
      ch.sent.push(payload)
      return sent
    },
  }
  return ch
}

export function mkMsg(o: MsgOpts = {}): any {
  const channel = o.channel ?? mkChannel()
  const mentionIds = o.mentions ?? []
  const users = new Map(mentionIds.map(id => [id, { id, username: `u${id}` }]))
  if (o.mentionsBot) users.set(BOT_ID, { id: BOT_ID, username: 'claude' })
  const type = o.type ?? MessageType.Default
  const msg: any = {
    id: o.id ?? '400000000000000001',
    type,
    // discord.js's own rule, so a test sees the flag a real Message carries.
    system: !(Constants.NonSystemMessageTypes as MessageType[]).includes(type),
    content: o.content ?? 'hello',
    channelId: channel.id,
    channel,
    author: {
      id: o.authorId ?? '500000000000000001',
      username: o.username ?? 'someone',
      bot: o.bot ?? false,
      dms: [] as any[],
      send: async (payload: any) => {
        if (o.dmsClosed) throw Object.assign(new Error('Cannot send messages to this user'), { code: 50007 })
        msg.author.dms.push(payload)
      },
    },
    createdAt: new Date('2026-09-07T01:23:45.000Z'),
    attachments: new Map((o.attachments ?? []).map((a, i) => [String(i), a])),
    embeds: o.embeds ?? [],
    reference: o.reference ?? null,
    messageSnapshots: new Map(),
    mentions: {
      users,
      has: (u: any, opts?: { ignoreEveryone?: boolean }) =>
        (!!o.everyone && !opts?.ignoreEveryone) || users.has(typeof u === 'string' ? u : u?.id),
    },
    reactions: [] as string[],
    replies: [] as any[],
    react: async (e: string) => { msg.reactions.push(e) },
    reply: async (payload: any) => {
      const sent = { payload, deleted: false, delete: async () => { sent.deleted = true } }
      msg.replies.push(sent)
      return sent
    },
    fetchReference: async () => {
      if (!o.reference) throw new Error('no reference')
      const ref = channel.messages ? await channel.messages.fetch(o.reference.messageId) : null
      if (!ref) throw new Error('not found')
      return ref
    },
    edit: async (t: string) => ({ id: msg.id, content: t }),
    delete: async () => { msg.deleted = true },
    startThread: async (opts: any) => {
      msg.startedThread = opts
      return { id: '300000000000000009', name: opts.name }
    },
  }
  return msg
}

/** A forward as Discord sends it: empty content, the original in a snapshot keyed by its id. */
export function mkForward(
  snapshot: { content?: string; embeds?: any[]; attachments?: any[] },
  o: MsgOpts & { fromChannelId?: string; fromMessageId?: string; fromGuildId?: string } = {},
): any {
  const messageId = o.fromMessageId ?? '600000000000000001'
  const msg = mkMsg({ content: '', ...o })
  msg.reference = {
    type: MessageReferenceType.Forward,
    channelId: o.fromChannelId ?? '200000000000000099',
    messageId,
    guildId: o.fromGuildId,
  }
  msg.messageSnapshots = new Map([
    [
      messageId,
      {
        content: snapshot.content ?? '',
        embeds: snapshot.embeds ?? [],
        attachments: new Map((snapshot.attachments ?? []).map((a, i) => [`s${i}`, a])),
      },
    ],
  ])
  return msg
}

/** Shape of discord.js's Embed getters — title/description/url null when unset. */
export function mkEmbed(o: {
  title?: string
  url?: string
  description?: string
  fields?: { name: string; value: string; inline?: boolean }[]
  footer?: { text: string }
} = {}): any {
  return {
    title: o.title ?? null,
    url: o.url ?? null,
    description: o.description ?? null,
    fields: o.fields ?? [],
    footer: o.footer ?? null,
  }
}

/** Replaces mcp.notification with a collector. Returns the collected params. */
export function captureNotifications(mcp: any): { notes: any[]; restore: () => void } {
  const notes: any[] = []
  const original = mcp.notification.bind(mcp)
  mcp.notification = async (n: any) => { notes.push(n) }
  return { notes, restore: () => { mcp.notification = original } }
}
