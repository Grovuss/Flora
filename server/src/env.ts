import type { Hub } from './hub';
import type { Rank } from './ranks';

export interface Env {
  DB: D1Database;
  HUB: DurableObjectNamespace<Hub>;
  ROBLOX_CLIENT_ID: string;
  ROBLOX_CLIENT_SECRET: string;
  /** Comma-separated extension origins allowed to call the API. */
  EXTENSION_ORIGINS: string;
}

export type Visibility = 'everyone' | 'friends' | 'nobody';

export interface User {
  id: number;
  username: string;
  displayName: string;
  visibility: Visibility;
  backgroundId: number | null;
  rank: Rank;
  /** The Social rules version they agreed to (0: none). */
  rulesVersion: number;
}

export interface Status {
  text: string;
  emoji: string | null;
  expiresAt: number | null;
  updatedAt: number;
}

/** How many hubs the live connections are spread over. */
export const HUBS = 16;

export const hubFor = (env: Env, userId: number) => env.HUB.get(env.HUB.idFromName(`hub-${userId % HUBS}`));

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
