import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, writeFileSync, type BigIntStats } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const checked = new Map<string, string>();
// NTFS ChangeTime changes when its security descriptor changes. Nanoseconds avoid
// rounding away rapid changes; include object identity and ownership/mode as well.
const securityStamp = (stat: BigIntStats) => `${stat.dev}:${stat.ino}:${stat.birthtimeNs}:${stat.ctimeNs}:${stat.uid}:${stat.gid}:${stat.mode}:${stat.nlink}`;
/** Credentials and offline prose must be restricted by the OS, including on Windows. */
export function ensurePrivateDirectory(directory: string): string {
  const target = path.resolve(directory);
  let created = false;
  try { mkdirSync(target, { mode: 0o700 }); created = true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const stat = lstatSync(target, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Private directory must be a real directory.');
  // POSIX permission and ownership checks are cheap and must run on every access.
  if (process.platform !== 'win32') {
    if (stat.uid !== BigInt(process.geteuid!()) || (stat.mode & 0o077n) !== 0n) throw new Error('Private directory must belong to this user and have mode 0700.');
    return target;
  }
  if (checked.get(target) !== securityStamp(stat)) {
    if (process.platform === 'win32') {
      const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
$ErrorActionPreference='Stop'
$p=$env:MARGINALIA_PRIVATE_PATH
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl=[System.IO.Directory]::GetAccessControl($p)
if($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value){throw 'Private directory belongs to another user'}
if($env:MARGINALIA_PRIVATE_CREATE -eq '1'){
  $acl.SetAccessRuleProtection($true,$false)
  foreach($rule in @($acl.Access)){$acl.RemoveAccessRuleSpecific($rule)}
  $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  $acl.AddAccessRule($rule)
  [System.IO.Directory]::SetAccessControl($p,$acl)
  $acl=[System.IO.Directory]::GetAccessControl($p)
}
if(-not $acl.AreAccessRulesProtected){throw 'Private directory must not inherit access'}
foreach($rule in $acl.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value){throw 'Private directory allows another user'}}
`], { env: { ...process.env, MARGINALIA_PRIVATE_PATH: target, MARGINALIA_PRIVATE_CREATE: created ? '1' : '0' }, encoding: 'utf8', windowsHide: true });
      if (result.status !== 0) throw new Error(`Could not verify owner-only Windows access for the private directory: ${result.error?.message || result.stderr.trim()}`);
    }
    // Keep the pre-validation stamp: a concurrent change forces the next call to
    // verify again rather than blessing metadata captured after the ACL check.
    checked.set(target, securityStamp(stat));
  }
  return target;
}

export function assertPrivateFile(filename: string): void {
  ensurePrivateDirectory(path.dirname(filename));
  const stat = lstatSync(filename, { bigint: true });
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n) throw new Error('Private file must be a regular, unlinked file.');
  if (process.platform === 'win32' && checked.get(filename) !== securityStamp(stat)) {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
$ErrorActionPreference='Stop'
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl=[System.IO.File]::GetAccessControl($env:MARGINALIA_PRIVATE_PATH)
if($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value){throw 'Private file belongs to another user'}
foreach($rule in $acl.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value){throw 'Private file allows another user'}}
`], { env: { ...process.env, MARGINALIA_PRIVATE_PATH: filename }, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error('Could not verify owner-only Windows access for the private file.');
    checked.set(filename, securityStamp(stat));
  }
  if (process.platform !== 'win32' && (stat.uid !== BigInt(process.geteuid!()) || (stat.mode & 0o077n) !== 0n)) throw new Error('Private file must have mode 0600 and belong to this user.');
}

export function writePrivateFile(filename: string, value: string | Uint8Array): void {
  ensurePrivateDirectory(path.dirname(filename));
  const fd = openSync(filename, 'wx', 0o600);
  try { writeFileSync(fd, value); } finally { closeSync(fd); }
  if (process.platform !== 'win32') chmodSync(filename, 0o600);
  assertPrivateFile(filename);
}
