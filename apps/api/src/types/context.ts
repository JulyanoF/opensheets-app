export type ApiVariables = {
  /** Data owner the request operates on: the shared-account owner for linked logins. */
  userId: string;
  /** The authenticated login itself, before shared-account resolution. */
  authUserId: string;
  /** Which auth middleware already resolved this request (dedupe double mounts). */
  authScope: "personal" | "shared";
  deviceTokenId: string;
  deviceTokenName: string;
  deviceTokenExpiresAt: Date;
};
