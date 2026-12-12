import { MAX_CARD_W, MAX_CARD_H } from './coords.ts';

// The card contract shared by server and client (PLAN.md 6.2).
// The client serializes its LayoutCard to this shape; the server validates
// and stores it. Slot values are plain strings rendered as text by the
// templates — never markup.

/** The kinds of card the wall knows (idea.md Cards and Themes). */
export type CardKind = 'news' | 'event' | 'comment' | 'note' | 'photo' | 'widget';

/** One card as stored on the server and sent over REST and sockets. */
export interface CardRecord {
  id: string;
  gridId: string;
  cx: number;
  cy: number;
  wCells: number;
  hCells: number;
  kind: CardKind;
  /** Theme a card may ask for: sunny, rainy, night, snowy (data.theme). */
  theme?: string;
  /** The card's look for widget cards: plain, countdown, progress, clock, classes. */
  look?: string;
  /** Slot values, plain strings keyed by name (title, body, time, …). */
  payload: Record<string, string>;
  /** HTML the user wrote for their own wall; sanitized on the server. */
  html?: string;
  /** CSS for a <style> block scoped to this card; filtered on the server. */
  css?: string;
  /** GLSL effects that change how the card is drawn; text kept as written. */
  shaders?: string;
  authorId: string;
  createdAt: string;
  updatedAt: string;
  /** When the card disappears; comment cards always carry one. */
  expiresAt?: string;
  hidden: boolean;
}

/**
 * A grid row as stored. The `role`/`visible` fields are presentation for
 * the client; the storage layer omits them, and Service fills them in.
 */
export interface GridRow {
  id: string;
  kind: 'public' | 'home' | 'group';
  ownerId?: string;
  originX: number;
  originY: number;
  w: number;
  h: number;
  groupId?: string;
  name?: string;
}

/** A grid as sent to the client: the region plus what the viewer may do. */
export interface GridRecord extends GridRow {
  role: 'view' | 'edit' | 'owner';
  /** False for grids the viewer may not enter: only the outline is sent. */
  visible: boolean;
}

/** Public-world bounds; homes are spread by spiral search inside it. */
export const WORLD_EXTENT = 10000;

/**
 * The largest card the server accepts, 4 × 3 cells. A card on a user's
 * own wall is kept by the browser and has no limit.
 */
export const SERVER_MAX_CARD_W = Math.min(4, MAX_CARD_W);
export const SERVER_MAX_CARD_H = Math.min(3, MAX_CARD_H);

/** Comment expiry clamp (PLAN.md 6.2): 60 seconds to 7 days. */
export const MIN_EXPIRES_IN = 60;
export const MAX_EXPIRES_IN = 7 * 24 * 60 * 60;

/** Payload and custom code caps (PLAN.md 6.6). */
export const MAX_PAYLOAD_BYTES = 8 * 1024;
export const MAX_HTML_BYTES = 4 * 1024;
export const MAX_CSS_BYTES = 4 * 1024;
