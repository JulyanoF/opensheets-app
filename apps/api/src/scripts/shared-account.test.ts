import assert from "node:assert/strict";
import test from "node:test";
import { parseSharedAccountArgs } from "./shared-account";

test("parses a link command and normalizes emails", () => {
  assert.deepEqual(
    parseSharedAccountArgs([
      "--member-email= Member@Example.com ",
      "--owner-email=OWNER@example.com",
    ]),
    { action: "link", memberEmail: "member@example.com", ownerEmail: "owner@example.com" },
  );
});

test("parses unlink and list commands", () => {
  assert.deepEqual(parseSharedAccountArgs(["--member-email=member@example.com", "--unlink"]), {
    action: "unlink",
    memberEmail: "member@example.com",
  });
  assert.deepEqual(parseSharedAccountArgs(["--list"]), { action: "list" });
});

test("rejects incomplete or contradictory commands", () => {
  assert.throws(() => parseSharedAccountArgs([]), /member-email/);
  assert.throws(() => parseSharedAccountArgs(["--member-email=member@example.com"]), /owner-email/);
  assert.throws(
    () =>
      parseSharedAccountArgs(["--member-email=same@example.com", "--owner-email=same@example.com"]),
    /diferentes/,
  );
  assert.throws(
    () =>
      parseSharedAccountArgs([
        "--member-email=member@example.com",
        "--owner-email=owner@example.com",
        "--unlink",
      ]),
    /unlink/,
  );
  assert.throws(() => parseSharedAccountArgs(["--list", "--unlink"]), /list/);
  assert.throws(() => parseSharedAccountArgs(["member@example.com"]), /não reconhecido/);
});
