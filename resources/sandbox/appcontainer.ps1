# Ejecuta UN comando dentro de un AppContainer de Windows con un Job Object. Lo lanza Nexu; la especificacion llega en un JSON.
# Sin capacidades no hay red (ni local); el sistema de archivos del usuario no es legible salvo lo concedido al SID del contenedor.
param([Parameter(Mandatory = $true)][string]$Spec)
$ErrorActionPreference = 'Stop'
$s = Get-Content -LiteralPath $Spec -Raw -Encoding UTF8 | ConvertFrom-Json
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class NexuBox {
  [StructLayout(LayoutKind.Sequential)] struct SECURITY_CAPABILITIES { public IntPtr AppContainerSid; public IntPtr Capabilities; public uint CapabilityCount; public uint Reserved; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct STARTUPINFO { public int cb; public string lpReserved; public string lpDesktop; public string lpTitle; public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags; public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError; }
  [StructLayout(LayoutKind.Sequential)] struct STARTUPINFOEX { public STARTUPINFO StartupInfo; public IntPtr lpAttributeList; }
  [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [StructLayout(LayoutKind.Sequential)] struct BASIC { public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
  [StructLayout(LayoutKind.Sequential)] struct IO { public ulong a, b, c, d, e, f; }
  [StructLayout(LayoutKind.Sequential)] struct EXTENDED { public BASIC Basic; public IO Io; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
  [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public bool bInheritHandle; }

  [DllImport("userenv.dll", CharSet = CharSet.Unicode)] static extern int CreateAppContainerProfile(string name, string display, string desc, IntPtr caps, uint count, out IntPtr sid);
  [DllImport("userenv.dll", CharSet = CharSet.Unicode)] static extern int DeleteAppContainerProfile(string name);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr str);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSidToSid(string str, out IntPtr sid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attr, IntPtr value, IntPtr size, IntPtr prev, IntPtr ret);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFOEX si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFile(string name, uint access, uint share, ref SECURITY_ATTRIBUTES sa, uint disposition, uint attrs, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr sa, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int cls, ref EXTENDED info, int len);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr proc);
  [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr proc, uint code);
  [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr t);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

  static Exception Fail(string what) { return new Win32Exception(Marshal.GetLastWin32Error(), what); }

  public static string Create(string name) {
    IntPtr sid; int hr = CreateAppContainerProfile(name, name, "Nexu: comprobaciones aisladas", IntPtr.Zero, 0, out sid);
    if (hr != 0) throw new Exception("CreateAppContainerProfile 0x" + hr.ToString("X8"));
    IntPtr str; if (!ConvertSidToStringSid(sid, out str)) throw Fail("ConvertSidToStringSid");
    return Marshal.PtrToStringUni(str);
  }
  public static void Delete(string name) { DeleteAppContainerProfile(name); }

  // -1 = se agoto el tiempo. No se concede ninguna capacidad: el contenedor no tiene red.
  public static long Run(string sidText, string command, string cwd, string env, string outFile, uint timeoutMs, ulong memoryBytes, uint maxProcesses) {
    IntPtr sid; if (!ConvertStringSidToSid(sidText, out sid)) throw Fail("sid");
    var sc = new SECURITY_CAPABILITIES(); sc.AppContainerSid = sid;
    var sa = new SECURITY_ATTRIBUTES(); sa.nLength = Marshal.SizeOf(sa); sa.bInheritHandle = true;
    IntPtr output = CreateFile(outFile, 0x40000000, 3, ref sa, 2, 0x80, IntPtr.Zero);
    IntPtr nul = CreateFile("NUL", 0x80000000, 3, ref sa, 3, 0x80, IntPtr.Zero);
    if (output == new IntPtr(-1) || nul == new IntPtr(-1)) throw Fail("salida");

    IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
    var list = Marshal.AllocHGlobal(size);
    if (!InitializeProcThreadAttributeList(list, 2, 0, ref size)) throw Fail("attr");
    var psc = Marshal.AllocHGlobal(Marshal.SizeOf(sc)); Marshal.StructureToPtr(sc, psc, false);
    if (!UpdateProcThreadAttribute(list, 0, (IntPtr)0x20009, psc, (IntPtr)Marshal.SizeOf(sc), IntPtr.Zero, IntPtr.Zero)) throw Fail("capabilities");
    // solo se heredan los dos manejadores de entrada y salida
    var handles = Marshal.AllocHGlobal(IntPtr.Size * 2); Marshal.WriteIntPtr(handles, 0, output); Marshal.WriteIntPtr(handles, IntPtr.Size, nul);
    if (!UpdateProcThreadAttribute(list, 0, (IntPtr)0x20002, handles, (IntPtr)(IntPtr.Size * 2), IntPtr.Zero, IntPtr.Zero)) throw Fail("handles");

    var si = new STARTUPINFOEX(); si.StartupInfo.cb = Marshal.SizeOf(si); si.StartupInfo.dwFlags = 0x100; si.StartupInfo.hStdInput = nul; si.StartupInfo.hStdOutput = output; si.StartupInfo.hStdError = output; si.lpAttributeList = list;

    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    var lim = new EXTENDED(); lim.Basic.LimitFlags = 0x2000 | 0x200 | 0x8 | 0x400; // matar al cerrar, memoria del job, procesos activos, sin ventana de error
    lim.Basic.ActiveProcessLimit = maxProcesses; lim.JobMemoryLimit = (UIntPtr)memoryBytes;
    if (!SetInformationJobObject(job, 9, ref lim, Marshal.SizeOf(lim))) throw Fail("limites");

    PROCESS_INFORMATION pi; var envPtr = Marshal.StringToHGlobalUni(env);
    // suspendido + atributos extendidos + entorno unicode + sin ventana
    if (!CreateProcess(null, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, true, 0x4 | 0x80000 | 0x400 | 0x08000000, envPtr, cwd, ref si, out pi)) throw Fail("CreateProcess");
    try {
      // si no entra en el job no se deja correr
      if (!AssignProcessToJobObject(job, pi.hProcess)) { TerminateProcess(pi.hProcess, 1); throw Fail("job"); }
      ResumeThread(pi.hThread);
      if (WaitForSingleObject(pi.hProcess, timeoutMs) != 0) { TerminateJobObject(job, 1); return -1; }
      uint code; GetExitCodeProcess(pi.hProcess, out code); return code;
    } finally {
      TerminateJobObject(job, 1); CloseHandle(job); CloseHandle(pi.hProcess); CloseHandle(pi.hThread); CloseHandle(output); CloseHandle(nul);
    }
  }
}
'@
if ($s.action -eq 'create') { [Console]::Out.Write([NexuBox]::Create($s.name)); exit 0 }
if ($s.action -eq 'delete') { [NexuBox]::Delete($s.name); exit 0 }
$block = (($s.env.PSObject.Properties | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join [char]0) + [char]0 + [char]0
$code = [NexuBox]::Run($s.sid, $s.command, $s.cwd, $block, $s.output, [uint32]$s.timeoutMs, [uint64]$s.memory, [uint32]$s.processes)
[Console]::Out.Write($code)
