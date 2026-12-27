import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verify } from "../scripts/verify-updates.mjs";

/** A key made here, and files signed with it as minisign does (Tauri keeps the text in base64). */
function signer(id) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const half = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const text = (...lines) => Buffer.from(`${lines.join("\n")}\n`).toString("base64");
  return {
    publicKey: text("untrusted comment: public key", Buffer.concat([Buffer.from(`Ed${id}`), half]).toString("base64")),
    signed: (data, comment, shown = comment) => {
      const first = sign(null, createHash("blake2b512").update(data).digest(), privateKey);
      const second = sign(null, Buffer.concat([first, Buffer.from(comment)]), privateKey);
      return text(
        "untrusted comment: signature",
        Buffer.concat([Buffer.from(`ED${id}`), first]).toString("base64"),
        `trusted comment: ${shown}`,
        second.toString("base64"),
      );
    },
  };
}

describe("a release's update signatures", () => {
  const ours = signer("ourskey1");
  const file = Buffer.from("the installer");
  const comment = "timestamp:1\tfile:Regards_1.2.3_x64-setup.exe\tversion:1.2.3";

  it("pass when the app's key signed that file for that version", () => {
    expect(() => verify(file, ours.signed(file, comment), ours.publicKey, "1.2.3")).not.toThrow();
  });

  it("fail for another file, key or version, and for a changed comment", () => {
    expect(() => verify(Buffer.from("another"), ours.signed(file, comment), ours.publicKey, "1.2.3")).toThrow(/not this file's/);
    expect(() => verify(file, signer("theirs12").signed(file, comment), ours.publicKey, "1.2.3")).toThrow(/another key/);
    // The same id on another key.
    expect(() => verify(file, signer("ourskey1").signed(file, comment), ours.publicKey, "1.2.3")).toThrow(/not this file's/);
    expect(() => verify(file, ours.signed(file, comment), ours.publicKey, "1.2.4")).toThrow(/version 1.2.4/);
    expect(() => verify(file, ours.signed(file, comment, comment.replace("1.2.3", "9.9.9")), ours.publicKey, "9.9.9")).toThrow(/comment/);
    expect(() => verify(file, "bm90aGluZw==", ours.publicKey, "1.2.3")).toThrow(/not a signature/);
  });
});
