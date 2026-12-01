// Desktop Jam – Loopback-Helfer
// Greift den Systemton (Standard-Ausgabegerät) per WASAPI-Loopback ab und schreibt ihn als
// rohes Audio auf stdout. Erste Zeile: JSON-Kopf mit Format. Danach: rohe PCM-Frames.
// Beendet sich, wenn stdin geschlossen wird oder Strg+C gedrückt wird.
// Fehler und Status gehen nach stderr, damit stdout sauber bleibt.

using System.Text;
using System.Text.Json;
using NAudio.CoreAudioApi;
using NAudio.Wave;

static void Log(string message) => Console.Error.WriteLine($"[loopback] {message}");

using var enumerator = new MMDeviceEnumerator();
using var device = enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
using var capture = new LowLatencyLoopback(device);

var format = capture.WaveFormat;
var stdout = Console.OpenStandardOutput();

// Gemessene Werte für die Latenzanzeige: Puffer der Aufnahme und Taktperiode des Geräts
var devicePeriodMs = device.AudioClient.DefaultDevicePeriod / 10000.0;

var header = JsonSerializer.Serialize(new
{
    sampleRate = format.SampleRate,
    channels = format.Channels,
    bitsPerSample = format.BitsPerSample,
    encoding = format.Encoding.ToString(),
    device = device.FriendlyName,
    captureBufferMs = 10,
    devicePeriodMs,
});
var headerBytes = Encoding.UTF8.GetBytes(header + "\n");
stdout.Write(headerBytes, 0, headerBytes.Length);
stdout.Flush();
Log($"Aufnahme startet: {format.SampleRate} Hz, {format.Channels} Kanäle, {format.BitsPerSample} Bit, Gerät \"{device.FriendlyName}\"");

var stop = new ManualResetEventSlim(false);
var writeLock = new object();
var broken = false;

capture.DataAvailable += (_, e) =>
{
    if (e.BytesRecorded <= 0 || broken) return;
    lock (writeLock)
    {
        try
        {
            stdout.Write(e.Buffer, 0, e.BytesRecorded);
        }
        catch (IOException)
        {
            // Der Leser ist weg: aufhören
            broken = true;
            stop.Set();
        }
    }
};

capture.RecordingStopped += (_, e) =>
{
    if (e.Exception != null) Log($"Aufnahme abgebrochen: {e.Exception.Message}");
    stop.Set();
};

Console.CancelKeyPress += (_, e) =>
{
    e.Cancel = true;
    stop.Set();
};

// Parent-Prozess beendet sich -> stdin wird geschlossen -> wir beenden uns ebenfalls
_ = Task.Run(() =>
{
    try
    {
        while (Console.In.Read() != -1) { }
    }
    catch { /* ignorieren */ }
    stop.Set();
});

capture.StartRecording();
stop.Wait();
capture.StopRecording();
Log("Beendet.");

// Loopback mit kleinem Puffer. Der Standard von NAudio sammelt rund 100 ms,
// bevor Daten weitergegeben werden – das würde die Verzögerung direkt erhöhen.
class LowLatencyLoopback : WasapiCapture
{
    public LowLatencyLoopback(MMDevice device) : base(device, true, 10) { }

    protected override AudioClientStreamFlags GetAudioClientStreamFlags() => AudioClientStreamFlags.Loopback;
}
