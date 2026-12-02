export type TokenResponse = {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
  scope: string;
};

export type SessionPayload = {
  unionId: string;
  clientId: string;
  /** Member generation: membership revocation (approved/revoked/role). */
  sessionGeneration?: number;
  /** User generation: session revocation for every identity, Kimi-only included. */
  userSessionGeneration?: number;
};

export type UserProfile = {
  user_id: string;
  name: string;
  avatar_url: string;
};
