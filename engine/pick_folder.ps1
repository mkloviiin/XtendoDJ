# Ventana de Windows para elegir una carpeta (la moderna, con barra de direcciones). La usa server.py.
# Escribe la ruta elegida en la salida estándar, o nada si se cancela.
param([string]$Initial = "", [string]$Title = "Elige una carpeta")
$ErrorActionPreference = "Stop"
Add-Type -Language CSharp @'
using System;
using System.Runtime.InteropServices;
public static class XtPick {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialog { }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
  }
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem ppv);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

  // Trae al frente una ventana propia. Windows no deja que un proceso en segundo plano tome el foco,
  // así que se engancha un momento a la cola de entrada de la ventana que está al frente.
  public static void Front(IntPtr h) {
    uint fg = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero), me = GetCurrentThreadId();
    bool att = fg != 0 && fg != me && AttachThreadInput(me, fg, true);
    BringWindowToTop(h); SetForegroundWindow(h);
    if (att) AttachThreadInput(me, fg, false);
    if (GetForegroundWindow() != h) {   // último recurso: un toque de Alt libera el bloqueo de foco de Windows
      keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
      SetForegroundWindow(h);
    }
  }

  // owner es una ventana de este mismo proceso: si el dueño fuera la ventana del navegador,
  // el diálogo la deshabilitaría y quedaría sin responder a los clics.
  public static string Pick(string initial, string title, IntPtr owner) {
    IFileDialog d = (IFileDialog)new FileOpenDialog();
    uint o; d.GetOptions(out o);
    d.SetOptions(o | 0x20 | 0x40);            // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM
    d.SetTitle(title);
    d.SetOkButtonLabel("Usar esta carpeta");
    if (!string.IsNullOrEmpty(initial)) {
      try { IShellItem f; SHCreateItemFromParsingName(initial, IntPtr.Zero, typeof(IShellItem).GUID, out f); d.SetFolder(f); } catch { }
    }
    if (d.Show(owner) != 0) return "";   // cancelada
    IShellItem r; d.GetResult(out r);
    string path; r.GetDisplayName(0x80058000, out path);   // SIGDN_FILESYSPATH
    return path;
  }
}
'@
# dueño invisible y siempre encima, para que el diálogo salga al frente del navegador y no se pierda detrás
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.Text = "XtendoDJ"; $owner.TopMost = $true; $owner.FormBorderStyle = "None"; $owner.Opacity = 0
$owner.StartPosition = "CenterScreen"; $owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Show(); [XtPick]::Front($owner.Handle)
try { $path = [XtPick]::Pick($Initial, $Title, $owner.Handle) } finally { $owner.Close() }
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::Out.Write($path)
