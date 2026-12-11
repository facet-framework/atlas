/** What a plugin says about a conversation mode it contributes. */
export type ChatMode = {
  /** The label in the mode picker. */
  label: string;
  /** Sent ahead of the reader's own question, every time this mode is chosen. */

  systemPrompt: string;
};

/** A mode plus the plugin the host knows it belongs to. */
export type RegisteredMode = ChatMode & { readonly id: string; readonly plugin: string };

/** The core's own mode — always present, first in the list, never removable. */
export const CORE_MODE_ID = "normal";

/** The chat's own mode in the reader that keys modes by `ask` (`chat.tsx`).
 * It starts in this mode, so a plugin mode under the same id would be folded
 * into every plain question while the picker shows the core's mode as chosen. */

export const ASK_MODE_ID = "ask";

/** The ids reserved for reader and host modes. */

export const CORE_MODE_IDS: ReadonlySet<string> = new Set([CORE_MODE_ID, ASK_MODE_ID]);

/** The host's side of `atlas.chat`. */

// @facet: customization/contributions/plugin-chat-modes
// @facet-role: primary
export class ChatModeRegistry {
  constructor(private readonly changed: () => void = () => {}) {}

  private modes: RegisteredMode[] = [];

  /** Records that a plugin owns a conversation mode. */

  register(
    plugin: string,
    reserved: ReadonlySet<string>,
    id: string,
    mode: ChatMode,
  ): (() => void) | null {
    if (reserved.has(id)) return null;
    if (this.modes.some((m) => m.id === id)) return null;
    const entry: RegisteredMode = { ...mode, id, plugin };
    this.modes = [...this.modes, entry];
    this.changed();
    return () => {
      const at = this.modes.indexOf(entry);
      if (at >= 0) {
        this.modes = this.modes.filter((item) => item !== entry);
        this.changed();
      }
    };
  }

  /** Every contributed mode, in registration order. */
  list(): readonly RegisteredMode[] {
    return this.modes;
  }

  /** A mode by its id, or null when no plugin contributed one. */
  find(id: string): RegisteredMode | null {
    return this.modes.find((m) => m.id === id) ?? null;
  }

  /** Whether any plugin contributed this id. */
  has(id: string): boolean {
    return this.modes.some((m) => m.id === id);
  }

  /** Which plugin owns a mode. For the host's reporting, not for a plugin. */
  ownerOf(id: string): string | null {
    return this.modes.find((m) => m.id === id)?.plugin ?? null;
  }

  /** How many modes are contributed. */
  get count(): number {
    return this.modes.length;
  }
}

/** The text actually sent to the agent for one question under one mode. */

export function withDefaults(question: string, mode: RegisteredMode | null): string {
  if (!mode) return question;
  return `${mode.systemPrompt}\n\n${question}`;
}

/** What a plugin asks the chat to open with: the chip for the place the reader
 * is on, under the plugin's own label, and optionally a passage the reader
 * marked, set into the composer as a quote. */
export type ChatAsk = {
  /** The chip's label, e.g. the title of the wiki page that is open. */
  label: string;
  /** A passage the reader marked; it becomes a quote at the start of the draft. */
  quote?: string | null;
};

/** The shell's answer to an ask: whether the chat opened with it. */
export type ChatAskListener = (plugin: string, ask: ChatAsk) => boolean;

/** Longest chip label and quote the channel passes on. */
export const CHAT_ASK_LABEL_MAX = 120;
export const CHAT_ASK_QUOTE_MAX = 4000;

/**
 * The host's side of `atlas.chat.ask`: a plugin opens the reader's chat about
 * the place it shows. The channel is write-only. A plugin hands over a label
 * and a quote and learns only whether the chat opened; it never reads the
 * conversation, the draft or the answer, which is why `openSheet` stays
 * withheld (`verbs.ts`) while this is offered. The shell decides what the ask
 * may do: it only attaches the chip while the asking plugin's page is open,
 * and the reader can still remove the chip or the quote before sending.
 */
// @facet: customization/contributions/plugin-chat-modes
// @facet-role: related
export class ChatAskChannel {
  private listener: ChatAskListener | null = null;

  /** The shell listens; the returned function stops listening. */
  listen(listener: ChatAskListener): () => void {
    this.listener = listener;
    return () => {
      if (this.listener === listener) this.listener = null;
    };
  }

  /** A plugin's ask, trimmed to the channel's bounds. False without a shell or an answer. */
  ask(plugin: string, ask: ChatAsk): boolean {
    const label = String(ask?.label ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, CHAT_ASK_LABEL_MAX);
    if (!label || !this.listener) return false;
    const quote = String(ask.quote ?? "")
      .trim()
      .slice(0, CHAT_ASK_QUOTE_MAX);
    return this.listener(plugin, quote ? { label, quote } : { label });
  }
}

/** The draft with a marked passage quoted ahead of what the reader already typed. */
export function quotedDraft(quote: string, draft: string): string {
  const block = quote
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");
  return draft.trim() ? `${block}\n\n${draft}` : `${block}\n\n`;
}
