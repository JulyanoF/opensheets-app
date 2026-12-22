#!/usr/bin/env tsx

/**
 * Links two logins into one shared account: the member login reads and writes the owner's
 * financial data (see docs/shared-account.md). This is an operator action on the server, never
 * exposed over HTTP, so nobody can link themselves into someone else's account through the API.
 *
 * Usage (from the repository root, or inside the API container with `node --import tsx`):
 *   pnpm db:shared-account -- --member-email=member@example.com --owner-email=owner@example.com
 *   pnpm db:shared-account -- --member-email=member@example.com --unlink
 *   pnpm db:shared-account -- --list
 *
 * Both users must already exist (sign up first). Links never chain: the owner cannot be a member
 * of another account and the member cannot already own members.
 */

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export type SharedAccountCommand =
  | { action: "link"; memberEmail: string; ownerEmail: string }
  | { action: "unlink"; memberEmail: string }
  | { action: "list" };

export function parseSharedAccountArgs(args: string[]): SharedAccountCommand {
  const options = new Map<string, string>();
  const flags = new Set<string>();
  for (const arg of args) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) throw new Error(`Argumento não reconhecido: ${arg}`);
    const [, name, value] = match;
    if (value === undefined) flags.add(name);
    else options.set(name, value.trim().toLowerCase());
  }

  const memberEmail = options.get("member-email");
  const ownerEmail = options.get("owner-email");

  if (flags.has("list")) {
    if (memberEmail || ownerEmail || flags.has("unlink")) {
      throw new Error("--list não pode ser combinado com outras opções.");
    }
    return { action: "list" };
  }
  if (!memberEmail) throw new Error("Informe --member-email=<email do login membro>.");
  if (flags.has("unlink")) {
    if (ownerEmail) throw new Error("--unlink não aceita --owner-email.");
    return { action: "unlink", memberEmail };
  }
  if (!ownerEmail) throw new Error("Informe --owner-email=<email do dono dos dados>.");
  if (memberEmail === ownerEmail) {
    throw new Error("Membro e dono precisam ser logins diferentes.");
  }
  return { action: "link", memberEmail, ownerEmail };
}

async function run(command: SharedAccountCommand) {
  // Loaded lazily so argument parsing stays testable without a database.
  const { db, pool, user } = await import("@openmonetis/db");
  const { eq, sql } = await import("drizzle-orm");
  const { sharedAccountRepository } = await import("../repositories/shared-account.repository");

  async function findUserByEmail(email: string) {
    const [found] = await db
      .select({ id: user.id, email: user.email, name: user.name })
      .from(user)
      .where(sql`lower(${user.email}) = ${email}`)
      .limit(1);
    if (!found) throw new Error(`Usuário não encontrado: ${email}. Cadastre o login antes.`);
    return found;
  }

  try {
    if (command.action === "list") {
      const links = await sharedAccountRepository.listLinks();
      if (links.length === 0) {
        console.log("Nenhum vínculo de conta compartilhada.");
        return;
      }
      for (const link of links) {
        const [member, owner] = await Promise.all([
          db.select({ email: user.email }).from(user).where(eq(user.id, link.memberUserId)),
          db.select({ email: user.email }).from(user).where(eq(user.id, link.ownerUserId)),
        ]);
        console.log(
          `${member[0]?.email ?? link.memberUserId} -> ${owner[0]?.email ?? link.ownerUserId}`,
        );
      }
      return;
    }

    const member = await findUserByEmail(command.memberEmail);

    if (command.action === "unlink") {
      const removed = await sharedAccountRepository.unlink(member.id);
      console.log(
        removed
          ? `Vínculo removido: ${member.email} voltou a usar os próprios dados.`
          : `${member.email} não tinha vínculo de conta compartilhada.`,
      );
      return;
    }

    const owner = await findUserByEmail(command.ownerEmail);
    const currentOwnerId = await sharedAccountRepository.findOwnerUserId(member.id);
    if (currentOwnerId === owner.id) {
      console.log(`${member.email} já está vinculado a ${owner.email}. Nada a fazer.`);
      return;
    }
    if (currentOwnerId) {
      throw new Error(
        `${member.email} já está vinculado a outra conta. Remova com --unlink antes de trocar o dono.`,
      );
    }
    if (await sharedAccountRepository.findOwnerUserId(owner.id)) {
      throw new Error(
        `${owner.email} é membro de outra conta compartilhada; vínculos não podem encadear.`,
      );
    }
    if (await sharedAccountRepository.hasMembers(member.id)) {
      throw new Error(
        `${member.email} já é dono de membros; desvincule os membros antes de virar membro.`,
      );
    }

    await sharedAccountRepository.link(member.id, owner.id);
    console.log(
      `Conta compartilhada ativa: ${member.email} (${member.name}) agora vê e edita os dados de ${owner.email} (${owner.name}).`,
    );
  } finally {
    await pool.end();
  }
}

function isMainModule() {
  const executablePath = process.argv[1];
  return Boolean(executablePath && pathToFileURL(resolve(executablePath)).href === import.meta.url);
}

if (isMainModule()) {
  run(parseSharedAccountArgs(process.argv.slice(2))).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
