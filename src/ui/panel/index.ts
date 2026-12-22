// Panel entry for src/ui/main.ts: `{type:'panel'}` messages go to one lazily built PanelApp.
import type { NuiPanelMessage } from '../../shared/protocol';
import { PanelApp } from './app';
import type { Post } from './rpc';

export function createPanel(post: Post): { handle(m: NuiPanelMessage): void } {
  const app = new PanelApp(post);
  return { handle: (m) => app.handle(m) };
}
