import { MAX_CHAT_LENGTH, type Player } from '@byabsayi/shared';
import { SendHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PLAYER_HEX } from '../../game/theme';
import { send } from '../../net/client';
import { useStore } from '../../store';

export function Chat({ players }: { players: Player[] }) {
  const messages = useStore((s) => s.chat);
  const [text, setText] = useState('');
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages]);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const message = text.trim();
    if (!message) return;
    setText('');
    // Give the words back if they were refused, unless something new has been typed.
    if (!(await send('chat:send', { text: message }))) setText((current) => current || message);
  }

  return (
    <div className="flex h-full flex-col">
      <ol ref={list} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-3" aria-label="Messages" aria-live="polite">
        {messages.length === 0 && <li className="py-4 text-center text-soft">No messages yet. Say namaste!</li>}
        {messages.map((message) => {
          const color = players.find((p) => p.id === message.playerId)?.color;
          return (
            <li key={message.id} className="leading-snug wrap-anywhere">
              <span aria-hidden className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: color && PLAYER_HEX[color] }} />
              <strong>{message.name}</strong> {message.text}
            </li>
          );
        })}
      </ol>
      <form onSubmit={(event) => void submit(event)} className="flex flex-none gap-2 border-t border-line p-2">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={MAX_CHAT_LENGTH}
          aria-label="Message"
          placeholder="Message everyone"
          autoComplete="off"
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-ground px-3 placeholder:text-soft"
        />
        <button type="submit" aria-label="Send" className="grid size-11 place-items-center rounded-lg bg-marigold text-ink">
          <SendHorizontal size={20} aria-hidden />
        </button>
      </form>
    </div>
  );
}
