# Plays a 1 kHz tone on the default speaker and records it two ways: WASAPI loopback of that speaker (what Qmo uses)
# and, when present, the virtual cable's recording side. Prints the peak of each so we know if any audio moves.
import sys, time, numpy as np, pyaudiowpatch as pa
p = pa.PyAudio()
w = p.get_host_api_info_by_type(pa.paWASAPI)
spk = p.get_device_info_by_index(w["defaultOutputDevice"])
print("default speaker:", spk["name"], int(spk["defaultSampleRate"]), spk["maxOutputChannels"])
lb = next((d for d in p.get_loopback_device_info_generator() if spk["name"] in d["name"]), None)
print("loopback:", lb and lb["name"])
cab = next((p.get_device_info_by_index(i) for i in range(p.get_device_count()) if p.get_device_info_by_index(i)["hostApi"] == w["index"] and "CABLE Output" in p.get_device_info_by_index(i)["name"] and p.get_device_info_by_index(i)["maxInputChannels"] > 0), None)
bufs = {"loopback": [], "cable": []}
def rec(dev, key):
    if not dev: return None
    def cb(d, f, t, s): bufs[key].append(d); return (None, pa.paContinue)
    try:
        s = p.open(format=pa.paFloat32, channels=dev["maxInputChannels"], rate=int(dev["defaultSampleRate"]), input=True, input_device_index=dev["index"], frames_per_buffer=1024, stream_callback=cb)
    except Exception as e:
        print(key, "open failed:", e, dev["name"], dev["maxInputChannels"], dev["defaultSampleRate"]); return None
    s.start_stream(); return s
streams = [rec(lb, "loopback"), rec(cab, "cable")]
rate, ch = int(spk["defaultSampleRate"]), spk["maxOutputChannels"]
out = p.open(format=pa.paFloat32, channels=ch, rate=rate, output=True, output_device_index=spk["index"])
t = np.arange(rate * 3) / rate
out.write(np.repeat((0.5 * np.sin(2 * np.pi * 1000 * t)).astype(np.float32)[:, None], ch, 1).tobytes())
time.sleep(0.5)
for s in streams:
    if s: s.stop_stream(); s.close()
for k, v in bufs.items():
    x = np.frombuffer(b"".join(v), dtype=np.float32)
    print(f"{k}: {len(x)} samples, peak {float(np.abs(x).max()) if len(x) else None}")
