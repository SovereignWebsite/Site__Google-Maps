#!/usr/bin/env node
// A last-resort stand-in for the two ssh-keygen commands git signing needs, for a session where openssh-client
// cannot be installed (its apt hosts unreachable; cl-1.crm.decisions and cl-1.crm.design, 1 Dec 2026). Node only,
// no dependencies. tools/setup-signing.sh wires it in only when ssh-keygen is missing.
//   node tools/ssh-sign.mjs -y -f <key>                      print the OpenSSH public key
//   node tools/ssh-sign.mjs -Y sign -n <namespace> -f <key> <file>   write <file>.sig, an SSHSIG signature (PROTOCOL.sshsig)
// <key> is the OpenSSH private key path; its PKCS8 PEM twin <key>.pem (written by setup-signing.sh) is what is read.
// Only ECDSA P-256 keys (what sgit pki keygen makes). It never prints the private key. Verification stays with the
// real ssh-keygen in CI (signers.mjs). Seeded by SovereignWebsite__IaC.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createPrivateKey, createPublicKey, createHash, sign } from 'node:crypto';

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const str = (x) => { const b = Buffer.isBuffer(x) ? x : Buffer.from(x); return Buffer.concat([u32(b.length), b]); };
const mpint = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; b = b.subarray(i); return str(b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b); };
export function loadKey(path) {
  const pem = existsSync(`${path}.pem`) ? `${path}.pem` : path;
  const key = createPrivateKey(readFileSync(pem));
  const jwk = createPublicKey(key).export({ format: 'jwk' });
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') throw new Error('only ECDSA P-256 keys are supported');
  const q = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return { key, blob: Buffer.concat([str('ecdsa-sha2-nistp256'), str('nistp256'), str(q)]) };
}
export const publicLine = (path) => `ecdsa-sha2-nistp256 ${loadKey(path).blob.toString('base64')}`;
export function sshsig(path, namespace, message) {
  const { key, blob } = loadKey(path);
  const signed = Buffer.concat([Buffer.from('SSHSIG'), str(namespace), str(''), str('sha512'), str(createHash('sha512').update(message).digest())]);
  const rs = sign('sha256', signed, { key, dsaEncoding: 'ieee-p1363' });
  const sig = Buffer.concat([str('ecdsa-sha2-nistp256'), str(Buffer.concat([mpint(rs.subarray(0, 32)), mpint(rs.subarray(32))]))]);
  const body = Buffer.concat([Buffer.from('SSHSIG'), u32(1), str(blob), str(namespace), str(''), str('sha512'), str(sig)]).toString('base64');
  return `-----BEGIN SSH SIGNATURE-----\n${body.match(/.{1,70}/g).join('\n')}\n-----END SSH SIGNATURE-----\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2), opt = (f) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : undefined; };
  try {
    if (a.includes('-y')) { console.log(publicLine(opt('-f'))); process.exit(0); }
    if (opt('-Y') === 'sign') {
      const file = a[a.length - 1], ns = opt('-n');
      if (!ns || !opt('-f') || !file || file === opt('-f')) throw new Error('usage: -Y sign -n <namespace> -f <key> <file>');
      writeFileSync(`${file}.sig`, sshsig(opt('-f'), ns, readFileSync(file))); process.exit(0);
    }
    throw new Error('only -y -f <key> and -Y sign -n <namespace> -f <key> <file> are supported');
  } catch (e) { console.error(`ssh-sign: ${e.message}`); process.exit(1); }
}
