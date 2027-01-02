# The fixed helper accepts a single JSON request on stdin. Never return titles or paths.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
$q = [Console]::ReadLine() | ConvertFrom-Json
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class WorkspaceWindows {
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct Placement {
        public int length, flags, show;
        public Point min, max;
        public Rect normal;
    }
    delegate bool Visitor(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visitor fn, IntPtr data);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int key);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr hwnd, ref Placement p);
    [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr hwnd, ref Placement p);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr mode);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);

    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetWindowText(IntPtr hwnd, System.Text.StringBuilder text, int size);

    // These launcher processes exit after handing off. Never use a generic
    // Chrome window as a fallback, even if it is the only one left.
    static bool LiveCenter(IntPtr hwnd) {
        var text = new System.Text.StringBuilder(256);
        GetWindowText(hwnd, text, text.Capacity);
        return MatchesCenterTitle(text.ToString());
    }

    public static bool MatchesCenterTitle(string title) {
        return System.Text.RegularExpressions.Regex.IsMatch(title,
            @"\A(?:TikTok )?LIVE Center(?: - Google Chrome)?\z",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);
    }

    static object Area(Screen s) {
        var a = s.WorkingArea;
        return new { id=s.DeviceName, x=a.X, y=a.Y, width=a.Width, height=a.Height, primary=s.Primary };
    }

    public static object Run(string file, string action, string expected, int x, int y, int width, int height, string state, string display) {
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        var processes = new Dictionary<int,string>();
        var name = Path.GetFileNameWithoutExtension(file);
        bool wave = name.Equals("Elgato Wave Link", StringComparison.OrdinalIgnoreCase);
        bool center = name.Equals("TikTok LIVE Center", StringComparison.OrdinalIgnoreCase);
        if ((wave || center) && action=="close") return new { status="blocked" };
        bool inaccessible = false;
        foreach (var p in Process.GetProcessesByName(wave ? "Elgato.WaveLink" : center ? "chrome" : name)) {
            using (p) {
                try {
                    var path = p.MainModule.FileName;
                    bool matches = wave ? path.EndsWith(@"\Elgato.WaveLink.exe", StringComparison.OrdinalIgnoreCase)
                        : center ? path.EndsWith(@"\Google\Chrome\Application\chrome.exe", StringComparison.OrdinalIgnoreCase)
                        : String.Equals(path, file, StringComparison.OrdinalIgnoreCase);
                    if (matches)
                        processes[p.Id] = p.StartTime.ToFileTimeUtc().ToString();
                } catch {
                    if (!p.HasExited) inaccessible = true;
                }
            }
        }
        if (inaccessible && !center) return new { status="blocked" };
        if (processes.Count == 0) return new { status=inaccessible?"blocked":"absent" };
        var windows = new List<IntPtr>();
        if (!EnumWindows(delegate(IntPtr h, IntPtr unused) {
            int pid;
            GetWindowThreadProcessId(h, out pid);
            if (!processes.ContainsKey(pid) || GetWindow(h, 4)!=IntPtr.Zero || (GetWindowLong(h,-20) & 0x80)!=0 ||
                !(IsWindowVisible(h) || IsIconic(h))) return true;
            if (!center || LiveCenter(h)) windows.Add(h);
            return true;
        }, IntPtr.Zero)) throw new Exception();
        if (windows.Count == 0) return new { status=center?"noCenter":"background" };
        if (windows.Count != 1) return new { status="ambiguous" };
        var hwnd = windows[0];
        int owner, cloaked;
        GetWindowThreadProcessId(hwnd, out owner);
        if (DwmGetWindowAttribute(hwnd,14,out cloaked,4)!=0 || cloaked!=0) return new { status="blocked" };
        var token = owner + ":" + processes[owner] + ":" + hwnd;
        using (var p = Process.GetProcessById(owner)) {
            if (p.StartTime.ToFileTimeUtc().ToString()!=processes[owner]) throw new Exception();
        }
        var wp = new Placement { length=Marshal.SizeOf(typeof(Placement)) };
        if (!GetWindowPlacement(hwnd,ref wp)) return new { status="noBounds" };
        if (action=="inspect") {
            var r = wp.normal;
            if (r.right<=r.left || r.bottom<=r.top || (r.left==-32000 && r.top==-32000))
                return new { status="noBounds" };
            var s = Screen.FromHandle(hwnd);
            var displays = Array.ConvertAll(Screen.AllScreens, a => Area(a));
            // WINDOWPLACEMENT uses workspace coordinates for non-tool windows.
            var layout = new { area=Area(s), x=r.left+s.WorkingArea.X-s.Bounds.X, y=r.top+s.WorkingArea.Y-s.Bounds.Y,
                width=r.right-r.left, height=r.bottom-r.top, state=IsIconic(hwnd)?"minimized":wp.show==3?"maximized":"normal" };
            return new { status="found", token, pid=owner, layout, displays };
        }
        if (expected!=token || (center && !LiveCenter(hwnd))) return new { status="changed" };
        bool ok;
        if (action=="close") {
            ok = PostMessage(hwnd,0x10,IntPtr.Zero,IntPtr.Zero); // WM_CLOSE, never terminate
        } else {
            if (action=="move") {
                var s = Array.Find(Screen.AllScreens, a => a.DeviceName==display);
                if (s==null || width<=0 || height<=0) return new { status="changed" };
                x -= s.WorkingArea.X-s.Bounds.X;
                y -= s.WorkingArea.Y-s.Bounds.Y;
                wp.normal = new Rect {left=x,top=y,right=x+width,bottom=y+height};
            } else if (action!="minimize") throw new Exception();
            wp.flags=4; // WPF_ASYNCWINDOWPLACEMENT
            wp.show=state=="maximized"?3:state=="minimized"?7:4;
            ok = SetWindowPlacement(hwnd,ref wp);
        }
        return new { status=ok?"ok":"blocked" };
    }
}
'@
$r = $q.bounds
[WorkspaceWindows]::Run($q.file,$q.action,$q.token,$r.x,$r.y,$r.width,$r.height,$r.state,$r.display) | ConvertTo-Json -Depth 5 -Compress
