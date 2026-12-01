using System;

// Managed microphone chain: high-pass -> expander/gate -> compressor.
// Modes are intentionally conservative; "standard/strong" are managed
// expanders rather than RNNoise so the engine keeps zero native dependencies.
internal sealed class Biquad
{
    private double b0, b1, b2, a1, a2, x1, x2, y1, y2;
    public void HighPass(int rate, double hz, double q)
    {
        double w0 = 2.0 * Math.PI * hz / rate;
        double cos = Math.Cos(w0), alpha = Math.Sin(w0) / (2.0 * Math.Max(0.1, q));
        double a0 = 1.0 + alpha;
        b0 = (1.0 + cos) / 2.0 / a0;
        b1 = -(1.0 + cos) / a0;
        b2 = b0;
        a1 = -2.0 * cos / a0;
        a2 = (1.0 - alpha) / a0;
        x1 = x2 = y1 = y2 = 0;
    }
    public float Process(float input)
    {
        double x = input;
        double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        return (float)y;
    }
}

internal sealed class Compressor
{
    private readonly double threshold;
    private readonly double ratio;
    private readonly double attackCoef;
    private readonly double releaseCoef;
    private readonly double makeup;
    private double env = 0.0;
    private double gain = 1.0;

    public Compressor(int rate, double thresholdDb, double ratio, double attackMs, double releaseMs, double makeupDb)
    {
        threshold = Math.Pow(10.0, thresholdDb / 20.0);
        this.ratio = Math.Max(1.0, ratio);
        attackCoef = 1.0 - Math.Exp(-1.0 / Math.Max(1.0, rate * attackMs / 1000.0));
        releaseCoef = 1.0 - Math.Exp(-1.0 / Math.Max(1.0, rate * releaseMs / 1000.0));
        makeup = Math.Pow(10.0, makeupDb / 20.0);
    }

    public float Process(float input)
    {
        double a = Math.Abs(input);
        if (a > env) env += (a - env) * attackCoef;
        else env += (a - env) * releaseCoef;
        double target = 1.0;
        if (env > threshold)
        {
            double over = env / threshold;
            target = Math.Pow(over, 1.0 / ratio - 1.0);
        }
        double coef = target < gain ? attackCoef : releaseCoef;
        gain += (target - gain) * coef;
        return (float)(input * gain * makeup);
    }
}

internal sealed class MicProcessor
{
    private readonly int rate;
    private int mode = 0;
    private bool compEnabled = false;
    private Biquad hpf = new Biquad();
    private NoiseGate gate = null;
    private Compressor comp = null;

    public MicProcessor(int rate, int mode, bool compEnabled)
    {
        this.rate = rate;
        SetMode(mode);
        SetCompressor(compEnabled);
    }

    public int Mode { get { return mode; } }
    public bool CompressorEnabled { get { return compEnabled; } }

    public void SetMode(int m)
    {
        m = Math.Max(0, Math.Min(3, m));
        if (m == mode && (m == 0 || gate != null)) return;
        mode = m;
        if (m == 0) return;
        hpf = new Biquad();
        if (m == 1)
        {
            hpf.HighPass(rate, 80.0, 0.7);
            gate = new NoiseGate(rate, -55.0, 12.0, 4.0, 180.0);
        }
        else if (m == 2)
        {
            hpf.HighPass(rate, 100.0, 0.7);
            gate = new NoiseGate(rate, -45.0, 24.0, 3.0, 120.0);
        }
        else if (m == 3)
        {
            hpf.HighPass(rate, 120.0, 0.7);
            gate = new NoiseGate(rate, -38.0, 36.0, 2.0, 80.0);
        }
    }

    public void SetCompressor(bool on)
    {
        if (on == compEnabled && comp != null) return;
        compEnabled = on;
        comp = on ? new Compressor(rate, -20.0, 2.5, 10.0, 150.0, 2.0) : null;
    }

    public float Process(float input)
    {
        float x = input;
        if (mode > 0)
        {
            x = hpf.Process(x);
            if (gate != null) x = gate.Process(x);
        }
        if (compEnabled && comp != null) x = comp.Process(x);
        return x;
    }
}
