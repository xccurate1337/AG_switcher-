import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';

const execFileAsync = promisify(execFile);

const CRED_TARGET_NAME = 'gemini:antigravity';
const DPAPI_FILE = 'credential.dpapi';
const META_FILE = 'credential.meta.json';

function encodePsCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

const CSHARP_CRED_HELPER = `
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

public static class AgCredHelper {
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

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern void CredFree(IntPtr credPtr);

    public static string Backup(string targetName, string dpapiPath) {
        IntPtr ptr;
        if (!CredRead(targetName, 1, 0, out ptr)) {
            int err = Marshal.GetLastWin32Error();
            throw new Exception("CredRead failed with Win32 error " + err);
        }
        try {
            CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
            byte[] blob = new byte[cred.CredentialBlobSize];
            if (cred.CredentialBlobSize > 0 && cred.CredentialBlob != IntPtr.Zero) {
                Marshal.Copy(cred.CredentialBlob, blob, 0, (int)cred.CredentialBlobSize);
            }
            byte[] protectedBlob = ProtectedData.Protect(blob, null, DataProtectionScope.CurrentUser);
            File.WriteAllBytes(dpapiPath, protectedBlob);
            return (cred.UserName ?? "antigravity") + "|" + cred.Persist.ToString();
        } finally {
            CredFree(ptr);
        }
    }

    public static void Restore(string targetName, string dpapiPath, string userName, uint persist) {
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
            cred.UserName = string.IsNullOrEmpty(userName) ? "antigravity" : userName;
            cred.CredentialBlobSize = (uint)blob.Length;
            cred.CredentialBlob = blobPtr;
            cred.Persist = persist > 0 ? persist : 2;
            if (!CredWrite(ref cred, 0)) {
                int err = Marshal.GetLastWin32Error();
                throw new Exception("CredWrite failed with Win32 error " + err);
            }
        } finally {
            Marshal.FreeCoTaskMem(blobPtr);
        }
    }
}
`;

export function hasSavedCredential(snapshotDir: string): boolean {
  return fs.existsSync(path.join(snapshotDir, DPAPI_FILE));
}

export async function backupAntigravityCredential(snapshotDir: string): Promise<void> {
  if (!fs.existsSync(snapshotDir)) {
    fs.mkdirSync(snapshotDir, { recursive: true });
  }
  const dpapiPath = path.join(snapshotDir, DPAPI_FILE);
  const metaPath = path.join(snapshotDir, META_FILE);

  const escapedDpapi = dpapiPath.replace(/'/g, "''");
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -TypeDefinition @'
${CSHARP_CRED_HELPER}
'@ -ReferencedAssemblies System.Security
$meta = [AgCredHelper]::Backup('${CRED_TARGET_NAME}', '${escapedDpapi}')
Write-Output $meta
`.trim();

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePsCommand(script)],
    { timeout: 15000, windowsHide: true }
  );

  const [userName, persistStr] = stdout.trim().split('|');
  const meta = {
    targetName: CRED_TARGET_NAME,
    userName: userName || 'antigravity',
    persist: Number(persistStr) || 2,
    savedAt: new Date().toISOString(),
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8');
}

export async function restoreAntigravityCredential(snapshotDir: string): Promise<void> {
  const dpapiPath = path.join(snapshotDir, DPAPI_FILE);
  const metaPath = path.join(snapshotDir, META_FILE);

  if (!fs.existsSync(dpapiPath)) {
    throw new Error('В снимке отсутствует токен Windows Credential Manager (credential.dpapi).');
  }

  let userName = 'antigravity';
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

  const escapedDpapi = dpapiPath.replace(/'/g, "''");
  const escapedUser = userName.replace(/'/g, "''");

  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -TypeDefinition @'
${CSHARP_CRED_HELPER}
'@ -ReferencedAssemblies System.Security
[AgCredHelper]::Restore('${CRED_TARGET_NAME}', '${escapedDpapi}', '${escapedUser}', ${persist})
Write-Output 'OK'
`.trim();

  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePsCommand(script)],
    { timeout: 15000, windowsHide: true }
  );
}
