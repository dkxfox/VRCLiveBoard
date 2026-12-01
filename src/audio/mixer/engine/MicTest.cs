using System;
using System.Text;

// Offline regression for MicProcessor: tone bursts + deterministic hiss.
internal static class MicTest
{
    public static int Run(string jsonPath)
    {
        const int rate = 48000;
        int total = rate * 6;
        var signal = new float[total];
        var noise = new float[total];
        var rnd = new Random(12345);
        for (int i = 0; i < total; i++)
        {
            double t = i / (double)rate;
            bool burst = (t % 0.6) < 0.3;
            double tone = burst ? Math.Sin(2.0 * Math.PI * 440.0 * t) * 0.18 : 0.0;
            signal[i] = (float)tone;
            noise[i] = (float)((rnd.NextDouble() * 2.0 - 1.0) * 0.003);
        }
        var results = new StringBuilder("[");
        for (int mode = 0; mode <= 3; mode++)
        {
            var p = new MicProcessor(rate, mode, mode >= 2);
            double noiseSq = 0, toneSq = 0; int nNoise = 0, nTone = 0;
            for (int i = 0; i < total; i++)
            {
                double t = i / (double)rate;
                bool burst = (t % 0.6) < 0.3;
                float y = p.Process(signal[i] + noise[i]);
                // 50ms guard around transitions
                double edge = t % 0.6;
                if (edge > 0.35 && edge < 0.55) { noiseSq += y * y; nNoise++; }
                else if (edge > 0.05 && edge < 0.25) { toneSq += y * y; nTone++; }
            }
            double noiseRms = Math.Sqrt(noiseSq / Math.Max(1, nNoise));
            double toneRms = Math.Sqrt(toneSq / Math.Max(1, nTone));
            if (mode > 0) results.Append(',');
            results.Append("{\"mode\":").Append(mode).Append(",\"noiseRms\":").Append(CaptureTest.F(noiseRms)).Append(",\"toneRms\":").Append(CaptureTest.F(toneRms)).Append('}');
        }
        results.Append(']');
        try { CaptureTest.WriteText(jsonPath, "{\"ok\":true,\"results\":" + results + "}"); }
        catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
        Console.WriteLine("{\"ok\":true,\"output\":\"" + CaptureTest.J(jsonPath) + "\"}");
        return 0;
    }
}
