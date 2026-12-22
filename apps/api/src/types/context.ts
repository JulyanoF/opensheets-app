export type ApiVariables = {
  /** Data owner the request operates on: the shared-account owner for linked logins. */
  userId: string;
  /** The authenticated login itself, before shared-account resolution. */
  authUserId: string;
  deviceTokenId: string;
  deviceTokenName: string;
  deviceTokenExpiresAt: Date;
};
