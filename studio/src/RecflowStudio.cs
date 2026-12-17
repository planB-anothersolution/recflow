// recflow Studio - WinForms + WebView2 のホスト
//
// ・C# 5（Windows 標準の csc.exe = C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe）でビルドできる書き方だけを使う
//   （文字列補間 $"..."、?.、nameof、=> のプロパティ などは使わない）
// ・画面は studio\ui の HTML/JS。C# はファイル操作と node.exe の起動だけを受け持つ
//
// ビルド: studio\build-studio.cmd
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("recflow Studio")]
[assembly: System.Reflection.AssemblyVersion("0.2.0.0")]

namespace Recflow
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string open = args.Length > 0 ? Path.GetFullPath(args[0]) : null;
            Application.Run(new MainForm(open));
        }
    }

    class MainForm : Form
    {
        readonly string appDir;
        readonly string uiDir;
        readonly string openPath;
        readonly WebView2 web;
        readonly JavaScriptSerializer json = new JavaScriptSerializer();
        readonly UTF8Encoding utf8NoBom = new UTF8Encoding(false);
        Process running;
        string lastDir;
        bool allowClose;

        public MainForm(string openPath)
        {
            this.openPath = openPath;
            appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            uiDir = Path.Combine(appDir, @"studio\ui");
            json.MaxJsonLength = int.MaxValue;
            lastDir = Path.Combine(appDir, "examples");

            Text = "recflow Studio";
            Width = 1440;
            Height = 920;
            StartPosition = FormStartPosition.CenterScreen;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            web = new WebView2();
            web.Dock = DockStyle.Fill;
            Controls.Add(web);

            Load += OnLoad;
            FormClosing += OnFormClosing;
        }

        // ------------------------------------------------------------ 起動
        async void OnLoad(object sender, EventArgs e)
        {
            if (!File.Exists(Path.Combine(uiDir, "index.html")))
            {
                MessageBox.Show(this, "画面ファイルが見つかりません:\n" + uiDir, "recflow Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
                return;
            }
            try
            {
                string dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"recflow-studio\WebView2");
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, dataDir);
                await web.EnsureCoreWebView2Async(env);
            }
            catch (Exception ex)
            {
                MessageBox.Show(this,
                    "WebView2 を起動できませんでした。\n\n" +
                    "・Microsoft Edge WebView2 ランタイムが入っているか確認してください（Windows 10/11 には通常入っています）\n" +
                    "・WebView2Loader.dll が RecflowStudio.exe と同じフォルダにあるか確認してください\n\n" + ex.Message,
                    "recflow Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
                return;
            }

            CoreWebView2 core = web.CoreWebView2;
            core.Settings.AreDevToolsEnabled = true;   // F12 で開発者ツール
            core.Settings.IsStatusBarEnabled = false;
            core.SetVirtualHostNameToFolderMapping("studio.local", uiDir, CoreWebView2HostResourceAccessKind.Allow);
            core.WebMessageReceived += OnWebMessage;
            core.Navigate("https://studio.local/index.html");
        }

        // ------------------------------------------------------------ JS からの呼び出し
        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            Dictionary<string, object> msg;
            try { msg = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson); }
            catch { return; }

            object id = Get(msg, "id");
            string cmd = Str(msg, "cmd");
            Dictionary<string, object> args = Get(msg, "args") as Dictionary<string, object>;
            if (args == null) args = new Dictionary<string, object>();

            var reply = new Dictionary<string, object>();
            reply["id"] = id;
            try
            {
                reply["result"] = Dispatch(cmd, args);
                reply["ok"] = true;
            }
            catch (Exception ex)
            {
                reply["ok"] = false;
                reply["error"] = ex.Message;
            }
            Post(reply);
        }

        object Dispatch(string cmd, Dictionary<string, object> a)
        {
            switch (cmd)
            {
                case "getInfo": return GetInfo();
                case "openScenario": return OpenScenario();
                case "saveScenario": return SaveScenario(Str(a, "path"), Str(a, "suggest"), Str(a, "text"));
                case "importRecording": return ImportRecording(Str(a, "baseDir"));
                case "saveFlow": return SaveFlow(Str(a, "baseDir"), Str(a, "suggest"), Str(a, "text"));
                case "pickFile": return PickFile(Str(a, "baseDir"), Str(a, "filter"));
                case "readFile": return File.ReadAllText(Resolve(Str(a, "baseDir"), Str(a, "path")), Encoding.UTF8);
                case "run": return Run(Str(a, "path"), Bool(a, "headful"), Bool(a, "slow"));
                case "stop": return Stop();
                case "openFolder": return OpenFolder(Str(a, "path"));
                default: throw new Exception("不明なコマンド: " + cmd);
            }
        }

        // ------------------------------------------------------------ 各コマンド
        Dictionary<string, object> GetInfo()
        {
            var d = new Dictionary<string, object>();
            d["appDir"] = appDir;
            d["node"] = NodePath();
            d["browser"] = "自動検出（Chrome → Edge）";
            if (openPath != null && File.Exists(openPath)) d["openPath"] = openPath;
            return d;
        }

        Dictionary<string, object> OpenScenario()
        {
            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = "シナリオを開く";
                dlg.Filter = "シナリオ (*.json)|*.json|すべてのファイル (*.*)|*.*";
                dlg.InitialDirectory = ExistingDir(lastDir);
                if (dlg.ShowDialog(this) != DialogResult.OK) return null;
                lastDir = Path.GetDirectoryName(dlg.FileName);
                var d = new Dictionary<string, object>();
                d["path"] = dlg.FileName;
                d["text"] = File.ReadAllText(dlg.FileName, Encoding.UTF8);
                return d;
            }
        }

        Dictionary<string, object> SaveScenario(string path, string suggest, string text)
        {
            if (string.IsNullOrEmpty(path))
            {
                using (var dlg = new SaveFileDialog())
                {
                    dlg.Title = "シナリオを保存（flows や data と同じフォルダに置いてください）";
                    dlg.Filter = "シナリオ (*.json)|*.json";
                    dlg.FileName = string.IsNullOrEmpty(suggest) ? "scenario.json" : suggest;
                    dlg.InitialDirectory = ExistingDir(lastDir);
                    if (dlg.ShowDialog(this) != DialogResult.OK) return null;
                    path = dlg.FileName;
                    lastDir = Path.GetDirectoryName(path);
                }
            }
            File.WriteAllText(path, text, utf8NoBom);
            var d = new Dictionary<string, object>();
            d["path"] = path;
            return d;
        }

        Dictionary<string, object> ImportRecording(string baseDir)
        {
            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = "Chrome Recorder で書き出した JSON を選ぶ";
                dlg.Filter = "Recorder の JSON (*.json)|*.json";
                string downloads = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
                dlg.InitialDirectory = ExistingDir(Directory.Exists(downloads) ? downloads : baseDir);
                if (dlg.ShowDialog(this) != DialogResult.OK) return null;
                var d = new Dictionary<string, object>();
                d["path"] = dlg.FileName;
                d["text"] = File.ReadAllText(dlg.FileName, Encoding.UTF8);
                return d;
            }
        }

        Dictionary<string, object> SaveFlow(string baseDir, string suggest, string text)
        {
            if (string.IsNullOrEmpty(baseDir)) throw new Exception("先にシナリオを保存してください");
            string target = Path.GetFullPath(Path.Combine(baseDir, suggest.Replace('/', '\\')));
            using (var dlg = new SaveFileDialog())
            {
                dlg.Title = "変数化した録画を保存";
                dlg.Filter = "録画テンプレート (*.json)|*.json";
                dlg.InitialDirectory = EnsureDir(Path.GetDirectoryName(target));
                dlg.FileName = Path.GetFileName(target);
                if (dlg.ShowDialog(this) != DialogResult.OK) return null;
                target = dlg.FileName;
            }
            File.WriteAllText(target, text, utf8NoBom);
            var d = new Dictionary<string, object>();
            d["path"] = target;
            d["rel"] = Relative(baseDir, target);
            return d;
        }

        Dictionary<string, object> PickFile(string baseDir, string filter)
        {
            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = "ファイルを選ぶ";
                if (filter == "csv") dlg.Filter = "CSV (*.csv)|*.csv|すべてのファイル (*.*)|*.*";
                else if (filter == "json") dlg.Filter = "JSON (*.json)|*.json|すべてのファイル (*.*)|*.*";
                else dlg.Filter = "すべてのファイル (*.*)|*.*";
                dlg.InitialDirectory = ExistingDir(baseDir);
                if (dlg.ShowDialog(this) != DialogResult.OK) return null;
                var d = new Dictionary<string, object>();
                d["path"] = dlg.FileName;
                d["rel"] = string.IsNullOrEmpty(baseDir) ? dlg.FileName : Relative(baseDir, dlg.FileName);
                return d;
            }
        }

        bool Run(string scenarioPath, bool headful, bool slow)
        {
            if (running != null && !running.HasExited) throw new Exception("実行中です");
            if (string.IsNullOrEmpty(scenarioPath) || !File.Exists(scenarioPath)) throw new Exception("シナリオを保存してから実行してください");

            string cli = Path.Combine(appDir, @"src\cli.js");
            var sb = new StringBuilder();
            sb.Append(Quote(cli)).Append(" run ").Append(Quote(scenarioPath));
            if (headful) sb.Append(" --headful");
            if (slow) sb.Append(" --slowmo 80");

            var psi = new ProcessStartInfo(NodePath(), sb.ToString());
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.WorkingDirectory = Path.GetDirectoryName(scenarioPath);
            psi.EnvironmentVariables["NO_COLOR"] = "1";

            var p = new Process();
            p.StartInfo = psi;
            p.EnableRaisingEvents = true;
            p.OutputDataReceived += delegate(object s, DataReceivedEventArgs ev) { if (ev.Data != null) PostLog(ev.Data); };
            p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs ev) { if (ev.Data != null) PostLog(ev.Data); };
            p.Exited += delegate(object s, EventArgs ev)
            {
                // 出力を最後まで読み切ってから終了を通知
                try { p.WaitForExit(); } catch { }
                int code = -1;
                try { code = p.ExitCode; } catch { }
                var d = new Dictionary<string, object>();
                d["event"] = "exit";
                d["code"] = stopping ? -1 : code;
                stopping = false;
                Post(d);
            };

            PostLog("$ " + Path.GetFileName(NodePath()) + " " + sb.ToString());
            try { p.Start(); }
            catch (Exception ex)
            {
                throw new Exception("node.exe を起動できません（" + NodePath() + "）: " + ex.Message);
            }
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            running = p;
            return true;
        }

        bool stopping;

        bool Stop()
        {
            if (running == null || running.HasExited) return false;
            stopping = true;
            // node と、そこから起動した Chrome をまとめて終了
            try
            {
                var kill = new ProcessStartInfo("taskkill", "/PID " + running.Id + " /T /F");
                kill.CreateNoWindow = true;
                kill.UseShellExecute = false;
                Process.Start(kill).WaitForExit(5000);
            }
            catch { try { running.Kill(); } catch { } }
            return true;
        }

        bool OpenFolder(string path)
        {
            string dir = path;
            if (!Directory.Exists(dir)) dir = Path.GetDirectoryName(dir);
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) throw new Exception("フォルダがありません（まだ実行していない可能性があります）: " + path);
            Process.Start("explorer.exe", Quote(dir));
            return true;
        }

        // ------------------------------------------------------------ 終了処理
        async void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (allowClose) { Stop(); return; }
            if (web.CoreWebView2 == null) { Stop(); return; }
            e.Cancel = true;
            bool dirty = false;
            try
            {
                string r = await web.CoreWebView2.ExecuteScriptAsync("!!(window.Studio && window.Studio.state.dirty)");
                dirty = r == "true";
            }
            catch { }
            if (dirty && MessageBox.Show(this, "保存していない変更があります。終了しますか？", "recflow Studio",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
            allowClose = true;
            Close();
        }

        // ------------------------------------------------------------ 補助
        void PostLog(string line)
        {
            var d = new Dictionary<string, object>();
            d["event"] = "log";
            d["line"] = line;
            Post(d);
        }

        void Post(Dictionary<string, object> d)
        {
            string s = json.Serialize(d);
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke((Action)delegate { PostNow(s); }); } catch { }
            }
            else PostNow(s);
        }

        void PostNow(string s)
        {
            if (web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsJson(s);
        }

        string NodePath()
        {
            string bundled = Path.Combine(appDir, @"runtime\node\node.exe");
            if (File.Exists(bundled)) return bundled;
            return "node.exe"; // PATH にある Node.js
        }

        static object Get(Dictionary<string, object> d, string k)
        {
            object v;
            return d.TryGetValue(k, out v) ? v : null;
        }
        static string Str(Dictionary<string, object> d, string k)
        {
            object v = Get(d, k);
            return v == null ? null : Convert.ToString(v);
        }
        static bool Bool(Dictionary<string, object> d, string k)
        {
            object v = Get(d, k);
            return v is bool && (bool)v;
        }
        static string Quote(string s) { return "\"" + s + "\""; }

        static string Resolve(string baseDir, string path)
        {
            if (Path.IsPathRooted(path) || string.IsNullOrEmpty(baseDir)) return path;
            return Path.GetFullPath(Path.Combine(baseDir, path.Replace('/', '\\')));
        }

        static string Relative(string baseDir, string full)
        {
            string b = Path.GetFullPath(baseDir).TrimEnd('\\') + "\\";
            string f = Path.GetFullPath(full);
            if (f.StartsWith(b, StringComparison.OrdinalIgnoreCase)) return f.Substring(b.Length).Replace('\\', '/');
            return f; // 別の場所なら絶対パスのまま
        }

        static string ExistingDir(string dir)
        {
            while (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) dir = Path.GetDirectoryName(dir);
            return dir ?? "";
        }

        static string EnsureDir(string dir)
        {
            try { Directory.CreateDirectory(dir); } catch { }
            return dir;
        }
    }
}
