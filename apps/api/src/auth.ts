import { createHmac } from "node:crypto";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { passkey } from "@better-auth/passkey";
import { db } from "@openmonetis/db";
import * as schema from "@openmonetis/db/schema";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, freshSessionMiddleware } from "better-auth/api";
import { bearer } from "better-auth/plugins";
import type { GoogleProfile } from "better-auth/social-providers";
import { enforcePasswordChangePolicy } from "./middlewares/password-change";
import { categoriesRepository } from "./repositories/categories.repository";
import { peopleRepository } from "./repositories/people.repository";
import { createCategoriesService } from "./services/categories.service";
import { createPeopleService } from "./services/people.service";
import {
  assertProductionSecret,
  getRequiredProductionEnv,
  parseBooleanEnv,
  parseCsvEnv,
  parsePositiveIntegerEnv,
} from "./utils/env";

// Mobile-first personal finance: a login should survive weeks of short,
// intermittent visits instead of forcing re-authentication. The session is
// sliding — using the app at least once within the window renews it — while
// passkey management still requires a fresh (10-minute) session below.
const DEFAULT_SESSION_EXPIRES_IN_DAYS = 90;
const DEFAULT_SESSION_UPDATE_AGE_HOURS = 1;
const PASSKEY_FRESH_SESSION_AGE_SECONDS = 10 * 60;
const PASSKEY_SENSITIVE_MANAGEMENT_PATHS = new Set([
  "/passkey/update-passkey",
  "/passkey/delete-passkey",
]);
const DEVELOPMENT_AUTH_SECRET = "openmonetis-local-development-secret-change-me";

const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
const disableSignup = parseBooleanEnv("DISABLE_SIGNUP");
export const authConfiguration = {
  signupEnabled: !disableSignup,
  googleEnabled: Boolean(googleClientId && googleClientSecret),
};

if (Boolean(googleClientId) !== Boolean(googleClientSecret)) {
  // Misconfiguration must not take the whole API down: Google sign-in stays
  // disabled (googleEnabled is false) until both variables are set.
  console.error(
    "[Auth] GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be configured together; Google sign-in disabled.",
  );
}

if (!googleClientId && process.env.NODE_ENV === "development") {
  console.warn(
    "[Auth] Google OAuth is disabled. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable it.",
  );
}

function getGoogleProfileName(profile: GoogleProfile) {
  const fullName = profile.name?.trim();
  if (fullName) return fullName;

  const givenAndFamilyName = [profile.given_name, profile.family_name]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (givenAndFamilyName) return givenAndFamilyName;

  const emailName = profile.email
    ?.split("@", 1)[0]
    ?.replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return emailName || "Usuário";
}

function getGoogleAvatarFromIdToken(idToken: string | null | undefined) {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;

  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      picture?: unknown;
    };
    if (typeof claims.picture !== "string") return null;

    const url = new URL(claims.picture);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function getPasskeyOriginConfiguration(url: string) {
  const configuredURL = url.trim();
  const origin = new URL(configuredURL);
  const configuredOrigin = configuredURL.endsWith("/") ? configuredURL.slice(0, -1) : configuredURL;
  const isLocalhostOrigin =
    origin.hostname === "localhost" || origin.hostname.endsWith(".localhost");

  if (origin.origin !== configuredOrigin) {
    console.warn("[Auth] WEB_URL should contain only the web origin; using its origin.");
  }

  if (origin.protocol !== "https:" && !isLocalhostOrigin) {
    throw new Error("WEB_URL must use HTTPS for passkey authentication");
  }

  return { origin: origin.origin, rpID: origin.hostname };
}

const baseURL = getRequiredProductionEnv("BETTER_AUTH_URL", "http://localhost:7001");
const passkeyOrigin = getPasskeyOriginConfiguration(
  getRequiredProductionEnv("WEB_URL", "http://localhost:7002"),
);
const webURL = passkeyOrigin.origin;
const trustedOrigins = [webURL, ...parseCsvEnv(process.env.BETTER_AUTH_TRUSTED_ORIGINS)];
const authSecret =
  assertProductionSecret("BETTER_AUTH_SECRET", [
    "change-me",
    "change-me-in-production",
    DEVELOPMENT_AUTH_SECRET,
  ]) ?? DEVELOPMENT_AUTH_SECRET;

// Floor/cap so a stale value left in the deployment environment (the old
// 30-day/24-hour defaults) cannot silently shorten the mobile session again.
const sessionExpiresInDays = Math.max(
  parsePositiveIntegerEnv("AUTH_SESSION_EXPIRES_IN_DAYS", DEFAULT_SESSION_EXPIRES_IN_DAYS),
  DEFAULT_SESSION_EXPIRES_IN_DAYS,
);
const sessionUpdateAgeHours = Math.min(
  parsePositiveIntegerEnv("AUTH_SESSION_UPDATE_AGE_HOURS", DEFAULT_SESSION_UPDATE_AGE_HOURS),
  DEFAULT_SESSION_UPDATE_AGE_HOURS,
);
const categoriesService = createCategoriesService(categoriesRepository);
const peopleService = createPeopleService(peopleRepository);

function requireVerifiedPasskeyUser(userVerified: boolean) {
  if (!userVerified) {
    throw new Error("Passkey ceremony did not verify the user");
  }
}

async function syncGoogleProviderAvatar(account: {
  idToken?: string | null;
  providerId: string;
  userId: string;
}) {
  if (account.providerId !== "google") return;

  const providerAvatarUrl = getGoogleAvatarFromIdToken(account.idToken);
  if (!providerAvatarUrl) return;

  try {
    await peopleService.syncAdminProviderAvatar(account.userId, providerAvatarUrl);
  } catch (error) {
    console.error("[Auth] Failed to persist the Google profile avatar", error);
  }
}

export function createAuth(options: { disableSignup?: boolean } = {}) {
  const signupDisabled = options.disableSignup ?? disableSignup;
  function assertSignupAllowed() {
    if (signupDisabled)
      throw new APIError("FORBIDDEN", {
        code: "SIGNUP_DISABLED",
        message: "Sign up is disabled on this instance",
      });
  }
  return betterAuth({
    appName: "OpenMonetis",
    baseURL,
    trustedOrigins,
    secret: authSecret,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema,
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: signupDisabled,
    },
    socialProviders:
      googleClientId && googleClientSecret
        ? {
            google: {
              clientId: googleClientId,
              clientSecret: googleClientSecret,
              disableSignUp: signupDisabled,
              mapProfileToUser: (profile) => ({
                name: getGoogleProfileName(profile),
                email: profile.email,
                image: profile.picture,
                emailVerified: profile.email_verified,
              }),
            },
          }
        : undefined,
    rateLimit: {
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-in/social": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 3 },
        "/change-password": { window: 60, max: 5 },
        "/passkey/generate-authenticate-options": { window: 60, max: 10 },
        "/passkey/verify-authentication": { window: 60, max: 5 },
        "/passkey/generate-register-options": { window: 60, max: 5 },
        "/passkey/verify-registration": { window: 60, max: 5 },
        "/passkey/update-passkey": { window: 60, max: 5 },
        "/passkey/delete-passkey": { window: 60, max: 5 },
      },
    },
    session: {
      expiresIn: sessionExpiresInDays * 24 * 60 * 60,
      freshAge: PASSKEY_FRESH_SESSION_AGE_SECONDS,
      updateAge: sessionUpdateAgeHours * 60 * 60,
      // Every API request resolves the session before doing any work, and
      // production's database is ~125ms of round-trip away from the
      // function region, so that lookup alone added one RTT to each of
      // the ~7 requests a screen fires. The signed cookie cache (set by
      // the auth handler's get-session/sign-in responses) lets the auth
      // middleware answer from the cookie for 30 minutes; sensitive
      // operations still bypass it for an authoritative database read,
      // and a revoked session stops working once the cache expires. The
      // longer window also means reopening the app after a short idle
      // period does not depend on a cold function reaching the database
      // just to prove the (90-day) session is still valid.
      cookieCache: {
        enabled: true,
        maxAge: 30 * 60,
      },
    },
    plugins: [
      bearer({ requireSignature: true }),
      passkey({
        rpID: passkeyOrigin.rpID,
        rpName: "OpenMonetis",
        origin: passkeyOrigin.origin,
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
        registration: {
          requireSession: true,
          afterVerification: ({ verification }) => {
            requireVerifiedPasskeyUser(verification.registrationInfo?.userVerified === true);
          },
        },
        authentication: {
          afterVerification: ({ verification }) => {
            requireVerifiedPasskeyUser(verification.authenticationInfo.userVerified);
          },
        },
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (context.path.startsWith("/sign-up/")) assertSignupAllowed();
        const passwordChangePolicy = enforcePasswordChangePolicy(context);
        if (passwordChangePolicy) return passwordChangePolicy;

        if (PASSKEY_SENSITIVE_MANAGEMENT_PATHS.has(context.path)) {
          await freshSessionMiddleware(context);
        }
      }),
    },
    advanced: {
      cookieOptions: {
        httpOnly: true,
        sameSite: "lax",
        secure: new URL(baseURL).protocol === "https:",
      },
      database: {
        generateId: "uuid",
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            assertSignupAllowed();
            return { data: user };
          },
          after: async (user) => {
            try {
              await peopleService.ensureAdmin({
                id: user.id,
                name: user.name,
                email: user.email,
                image: user.image,
                providerAvatarUrl: user.image,
              });
              await categoriesService.seedDefaults(user.id);
            } catch (error) {
              console.error("[Auth] Failed to provision default user data", error);
            }
          },
        },
      },
      account: {
        create: { after: syncGoogleProviderAvatar },
        update: { after: syncGoogleProviderAvatar },
      },
    },
  });
}

export const auth = createAuth();

export function signSessionBearerToken(rawToken: string) {
  const signature = createHmac("sha256", authSecret).update(rawToken, "utf8").digest("base64");
  return `${rawToken}.${signature}`;
}

export async function createMobileSession(
  userId: string,
  options: { userAgent?: string | null; ipAddress?: string | null } = {},
) {
  const context = await auth.$context;
  const created = await context.internalAdapter.createSession(userId, false, {
    userAgent: options.userAgent ?? undefined,
    ipAddress: options.ipAddress ?? undefined,
  });
  return {
    id: created.id,
    sessionToken: signSessionBearerToken(created.token),
    expiresAt: created.expiresAt,
  };
}
