// Shared context handed to the panel's tabs.
import type { PanelEntry, PanelInfo } from '../../shared/panelops';
import type { LiveTransport } from '../../shared/livetransport';
import type { Signal } from '../../shared/signaling';
import type { ConfirmOpts, Toaster } from './dom';
import type { Rpc } from './rpc';

export type TabId = 'players' | 'gallery' | 'live' | 'settings';

export interface PanelCtx {
  rpc: Rpc;
  toast: Toaster;
  info: PanelInfo;
  openViewer(entry: PanelEntry): void;
  /** switch to the Live tab and start watching (`transport` overrides the Live tab's choice) */
  watch(player: number, name: string, transport?: LiveTransport): void;
  /** 9.10.1 signaling to the watched player (NUI -> client -> server) */
  rtcSend(sid: string, player: number, msg: Signal): void;
  /** 9.10.5 hide / show the sidebar (the "Wide" button of the live tab) */
  setWide(on: boolean): void;
  /** the close buttons: tells the client and hides the panel */
  close(): void;
  /** switch the sidebar tab */
  show(tab: TabId): void;
  /** is this server id in the last players list */
  isOnline(player: number): boolean;
  /** modal confirm dialog over the panel */
  confirm(o: ConfirmOpts): Promise<boolean>;
}
