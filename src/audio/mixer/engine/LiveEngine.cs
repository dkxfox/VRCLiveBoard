using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using NAudio.CoreAudioApi;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

// Persistent live mixer for the plugin. Reads a flat JSON config written by
// index.js and runs until the plugin kills the process.
// --run <config.json>
internal static class LiveEngine
{
    private const int Rate = 48000;
    private const int Channels = 2;

    public static int Run(string[] args)
    {
        if (args.Length < 2) { return Usage(); }
        string configPath = args[1];
        string json;
        try { json = File.ReadAllText(configPath, Encoding.UTF8); }
        catch (Exception e) { Console.Error.WriteLine("CONFIG_READ_FAILED: " + e.Message); return 2; }

        string outputId = S(json, "output");
        string captureId = S(json, "capture");
        string micId = S(json, "mic");
        string customId = S(json, "custom");
        string monitorId = S(json, "monitorOutput");
        string statusPath = S(json, "status");
        string cueCommandPath = S(json, "cueCommand");
        string cueStatusPath = S(json, "cueStatus");
        string cueControlPath = S(json, "cueControl");
        double micGainDb = N(json, "micGainDb", 4.0);
        double musicGain = N(json, "musicGain", 0.72);
        double systemGain = N(json, "systemGain", 1.0);
        var control = new LiveControl();
        control.systemMuted = B(json, "systemMuted", false);
        control.micMuted = B(json, "micMuted", false);
        control.customMuted = B(json, "customMuted", false);
        control.systemSolo = B(json, "systemSolo", false);
        control.micSolo = B(json, "micSolo", false);
        control.customSolo = B(json, "customSolo", false);
        control.monitorSystem = B(json, "monitorSystem", false);
        control.monitorMic = B(json, "monitorMic", false);
        control.monitorCustom = B(json, "monitorCustom", false);
        control.monitorMaster = B(json, "monitorMaster", false);
        control.micDenoise = B(json, "micDenoise", false);
        control.systemSend = B(json, "systemSend", true);
        control.micSend = B(json, "micSend", true);
        control.customSend = B(json, "customSend", true);
        control.masterMuted = B(json, "masterMuted", false);
        control.masterGain = (float)N(json, "masterGain", 1.0);
        control.micGainDb = (float)micGainDb;
        control.musicGain = (float)musicGain;
        control.systemGain = (float)systemGain;
        control.duckEnabled = B(json, "duckEnabled", true);
        string controlPath = S(json, "control");
        double depthDb = N(json, "duckDepthDb", -15.0);
        double thresholdDb = N(json, "duckThresholdDb", -35.0);
        double attackMs = N(json, "duckAttackMs", 45.0);
        double releaseMs = N(json, "duckReleaseMs", 600.0);
        double holdMs = N(json, "duckHoldMs", 650.0);
        double lookaheadMs = N(json, "duckLookaheadMs", 8.0);
        double hpfHz = N(json, "sidechainHpfHz", 120.0);

        MMDevice outputDev = null, captureDev = null, mic = null, customDev = null, monitorDev = null;
        WasapiLoopbackCapture loop = null;
        WasapiCapture micCap = null, customCap = null;
        WasapiOut output = null, monitorOut = null;
        Timer statusTimer = null, controlTimer = null, cueTimer = null;
        CueHost cueHost = null;
        StatusBox statusBox = new StatusBox();
        try
        {
            using (var en = new MMDeviceEnumerator())
            {
                outputDev = FindConfigured(en, DataFlow.Render, outputId, "output");
                bool useSystem = captureId != "__none__";
                if (useSystem) captureDev = FindConfigured(en, DataFlow.Render, captureId, "capture");
                mic = FindConfigured(en, DataFlow.Capture, micId, "mic");
                customDev = string.IsNullOrEmpty(customId) ? null : FindConfigured(en, DataFlow.Capture, customId, "custom");
                bool useMonitor = !string.IsNullOrEmpty(monitorId);
                monitorDev = useMonitor ? FindConfigured(en, DataFlow.Render, monitorId, "monitor") : null;
                if (outputDev == null) throw new Exception("NO_OUTPUT_DEVICE");
                if (useSystem && captureDev == null) throw new Exception("NO_CAPTURE_DEVICE");
                if (mic == null) throw new Exception("NO_MIC_DEVICE");

                BufferedWaveProvider sysBuf = null;
                if (useSystem) { loop = new WasapiLoopbackCapture(captureDev); sysBuf = new BufferedWaveProvider(loop.WaveFormat) { BufferDuration = TimeSpan.FromMilliseconds(500), DiscardOnBufferOverflow = true, ReadFully = false }; }
                micCap = CreateCapture(mic);
                var micBuf = new BufferedWaveProvider(micCap.WaveFormat) { BufferDuration = TimeSpan.FromMilliseconds(500), DiscardOnBufferOverflow = true, ReadFully = false };
                long sysBytes = 0, micBytes = 0, customBytes = 0;
                if (loop != null) loop.DataAvailable += delegate (object s, WaveInEventArgs e) { if (e.BytesRecorded > 0) { sysBuf.AddSamples(e.Buffer, 0, e.BytesRecorded); sysBytes += e.BytesRecorded; } };
                micCap.DataAvailable += delegate (object s, WaveInEventArgs e) { if (e.BytesRecorded > 0) { micBuf.AddSamples(e.Buffer, 0, e.BytesRecorded); micBytes += e.BytesRecorded; } };

                BufferedWaveProvider customBuf = null;
                if (customDev != null)
                {
                    customCap = CreateCapture(customDev);
                    customBuf = new BufferedWaveProvider(customCap.WaveFormat) { BufferDuration = TimeSpan.FromMilliseconds(500), DiscardOnBufferOverflow = true, ReadFully = false };
                    customCap.DataAvailable += delegate (object s, WaveInEventArgs e) { if (e.BytesRecorded > 0) { customBuf.AddSamples(e.Buffer, 0, e.BytesRecorded); customBytes += e.BytesRecorded; } };
                }

                var sys = sysBuf == null ? null : CaptureTest.Normalize(sysBuf);
                var micSp = CaptureTest.Normalize(micBuf);
                var customSp = customBuf == null ? null : CaptureTest.Normalize(customBuf);
                if (loop != null) loop.StartRecording();
                micCap.StartRecording();
                if (customCap != null) customCap.StartRecording();
                Thread.Sleep(250);
                try { if (sysBuf != null) sysBuf.ClearBuffer(); micBuf.ClearBuffer(); if (customBuf != null) customBuf.ClearBuffer(); } catch { }

                var outFmt = WaveFormat.CreateIeeeFloatWaveFormat(Rate, Channels);
                var outBuf = new BufferedWaveProvider(outFmt) { BufferDuration = TimeSpan.FromMilliseconds(500), DiscardOnBufferOverflow = true };
                output = new WasapiOut(outputDev, AudioClientShareMode.Shared, false, 50);
                output.Init(outBuf);
                output.Play();
                BufferedWaveProvider monBuf = null;
                if (useMonitor)
                {
                    monBuf = new BufferedWaveProvider(outFmt) { BufferDuration = TimeSpan.FromMilliseconds(500), DiscardOnBufferOverflow = true };
                    monitorOut = new WasapiOut(monitorDev, AudioClientShareMode.Shared, false, 50);
                    monitorOut.Init(monBuf);
                    monitorOut.Play();
                }

                var micGate = new NoiseGate(Rate, -45.0, 30.0, 3.0, 120.0);
                var duck = new Ducker(Rate);
                var cueDuckL = new Ducker(Rate);
                var cueDuckR = new Ducker(Rate);
                foreach (var cd in new[] { cueDuckL, cueDuckR }) { cd.ThresholdDb = thresholdDb; cd.DepthDb = depthDb; cd.AttackMs = attackMs; cd.ReleaseMs = releaseMs; cd.HoldMs = holdMs; cd.LookaheadMs = lookaheadMs; cd.SidechainHpfHz = hpfHz; }
                duck.ThresholdDb = thresholdDb;
                duck.DepthDb = depthDb;
                duck.AttackMs = attackMs;
                duck.ReleaseMs = releaseMs;
                duck.HoldMs = holdMs;
                duck.LookaheadMs = lookaheadMs;
                duck.SidechainHpfHz = hpfHz;
                double micGain = Math.Pow(10.0, micGainDb / 20.0);
                long frames = 0;
                float lastGain = 1f;
                double sysPeak = 0, micPeak = 0, customPeak = 0, masterPeak = 0;
                var sysF = new float[Rate * Channels / 100];
                var micF = new float[Rate * Channels / 100];
                var customF = new float[Rate * Channels / 100];
                var outF = new float[sysF.Length];
                var monF = new float[sysF.Length];
                var cueF = new float[sysF.Length];
                var cueTmp = new float[sysF.Length];
                var micDuckF = new float[sysF.Length / Channels];
                var outBytes = new byte[sysF.Length * sizeof(float)];
                var monBytes = new byte[sysF.Length * sizeof(float)];
                var sw = Stopwatch.StartNew();
                if (!string.IsNullOrEmpty(statusPath))
                {
                    CaptureTest.WriteText(statusPath, "{\"ok\":true,\"running\":true,\"frames\":0,\"duckGain\":1,\"levels\":{\"system\":0,\"mic\":0,\"custom\":0,\"master\":0}}");
                    statusTimer = new Timer(delegate { statusBox.Write(statusPath); }, null, 33, 33);
                }
                if (!string.IsNullOrEmpty(controlPath)) controlTimer = new Timer(delegate { control.Load(controlPath); }, null, 0, 100);
                if (!string.IsNullOrEmpty(cueCommandPath)) cueHost = new CueHost(cueCommandPath, cueStatusPath, cueControlPath);
                if (cueHost != null) cueTimer = new Timer(delegate { cueHost.Poll(); cueHost.WriteStatus(cueStatusPath); }, null, 0, 100);
                try { Thread.CurrentThread.Priority = ThreadPriority.AboveNormal; } catch { }
                var loopClock = Stopwatch.StartNew();
                long nextLoopMs = 0;
                while (true)
                {
                    bool systemMuted = control.systemMuted, micMuted = control.micMuted, customMuted = control.customMuted;
                    bool systemSolo = control.systemSolo, micSolo = control.micSolo, customSolo = control.customSolo;
                    bool anySolo = systemSolo || micSolo || customSolo;
                    bool systemSend = control.systemSend, micSend = control.micSend, customSend = control.customSend;
                    bool masterMuted = control.masterMuted;
                    float masterGain = control.masterGain;
                    systemGain = control.systemGain;
                    musicGain = control.musicGain;
                    micGain = Math.Pow(10.0, control.micGainDb / 20.0);
                    if (sys != null) CaptureTest.ReadSome(sys, sysF, sysF.Length); else Array.Clear(sysF, 0, sysF.Length);
                    CaptureTest.ReadSome(micSp, micF, micF.Length);
                    if (customSp != null) CaptureTest.ReadSome(customSp, customF, customF.Length);
                    int nf = sysF.Length / Channels;
                    var cue = cueHost == null ? null : cueHost.Current;
                    bool cueStarted = false;
                    Array.Clear(cueF, 0, cueF.Length);
                    if (cue != null)
                    {
                        if (cue.StartFrame < 0) cue.StartFrame = frames + cue.LeadFrames;
                        if (frames >= cue.StartFrame)
                        {
                            cueStarted = true;
                            bool anyCue = false;
                            foreach (var ct in cue.Tracks)
                            {
                                if (ct.Done) continue;
                                int got = ReadSome(ct.Provider, cueTmp, cueTmp.Length);
                                for (int ci = 0; ci < got; ci++) cueF[ci] += (float)(cueTmp[ci] * ct.Gain);
                                if (got < cueTmp.Length) ct.Done = true;
                                anyCue = true;
                            }
                            bool allDone = true;
                            foreach (var ct in cue.Tracks) if (!ct.Done) { allDone = false; break; }
                            if (!anyCue || allDone) cue.Done = true;
                            cue.Frames += nf;
                        }
                    }
                    for (int i = 0; i < nf; i++)
                    {
                        float l = sysF[i * Channels];
                        float r = sysF[i * Channels + 1];
                        float sysMono = (l + r) * 0.5f * (float)systemGain;
                        float customMono = customSp == null ? 0f : (customF[i * Channels] + customF[i * Channels + 1]) * 0.5f * (float)musicGain;
                        float sysOut = (systemMuted || (anySolo && !systemSolo)) ? 0f : sysMono;
                        float customOut = (customMuted || (anySolo && !customSolo)) ? 0f : customMono;
                        float music = (systemSend ? sysOut : 0f) + (customSend ? customOut : 0f);
                        float micMonoRaw = (micF[i * Channels] + micF[i * Channels + 1]) * 0.5f;
                        float micMono = control.micDenoise ? micGate.Process(micMonoRaw) : micMonoRaw;
                        float micOut = (micMuted || (anySolo && !micSolo)) ? 0f : micMono;
                        float mon = 0f;
                        if (control.monitorSystem) mon += sysOut;
                        if (control.monitorCustom) mon += customOut;
                        if (control.monitorMic) mon += micOut * (float)micGain;
                        if (Math.Abs(sysMono) > sysPeak) sysPeak = Math.Abs(sysMono);
                        if (Math.Abs(customMono) > customPeak) customPeak = Math.Abs(customMono);
                        if (Math.Abs(micOut) > micPeak) micPeak = Math.Abs(micOut);
                        float gain = 1f;
                        float ducked = music;
                        float micForDuck = (!micSend || micMuted || (anySolo && !micSolo)) ? 0f : micMono;
                        micDuckF[i] = micForDuck;
                        if (control.duckEnabled) ducked = duck.Process(music, micForDuck, out gain);
                        lastGain = gain;
                        float mixedPre = masterMuted ? 0f : (ducked + (micSend ? micOut : 0f) * (float)micGain);
                        mixedPre = (float)(mixedPre * masterGain);
                        if (Math.Abs(mixedPre) > masterPeak) masterPeak = Math.Abs(mixedPre);
                        float mixed = mixedPre;
                        if (mixed > 1f) mixed = 1f;
                        else if (mixed < -1f) mixed = -1f;
                        if (control.monitorMaster) mon += mixed;
                        if (mon > 1f) mon = 1f; else if (mon < -1f) mon = -1f;
                        monF[i * Channels] = mon; monF[i * Channels + 1] = mon;
                        outF[i * Channels] = mixed;
                        outF[i * Channels + 1] = mixed;
                    }
                    if (cueStarted && cue != null)
                    {
                        for (int i = 0; i < cueF.Length; i++)
                        {
                            float raw = cueF[i];
                            if (cue.DuckEnabled)
                            {
                                float dg;
                                if ((i & 1) == 0) raw = cueDuckL.Process(raw, micDuckF[i / 2], out dg);
                                else raw = cueDuckR.Process(raw, micDuckF[i / 2], out dg);
                            }
                            float cv = (float)(raw * cue.Gain);
                            if (masterMuted) cv = 0f; else cv = (float)(cv * masterGain);
                            float cueMixPre = outF[i] + cv;
                            if (Math.Abs(cueMixPre) > masterPeak) masterPeak = Math.Abs(cueMixPre);
                            outF[i] = cueMixPre;
                            if (outF[i] > 1f) outF[i] = 1f; else if (outF[i] < -1f) outF[i] = -1f;
                            if (control.monitorMaster || cue.Monitor)
                            {
                                monF[i] += cv;
                                if (monF[i] > 1f) monF[i] = 1f; else if (monF[i] < -1f) monF[i] = -1f;
                            }
                            if (Math.Abs(cueF[i]) > cue.Peak) cue.Peak = Math.Abs(cueF[i]);
                        }
                    }
                    Buffer.BlockCopy(outF, 0, outBytes, 0, outBytes.Length);
                    outBuf.AddSamples(outBytes, 0, outBytes.Length);
                    if (monitorOut != null) { Buffer.BlockCopy(monF, 0, monBytes, 0, monBytes.Length); monBuf.AddSamples(monBytes, 0, monBytes.Length); }
                    frames += nf;
                    statusBox.Update(frames, lastGain, sysPeak, micPeak, customPeak, masterPeak);
                    sysPeak = 0; micPeak = 0; customPeak = 0; masterPeak = 0;
                    nextLoopMs += 10;
                    int waitMs = (int)(nextLoopMs - loopClock.ElapsedMilliseconds);
                    if (waitMs > 0) Thread.Sleep(waitMs);
                }
            }
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("LIVE_ENGINE_ERROR: " + e.Message);
            if (!string.IsNullOrEmpty(statusPath)) CaptureTest.WriteText(statusPath, "{\"ok\":false,\"running\":false,\"error\":\"" + CaptureTest.J(e.Message) + "\"}");
            return 3;
        }
        finally
        {
            try { if (statusTimer != null) statusTimer.Dispose(); } catch { }
            try { if (controlTimer != null) controlTimer.Dispose(); } catch { }
            try { if (cueTimer != null) cueTimer.Dispose(); } catch { }
            try { if (monitorOut != null) monitorOut.Dispose(); } catch { }
            try { if (output != null) output.Dispose(); } catch { }
            try { if (loop != null) loop.Dispose(); } catch { }
            try { if (micCap != null) micCap.Dispose(); } catch { }
            try { if (customCap != null) customCap.Dispose(); } catch { }
            try { if (outputDev != null) outputDev.Dispose(); } catch { }
            try { if (captureDev != null) captureDev.Dispose(); } catch { }
            try { if (mic != null) mic.Dispose(); } catch { }
            try { if (customDev != null) customDev.Dispose(); } catch { }
            try { if (monitorDev != null) monitorDev.Dispose(); } catch { }
        }
    }

    private static WasapiCapture CreateCapture(MMDevice dev)
    {
        try { return new WasapiCapture(dev, true, 10); }
        catch { return new WasapiCapture(dev); }
    }

    private static WasapiOut CreateOutput(MMDevice dev)
    {
        try { return new WasapiOut(dev, AudioClientShareMode.Shared, true, 10); }
        catch { return new WasapiOut(dev, AudioClientShareMode.Shared, false, 30); }
    }

    private static MMDevice FindConfigured(MMDeviceEnumerator en, DataFlow flow, string value, string label)
    {
        if (string.IsNullOrEmpty(value)) return en.GetDefaultAudioEndpoint(flow, Role.Console);
        foreach (var d in en.EnumerateAudioEndPoints(flow, DeviceState.Active))
        {
            if (d.ID == value || d.FriendlyName == value) return d;
        }
        throw new Exception("DEVICE_NOT_FOUND: " + label + " = " + value);
    }

    private static string S(string json, string key)
    {
        var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
        return m.Success ? Regex.Unescape(m.Groups[1].Value) : "";
    }
    private static double N(string json, string key, double fallback)
    {
        var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?)");
        double v;
        return m.Success && double.TryParse(m.Groups[1].Value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v) ? v : fallback;
    }
    private static bool B(string json, string key, bool fallback)
    {
        var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(true|false)");
        return m.Success ? m.Groups[1].Value == "true" : fallback;
    }

    private static int Usage()
    {
        Console.Error.WriteLine("  --run <config.json>");
        return 2;
    }
    private sealed class LiveControl
    {
        public volatile bool systemMuted, micMuted, customMuted, systemSolo, micSolo, customSolo, monitorSystem, monitorMic, monitorCustom, monitorMaster, micDenoise, systemSend, micSend, customSend, masterMuted, duckEnabled;
        public volatile float masterGain = 1f;
        public volatile float micGainDb = 4f, musicGain = 0.72f, systemGain = 1f;
        public void Load(string path)
        {
            try
            {
                string s = File.ReadAllText(path, Encoding.UTF8);
                systemMuted = B(s, "systemMuted", false);
                micMuted = B(s, "micMuted", false);
                customMuted = B(s, "customMuted", false);
                systemSolo = B(s, "systemSolo", false);
                micSolo = B(s, "micSolo", false);
                customSolo = B(s, "customSolo", false);
                monitorSystem = B(s, "monitorSystem", false);
                monitorMic = B(s, "monitorMic", false);
                monitorCustom = B(s, "monitorCustom", false);
                monitorMaster = B(s, "monitorMaster", false);
                micDenoise = B(s, "micDenoise", false);
                systemSend = B(s, "systemSend", true);
                micSend = B(s, "micSend", true);
                customSend = B(s, "customSend", true);
                masterMuted = B(s, "masterMuted", false);
                masterGain = (float)N(s, "masterGain", 1.0);
                micGainDb = (float)N(s, "micGainDb", 4.0);
                musicGain = (float)N(s, "musicGain", 0.72);
                systemGain = (float)N(s, "systemGain", 1.0);
                duckEnabled = B(s, "duckEnabled", true);
            }
            catch { }
        }
    }

    private sealed class LiveCueTrack
    {
        public string Path;
        public ISampleProvider Provider;
        public double Gain = 1.0;
        public bool Done;
        public long DurationMs;
    }

    private sealed class LiveCue
    {
        public System.Collections.Generic.List<LiveCueTrack> Tracks = new System.Collections.Generic.List<LiveCueTrack>();
        public long StartFrame = -1;
        public long Frames = 0;
        public long DurationFrames = 1;
        public int LeadFrames = 0;
        public double Gain = 1.0;
        public bool Monitor = false;
        public bool DuckEnabled = false;
        public string Files = "";
        public long StartedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        public double Peak = 0;
        public bool Done = false;
    }

    // Loads cue requests off the audio thread and publishes the current cue
    // to the live audio callback. Requests are small line-based files so the
    // C# side does not need a JSON parser.
    private sealed class CueHost
    {
        private readonly string commandPath, statusPath, controlPath;
        private readonly object gate = new object();
        private LiveCue current;
        private string lastId = "";
        private volatile bool loading;
        private volatile string error = "";

        public CueHost(string command, string status, string control)
        {
            commandPath = command; statusPath = status; controlPath = control;
        }

        public LiveCue Current { get { lock (gate) { return current; } } }

        public void Poll()
        {
            ApplyCueControl();
            try
            {
                if (string.IsNullOrEmpty(commandPath) || !File.Exists(commandPath)) return;
                var lines = File.ReadAllLines(commandPath, Encoding.UTF8);
                var map = new System.Collections.Generic.Dictionary<string, string>();
                var fileLines = new System.Collections.Generic.List<string>();
                foreach (var line in lines)
                {
                    int eq = line.IndexOf('=');
                    if (eq <= 0) continue;
                    string k = line.Substring(0, eq), v = line.Substring(eq + 1);
                    if (k == "file") fileLines.Add(v); else map[k] = v;
                }
                string id; map.TryGetValue("id", out id);
                if (string.IsNullOrEmpty(id) || id == lastId) return;
                lastId = id;
                string action = "start"; map.TryGetValue("action", out action);
                if (action == "stop" || action == "clear")
                {
                    lock (gate) { current = null; }
                    loading = false;
                    return;
                }
                loading = true;
                error = "";
                try
                {
                    int leadMs = 0; double gain = 1; bool monitor = false; bool duck = false;
                    string tmp;
                    if (map.TryGetValue("lead", out tmp)) int.TryParse(tmp, out leadMs);
                    if (map.TryGetValue("gain", out tmp)) double.TryParse(tmp, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out gain);
                    if (map.TryGetValue("monitor", out tmp)) monitor = tmp == "1";
                    if (map.TryGetValue("duck", out tmp)) duck = tmp == "1";
                    var cue = new LiveCue();
                    cue.LeadFrames = Math.Max(0, Math.Min(5000, leadMs)) * Rate / 1000;
                    cue.Gain = Math.Max(0.0, Math.Min(2.0, gain));
                    cue.Monitor = monitor;
                    cue.DuckEnabled = duck;
                    long maxMs = 0;
                    var names = new System.Collections.Generic.List<string>();
                    foreach (var fl in fileLines)
                    {
                        int sep = fl.LastIndexOf('|');
                        if (sep < 0) continue;
                        string b64 = fl.Substring(0, sep);
                        double gdb;
                        double.TryParse(fl.Substring(sep + 1), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out gdb);
                        string path;
                        try { path = Encoding.UTF8.GetString(Convert.FromBase64String(b64)); } catch { continue; }
                        long dur;
                        var sp = LoadTrack(path, out dur);
                        cue.Tracks.Add(new LiveCueTrack { Path = path, Provider = sp, Gain = gdb <= -60.0 ? 0.0 : Math.Pow(10.0, gdb / 20.0), DurationMs = dur });
                        names.Add(path);
                        if (dur > maxMs) maxMs = dur;
                    }
                    if (cue.Tracks.Count == 0) throw new Exception("NO_CUE_FILES");
                    cue.Files = string.Join("|", names.ToArray());
                    cue.DurationFrames = Math.Max(1, (maxMs + cue.LeadFrames * 1000L / Rate) * Rate / 1000L);
                    lock (gate) { current = cue; }
                }
                catch (Exception e) { error = e.Message; lock (gate) { current = null; } }
                finally { loading = false; }
            }
            catch (Exception e) { error = e.Message; }
            try
            {
                if (!string.IsNullOrEmpty(controlPath) && File.Exists(controlPath))
                {
                    var lines = File.ReadAllLines(controlPath, Encoding.UTF8);
                    var c = Current;
                    if (c != null)
                    {
                        foreach (var line in lines)
                        {
                            int eq = line.IndexOf('=');
                            if (eq <= 0) continue;
                            string k = line.Substring(0, eq).Trim(), v = line.Substring(eq + 1).Trim();
                            if (k == "gain") { double g; if (double.TryParse(v, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out g)) c.Gain = Math.Max(0.0, Math.Min(2.0, g)); }
                            else if (k == "monitor") c.Monitor = v == "1";
                            else if (k == "duck") c.DuckEnabled = v == "1";
                            else if (k.StartsWith("track")) { int ti; if (int.TryParse(k.Substring(5), out ti) && ti >= 0 && ti < c.Tracks.Count) { double tg; if (double.TryParse(v, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out tg)) c.Tracks[ti].Gain = tg <= -60.0 ? 0.0 : Math.Pow(10.0, tg / 20.0); } }
                        }
                    }
                }
            }
            catch { }
        }

        private void ApplyCueControl()
        {
            try
            {
                if (string.IsNullOrEmpty(controlPath) || !File.Exists(controlPath)) return;
                var lines = File.ReadAllLines(controlPath, Encoding.UTF8);
                var c = Current;
                if (c == null) return;
                foreach (var line in lines)
                {
                    int eq = line.IndexOf('=');
                    if (eq <= 0) continue;
                    string k = line.Substring(0, eq).Trim(), v = line.Substring(eq + 1).Trim();
                    if (k == "gain") { double g; if (double.TryParse(v, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out g)) c.Gain = Math.Max(0.0, Math.Min(2.0, g)); }
                    else if (k == "monitor") c.Monitor = v == "1";
                    else if (k == "duck") c.DuckEnabled = v == "1";
                            else if (k.StartsWith("track")) { int ti; if (int.TryParse(k.Substring(5), out ti) && ti >= 0 && ti < c.Tracks.Count) { double tg; if (double.TryParse(v, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out tg)) c.Tracks[ti].Gain = tg <= -60.0 ? 0.0 : Math.Pow(10.0, tg / 20.0); } }
                }
            }
            catch { }
        }

        public void WriteStatus(string path)
        {
            if (string.IsNullOrEmpty(path)) return;
            LiveCue c = Current;
            bool run = c != null && !c.Done;
            long f = c == null ? 0 : c.Frames;
            long d = c == null ? 1 : c.DurationFrames;
            double p = d > 0 ? Math.Min(1.0, (double)f / d) : 0;
            double lv = c == null ? 0 : c.Peak;
            if (c != null) c.Peak = 0;
            string err = error;
            try
            {
                CaptureTest.WriteText(path, "{\"ok\":true,\"running\":" + (run ? "true" : "false") + ",\"loading\":" + (loading ? "true" : "false") + ",\"frames\":" + f + ",\"durationMs\":" + (d * 1000L / Rate) + ",\"progress\":" + CaptureTest.F(p) + ",\"level\":" + CaptureTest.F(lv) + ",\"files\":\"" + CaptureTest.J(c == null ? "" : c.Files) + "\",\"error\":\"" + CaptureTest.J(err) + "\",\"monitor\":" + ((c != null && c.Monitor) ? "true" : "false") + ",\"duck\":" + ((c != null && c.DuckEnabled) ? "true" : "false") + "}");
            }
            catch { }
        }
    }

    private static ISampleProvider LoadTrack(string path, out long durationMs)
    {
        if (!File.Exists(path)) throw new Exception("FILE_NOT_FOUND: " + path);
        ISampleProvider sp;
        if (path.EndsWith(".flac", StringComparison.OrdinalIgnoreCase))
        {
            var mf = new MediaFoundationReader(path);
            sp = mf.ToSampleProvider();
            durationMs = (long)mf.TotalTime.TotalMilliseconds;
        }
        else
        {
            var reader = new AudioFileReader(path);
            sp = reader;
            durationMs = (long)reader.TotalTime.TotalMilliseconds;
        }
        if (sp.WaveFormat.SampleRate != Rate) sp = new WdlResamplingSampleProvider(sp, Rate);
        if (sp.WaveFormat.Channels == 1) sp = new MonoToStereoSampleProvider(sp);
        else if (sp.WaveFormat.Channels > 2) throw new Exception("UNSUPPORTED_CHANNELS: " + path);
        return sp;
    }

    private static int ReadSome(ISampleProvider sp, float[] buf, int count)
    {
        int got = 0;
        while (got < count)
        {
            int n = sp.Read(buf, got, count - got);
            if (n <= 0) break;
            got += n;
        }
        for (int i = got; i < count; i++) buf[i] = 0f;
        return got;
    }

    private sealed class StatusBox
    {
        private readonly object gate = new object();
        private long frames;
        private float gain = 1f;
        private double sys, mic, custom, master;
        private bool sysClip, micClip, customClip, masterClip;

        public void Update(long f, float g, double s, double m, double c, double outPeak)
        {
            lock (gate)
            {
                frames = f;
                gain = g;
                if (s > sys) sys = s;
                if (m > mic) mic = m;
                if (c > custom) custom = c;
                if (outPeak > master) master = outPeak;
                if (s > 1.0) sysClip = true;
                if (m > 1.0) micClip = true;
                if (c > 1.0) customClip = true;
                if (outPeak > 1.0) masterClip = true;
            }
        }

        public void Write(string path)
        {
            long f;
            float g;
            double s, m, c, outPeak; bool sc, mc, cc, oc;
            lock (gate)
            {
                f = frames;
                g = gain;
                s = sys;
                m = mic;
                c = custom;
                outPeak = master;
                sc = sysClip; mc = micClip; cc = customClip; oc = masterClip;
                sys = 0; mic = 0; custom = 0; master = 0;
                sysClip = micClip = customClip = masterClip = false;
            }
            try
            {
                CaptureTest.WriteText(path, "{\"ok\":true,\"running\":true,\"frames\":" + f + ",\"duckGain\":" + CaptureTest.F(g) + ",\"levels\":{\"system\":" + CaptureTest.F(s) + ",\"mic\":" + CaptureTest.F(m) + ",\"custom\":" + CaptureTest.F(c) + ",\"master\":" + CaptureTest.F(outPeak) + "},\"clips\":{\"system\":" + (sc ? "true" : "false") + ",\"mic\":" + (mc ? "true" : "false") + ",\"custom\":" + (cc ? "true" : "false") + ",\"master\":" + (oc ? "true" : "false") + "}}");
            }
            catch { }
        }
    }

}
