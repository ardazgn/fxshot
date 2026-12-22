export interface DiscordMeta {
  playerName?: string;
  playerId?: string | number;
  kind: 'image' | 'video' | 'replay';
  bytes?: number;
  width?: number;
  height?: number;
  durationMs?: number;
  reason?: string;
  mime?: string;
  timestamp?: Date | number | string;
  /** Name of the attached file, referenced by the embed image. */
  fileName?: string;
  /** Name of the attached thumbnail (`thumb.jpg`); used as the embed image for videos and for overflow links. */
  thumbFileName?: string;
  /** 9.7 overflow: the file was uploaded elsewhere; the embed links to it instead of carrying an attachment. */
  link?: string;
  /** 9.2 shown in the footer as `sha256:<first 16>` */
  sha256?: string;
}

export const DISCORD_LIMITS = { content: 2000, title: 256, fieldName: 256, fieldValue: 1024, description: 4096 } as const;

function truncate(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max - 1).join('') + '\u2026';
}

/** Defuse @everyone / @here (allowed_mentions already blocks the ping). */
function defuse(s: string): string {
  return s.replace(/@(everyone|here)/gi, '@\u200b$1');
}

function clean(s: unknown, max: number): string {
  return truncate(defuse(String(s ?? '')), max);
}

function fmtBytes(n: number): string {
  if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
  return n + ' B';
}

export interface DiscordPayload {
  content: string;
  allowed_mentions: { parse: never[] };
  embeds: {
    title: string;
    description?: string;
    color: number;
    timestamp: string;
    fields: { name: string; value: string; inline: boolean }[];
    url?: string;
    image?: { url: string };
    footer?: { text: string };
  }[];
}

export function buildDiscordPayload(meta: DiscordMeta): DiscordPayload {
  const label = meta.kind === 'video' ? 'Clip' : meta.kind === 'replay' ? 'Replay' : 'Screenshot';
  const name = meta.playerName ? String(meta.playerName) : 'unknown';
  const id = meta.playerId !== undefined ? String(meta.playerId) : '?';
  const ts = meta.timestamp !== undefined ? new Date(meta.timestamp) : new Date();
  const iso = Number.isNaN(ts.getTime()) ? new Date().toISOString() : ts.toISOString();

  const fields: { name: string; value: string; inline: boolean }[] = [
    { name: 'Player', value: clean(`${name} (#${id})`, DISCORD_LIMITS.fieldValue), inline: true },
    { name: 'Type', value: label, inline: true },
  ];
  if (meta.bytes !== undefined) fields.push({ name: 'Size', value: fmtBytes(meta.bytes), inline: true });
  if (meta.width && meta.height) fields.push({ name: 'Resolution', value: `${meta.width}x${meta.height}`, inline: true });
  if (meta.durationMs !== undefined) fields.push({ name: 'Duration', value: (meta.durationMs / 1000).toFixed(1) + ' s', inline: true });

  const embed: DiscordPayload['embeds'][number] = {
    title: clean(`${label} from ${name}`, DISCORD_LIMITS.title),
    color: meta.kind === 'video' ? 0x5865f2 : meta.kind === 'replay' ? 0xe67e22 : 0x2ecc71,
    timestamp: iso,
    fields: fields.map((f) => ({ ...f, name: truncate(f.name, DISCORD_LIMITS.fieldName), value: truncate(f.value, DISCORD_LIMITS.fieldValue) })),
  };
  if (meta.reason) embed.description = clean(meta.reason, DISCORD_LIMITS.description);
  if (meta.link && meta.link.length <= 2000) {
    embed.url = meta.link;
    if (meta.link.length <= 1000) fields.push({ name: 'File', value: `[open](${meta.link})`, inline: false });
    embed.fields = fields.map((f) => ({ ...f, name: truncate(f.name, DISCORD_LIMITS.fieldName), value: truncate(f.value, DISCORD_LIMITS.fieldValue) }));
  }
  if (meta.kind === 'image' && meta.fileName && !meta.link) embed.image = { url: `attachment://${meta.fileName}` };
  else if (meta.thumbFileName) embed.image = { url: `attachment://${meta.thumbFileName}` };
  if (meta.sha256) embed.footer = { text: `sha256:${meta.sha256.slice(0, 16)}` };

  return {
    content: clean(`fxshot: ${label.toLowerCase()} of ${name} (#${id})`, DISCORD_LIMITS.content),
    allowed_mentions: { parse: [] },
    embeds: [embed],
  };
}
