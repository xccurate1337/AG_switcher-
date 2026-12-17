import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';

const execFileAsync = promisify(execFile);

const CRED_TARGET_NAME = 'gemini:antigravity';
const CRED_UNIFIED_TARGET_NAME = 'gemini:antigravity-unified';
const DPAPI_FILE = 'credential.dpapi';
const META_FILE = 'credential.meta.json';
const UNIFIED_DPAPI_FILE = 'credential-unified.dpapi';
const UNIFIED_META_FILE = 'credential-unified.meta.json';

function encodePsCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

const CSHARP_CRED_HELPER = `
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

public static class AgCredHelper {
    private const int ERROR_NOT_FOUND = 1168;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct CREDENTIAL {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredRead(string target, uint type, uint flags, out IntPtr credPtr);

    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredWrite(ref CREDENTIAL cred, uint flags);

    [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredDelete(string target, uint type, uint flags);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern void CredFree(IntPtr credPtr);

    public static string TryBackup(string targetName, string dpapiPath, string defaultUser) {
        IntPtr ptr;
        if (!CredRead(targetName, 1, 0, out ptr)) {
            int err = Marshal.GetLastWin32Error();
            if (err == ERROR_NOT_FOUND) {
                return "MISSING";
            }
            throw new Exception("CredRead failed for " + targetName + " with Win32 error " + err);
        }
        try {
            CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
            byte[] blob = new byte[cred.CredentialBlobSize];
            if (cred.CredentialBlobSize > 0 && cred.CredentialBlob != IntPtr.Zero) {
                Marshal.Copy(cred.CredentialBlob, blob, 0, (int)cred.CredentialBlobSize);
            }
            byte[] protectedBlob = ProtectedData.Protect(blob, null, DataProtectionScope.CurrentUser);
            File.WriteAllBytes(dpapiPath, protectedBlob);
            return "FOUND|" + (cred.UserName ?? defaultUser) + "|" + cred.Persist.ToString();
        } finally {
            CredFree(ptr);
        }
    }

    public static void Restore(string targetName, string dpapiPath, string userName, uint persist, string defaultUser) {
        byte[] protectedBlob = File.ReadAllBytes(dpapiPath);
        byte[] blob = ProtectedData.Unprotect(protectedBlob, null, DataProtectionScope.CurrentUser);
        IntPtr blobPtr = Marshal.AllocCoTaskMem(blob.Length);
        try {
            if (blob.Length > 0) {
                Marshal.Copy(blob, 0, blobPtr, blob.Length);
            }
            CREDENTIAL cred = new CREDENTIAL();
            cred.Type = 1;
            cred.TargetName = targetName;
            cred.UserName = string.IsNullOrEmpty(userName) ? defaultUser : userName;
            cred.CredentialBlobSize = (uint)blob.Length;
            cred.CredentialBlob = blobPtr;
            cred.Persist = persist > 0 ? persist : 2;
            if (!CredWrite(ref cred, 0)) {
                int err = Marshal.GetLastWin32Error();
                throw new Exception("CredWrite failed for " + targetName + " with Win32 error " + err);
            }
        } finally {
            Marshal.FreeCoTaskMem(blobPtr);
        }
    }

    public static void DeleteIfExists(string targetName) {
        if (!CredDelete(targetName, 1, 0)) {
            int err = Marshal.GetLastWin32Error();
            if (err != ERROR_NOT_FOUND) {
                throw new Exception("CredDelete failed for " + targetName + " with Win32 error " + err);
            }
        }
    }
}
`;

function removeIfExists(filePath: string): void {
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

function readMeta(metaPath: string, defaultUser: string): { userName: string; persist: number } {
  let userName = defaultUser;
  let persist = 2;
  if (fs.existsSync(metaPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
        userName?: string;
        persist?: number;
      };
      if (parsed.userName) userName = parsed.userName;
      if (typeof parsed.persist === 'number' && parsed.persist > 0) persist = parsed.persist;
    } catch {
      // use defaults
    }
  }
  return { userName, persist };
}

export function hasSavedCredential(snapshotDir: string): boolean {
  return (
    fs.existsSync(path.join(snapshotDir, DPAPI_FILE)) ||
    fs.existsSync(path.join(snapshotDir, UNIFIED_DPAPI_FILE))
  );
}

export async function backupAntigravityCredential(snapshotDir: string): Promise<void> {
  if (!fs.existsSync(snapshotDir)) {
    fs.mkdirSync(snapshotDir, { recursive: true });
  }
  const dpapiPath = path.join(snapshotDir, DPAPI_FILE);
  const metaPath = path.join(snapshotDir, META_FILE);
  const unifiedDpapiPath = path.join(snapshotDir, UNIFIED_DPAPI_FILE);
  const unifiedMetaPath = path.join(snapshotDir, UNIFIED_META_FILE);

  const escapedDpapi = dpapiPath.replace(/'/g, "''");
  const escapedUnifiedDpapi = unifiedDpapiPath.replace(/'/g, "''");
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -TypeDefinition @'
${CSHARP_CRED_HELPER}
'@ -ReferencedAssemblies System.Security
$primary = [AgCredHelper]::TryBackup('${CRED_TARGET_NAME}', '${escapedDpapi}', 'antigravity')
$unified = [AgCredHelper]::TryBackup('${CRED_UNIFIED_TARGET_NAME}', '${escapedUnifiedDpapi}', 'antigravity-unified')
if ($primary -eq 'MISSING' -and $unified -eq 'MISSING') {
  throw 'CredRead failed: neither ${CRED_TARGET_NAME} nor ${CRED_UNIFIED_TARGET_NAME} found.'
}
Write-Output ("PRIMARY=" + $primary)
Write-Output ("UNIFIED=" + $unified)
`.trim();

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePsCommand(script)],
    { timeout: 15000, windowsHide: true }
  );

  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const primaryLine = lines.find((l) => l.startsWith('PRIMARY='))?.slice('PRIMARY='.length) ?? 'MISSING';
  const unifiedLine = lines.find((l) => l.startsWith('UNIFIED='))?.slice('UNIFIED='.length) ?? 'MISSING';

  if (primaryLine.startsWith('FOUND|')) {
    const [, userName, persistStr] = primaryLine.split('|');
    const meta = {
      targetName: CRED_TARGET_NAME,
      userName: userName || 'antigravity',
      persist: Number(persistStr) || 2,
      savedAt: new Date().toISOString(),
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8');
  } else {
    removeIfExists(dpapiPath);
    removeIfExists(metaPath);
  }

  if (unifiedLine.startsWith('FOUND|')) {
    const [, userName, persistStr] = unifiedLine.split('|');
    const unifiedMeta = {
      targetName: CRED_UNIFIED_TARGET_NAME,
      userName: userName || 'antigravity-unified',
      persist: Number(persistStr) || 2,
      savedAt: new Date().toISOString(),
    };
    fs.writeFileSync(unifiedMetaPath, JSON.stringify(unifiedMeta, null, 2), 'utf-8');
  } else {
    removeIfExists(unifiedDpapiPath);
    removeIfExists(unifiedMetaPath);
  }
}

export async function restoreAntigravityCredential(snapshotDir: string): Promise<void> {
  const dpapiPath = path.join(snapshotDir, DPAPI_FILE);
  const metaPath = path.join(snapshotDir, META_FILE);
  const unifiedDpapiPath = path.join(snapshotDir, UNIFIED_DPAPI_FILE);
  const unifiedMetaPath = path.join(snapshotDir, UNIFIED_META_FILE);

  const hasPrimary = fs.existsSync(dpapiPath);
  const hasUnified = fs.existsSync(unifiedDpapiPath);

  if (!hasPrimary && !hasUnified) {
    throw new Error('В снимке отсутствует токен Windows Credential Manager (credential.dpapi).');
  }

  const primaryMeta = readMeta(metaPath, 'antigravity');
  const unifiedMeta = readMeta(unifiedMetaPath, 'antigravity-unified');

  const escapedDpapi = dpapiPath.replace(/'/g, "''");
  const escapedUser = primaryMeta.userName.replace(/'/g, "''");
  const escapedUnifiedDpapi = unifiedDpapiPath.replace(/'/g, "''");
  const escapedUnifiedUser = unifiedMeta.userName.replace(/'/g, "''");

  const primaryAction = hasPrimary
    ? `[AgCredHelper]::Restore('${CRED_TARGET_NAME}', '${escapedDpapi}', '${escapedUser}', ${primaryMeta.persist}, 'antigravity')`
    : `[AgCredHelper]::DeleteIfExists('${CRED_TARGET_NAME}')`;

  const unifiedAction = hasUnified
    ? `[AgCredHelper]::Restore('${CRED_UNIFIED_TARGET_NAME}', '${escapedUnifiedDpapi}', '${escapedUnifiedUser}', ${unifiedMeta.persist}, 'antigravity-unified')`
    : `[AgCredHelper]::DeleteIfExists('${CRED_UNIFIED_TARGET_NAME}')`;

  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -TypeDefinition @'
${CSHARP_CRED_HELPER}
'@ -ReferencedAssemblies System.Security
${primaryAction}
${unifiedAction}
Write-Output 'OK'
`.trim();

  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePsCommand(script)],
    { timeout: 15000, windowsHide: true }
  );
}
