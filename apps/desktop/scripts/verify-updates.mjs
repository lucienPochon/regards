// Checks that an installed Regards will accept the update signatures of a
// release: each `.sig` in a folder is for the file beside it, made with the
// key whose public half is in tauri.conf.json, and names the version. The
// Release workflow runs it on what it signed, before anything is uploaded.
//
//   node scripts/verify-updates.mjs <folder of files and their .sig> <version>

import { createHash, createPublicKey, verify as verifyEd25519 } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Tauri keeps minisign's text files in base64: the lines of one. */
const linesOf = (text) => Buffer.from(text.trim(), "base64").toString("utf8").split("\n");

/** An Ed25519 public key as Node takes it: its 32 bytes after the usual header (RFC 8410). */
const keyOf = (bytes) =>
  createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), bytes]), format: "der", type: "spki" });

/**
 * Throws unless `signature` (a .sig file's text) is `data`'s, by the key of
 * `publicKey` (as in tauri.conf.json), for `version`. The format is
 * minisign's: "ED", the key's id, a signature of the file's BLAKE2b hash;
 * then a comment, and a signature of the first signature and that comment.
 */
export function verify(data, signature, publicKey, version) {
  const key = Buffer.from(linesOf(publicKey)[1] ?? "", "base64");
  const [, first, comment, second] = linesOf(signature);
  const signed = Buffer.from(first ?? "", "base64");
  if (key.length !== 42 || signed.length !== 74) throw new Error("not a signature Regards reads");
  if (signed.toString("latin1", 0, 2) !== "ED") throw new Error("not a signature of the file's hash");
  if (!signed.subarray(2, 10).equals(key.subarray(2, 10))) throw new Error("signed with another key");
  const publicHalf = keyOf(key.subarray(10));
  const hash = createHash("blake2b512").update(data).digest();
  if (!verifyEd25519(null, hash, publicHalf, signed.subarray(10))) throw new Error("the signature is not this file's");
  const said = comment?.replace(/^trusted comment: /, "") ?? "";
  const both = Buffer.concat([signed.subarray(10), Buffer.from(said)]);
  if (!verifyEd25519(null, both, publicHalf, Buffer.from(second ?? "", "base64"))) throw new Error("its comment was changed");
  if (!said.split("\t").includes(`version:${version}`)) throw new Error(`not signed for version ${version}: ${said}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, version] = process.argv.slice(2);
  if (!folder || !version) {
    console.error("usage: verify-updates.mjs <folder of files and their .sig> <version>");
    process.exit(2);
  }
  const config = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "tauri.conf.json");
  const { pubkey } = JSON.parse(readFileSync(config, "utf8")).plugins.updater;
  const files = readdirSync(folder).filter((name) => !name.endsWith(".sig"));
  let failed = files.length === 0;
  if (failed) console.error(`no files in ${folder}`);
  for (const name of files) {
    try {
      verify(readFileSync(join(folder, name)), readFileSync(join(folder, `${name}.sig`), "utf8"), pubkey, version);
      console.log(`ok  ${name}`);
    } catch (error) {
      console.error(`${name}: ${error.message}`);
      failed = true;
    }
  }
  process.exit(failed ? 1 : 0);
}
