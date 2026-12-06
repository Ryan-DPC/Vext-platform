using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Audio
{
    public enum SfxId { Shot, ShotHeavy, HitFlesh, Ricochet, Death, Dash, RoundStart, RoundWin, RoundLose, CardPick, Footstep }

    /// <summary>
    /// Sons générés par code (aucun fichier audio) : tirs, impacts, mort, dash, manches.
    /// Volume et panoramique selon la position par rapport à la caméra ; rien en mode batch (bots).
    /// Compte les lectures pour le rapport d'auto-test.
    /// </summary>
    public static class Sfx
    {
        private const int Rate = 44100;
        private static readonly Dictionary<SfxId, AudioClip> Clips = new Dictionary<SfxId, AudioClip>();
        public static readonly Dictionary<SfxId, int> PlayCount = new Dictionary<SfxId, int>();
        private static AudioSource[] _sources;
        private static int _next;
        private static float _lastShotTime;
        private static float _lastRicochetTime;

        public static float MasterVolume = 0.55f;

        private static bool Ready()
        {
            if (Application.isBatchMode) return false;
            if (_sources != null && _sources[0] != null) return true;
            var go = new GameObject("Sfx");
            Object.DontDestroyOnLoad(go);
            _sources = new AudioSource[16];
            for (int i = 0; i < _sources.Length; i++)
            {
                var s = go.AddComponent<AudioSource>();
                s.playOnAwake = false;
                s.spatialBlend = 0f;
                _sources[i] = s;
            }
            return true;
        }

        /// <summary>Joue un son « dans l'interface » (ni distance, ni panoramique).</summary>
        public static void PlayUi(SfxId id, float volume = 1f) => PlayInternal(id, volume * Breachline.UI.GameSettings.Interface, 0f, 1f);

        private static Camera _mainCam;
        private static Camera MainCam => _mainCam != null ? _mainCam : (_mainCam = Camera.main);

        /// <summary>Joue un son situé dans le monde (atténué avec la distance à la caméra).</summary>
        public static void PlayAt(SfxId id, Vector2 worldPos, float volume = 1f)
        {
            var cam = MainCam;
            if (cam == null) { PlayUi(id, volume); return; }
            Vector2 d = worldPos - (Vector2)cam.transform.position;
            float dist = d.magnitude;
            const float maxDist = 26f;
            if (dist > maxDist) return;
            float att = 1f - dist / maxDist;
            float pan = Mathf.Clamp(d.x / 14f, -0.85f, 0.85f);
            // Sortie : casque = gauche/droite plus marqués, mono = centré
            int mode = Breachline.UI.GameSettings.AudioMode;
            pan = mode == 1 ? Mathf.Clamp(pan * 1.3f, -1f, 1f) : mode == 2 ? 0f : pan;
            PlayInternal(id, volume * Breachline.UI.GameSettings.Effects * (0.25f + 0.75f * att * att), pan, Random.Range(0.94f, 1.06f));
        }

        private static void PlayInternal(SfxId id, float volume, float pan, float pitch)
        {
            if (!Ready()) return;
            // Plusieurs plombs/tirs dans la même image : un seul son
            if ((id == SfxId.Shot || id == SfxId.ShotHeavy) && Time.unscaledTime - _lastShotTime < 0.03f) return;
            if (id == SfxId.Shot || id == SfxId.ShotHeavy) _lastShotTime = Time.unscaledTime;
            // Les plombs qui touchent un mur arrivent en rafale : un seul ricochet audible par salve
            if (id == SfxId.Ricochet) { if (Time.unscaledTime - _lastRicochetTime < 0.06f) return; _lastRicochetTime = Time.unscaledTime; }

            var src = _sources[_next];
            _next = (_next + 1) % _sources.Length;
            src.clip = Get(id);
            src.volume = Mathf.Clamp01(volume * MasterVolume);
            src.panStereo = pan;
            src.pitch = pitch;
            src.Play();
            PlayCount[id] = PlayCount.TryGetValue(id, out int n) ? n + 1 : 1;
        }

        public static AudioClip Get(SfxId id)
        {
            if (Clips.TryGetValue(id, out var clip)) return clip;
            float[] data = Synth(id);
            clip = AudioClip.Create(id.ToString(), data.Length, 1, Rate, false);
            clip.SetData(data, 0);
            Clips[id] = clip;
            return clip;
        }

        /// <summary>Amplitude crête d'un son (contrôle de l'auto-test : un son muet est un bug).</summary>
        public static float Peak(SfxId id)
        {
            float[] data = Synth(id);
            float peak = 0f;
            foreach (float v in data) peak = Mathf.Max(peak, Mathf.Abs(v));
            return peak;
        }

        // ---------- synthèse ----------
        private static float[] Synth(SfxId id)
        {
            var rng = new System.Random((int)id * 7919 + 13);
            float Noise() => (float)(rng.NextDouble() * 2.0 - 1.0);
            switch (id)
            {
                case SfxId.Shot: return Render(0.16f, (t, i) =>
                    (Noise() * Env(t, 0.002f, 0.05f) * 0.7f + Mathf.Sin(2f * Mathf.PI * 95f * t) * Env(t, 0.001f, 0.07f) * 0.6f), lowpass: 0.35f);
                case SfxId.ShotHeavy: return Render(0.28f, (t, i) =>
                    (Noise() * Env(t, 0.002f, 0.10f) * 0.8f + Mathf.Sin(2f * Mathf.PI * 70f * t) * Env(t, 0.001f, 0.13f) * 0.7f), lowpass: 0.25f);
                case SfxId.HitFlesh: return Render(0.12f, (t, i) =>
                    (Mathf.Sin(2f * Mathf.PI * (240f - 900f * t) * t) * 0.8f + Noise() * 0.25f) * Env(t, 0.001f, 0.06f), lowpass: 0.5f);
                case SfxId.Ricochet: return Render(0.14f, (t, i) =>
                    (Mathf.Sin(2f * Mathf.PI * (2400f - 6000f * t) * t) * 0.35f + Noise() * 0.35f) * Env(t, 0.0005f, 0.04f), lowpass: 0.8f);
                case SfxId.Death: return Render(0.65f, (t, i) =>
                    (Mathf.Sin(2f * Mathf.PI * (330f - 300f * t) * t) * 0.6f + Noise() * 0.3f * Env(t, 0.001f, 0.12f)) * Env(t, 0.005f, 0.35f), lowpass: 0.3f);
                case SfxId.Dash: return Render(0.22f, (t, i) =>
                    Noise() * Mathf.Sin(Mathf.PI * Mathf.Clamp01(t / 0.22f)) * 0.5f, lowpass: 0.12f);
                case SfxId.RoundStart: return Tones(new[] { 660f, 660f, 990f }, 0.12f, 0.05f);
                case SfxId.RoundWin: return Tones(new[] { 523f, 659f, 784f, 1047f }, 0.11f, 0.03f);
                case SfxId.RoundLose: return Tones(new[] { 392f, 330f, 262f }, 0.16f, 0.03f);
                case SfxId.CardPick: return Tones(new[] { 880f, 1320f }, 0.07f, 0.02f);
                case SfxId.Footstep: return Render(0.09f, (t, i) =>
                    (Noise() * 0.6f + Mathf.Sin(2f * Mathf.PI * 120f * t) * 0.5f) * Env(t, 0.002f, 0.025f), lowpass: 0.18f);
                default: return new float[1];
            }
        }

        private static float Env(float t, float attack, float decay) =>
            t < attack ? t / attack : Mathf.Exp(-(t - attack) / decay);

        private static float[] Render(float seconds, System.Func<float, int, float> f, float lowpass)
        {
            int n = Mathf.CeilToInt(seconds * Rate);
            var data = new float[n];
            float y = 0f;
            for (int i = 0; i < n; i++)
            {
                float t = i / (float)Rate;
                y += (f(t, i) - y) * lowpass; // passe-bas simple : son moins agressif
                float fade = Mathf.Clamp01((n - i) / (Rate * 0.01f));
                data[i] = Mathf.Clamp(y, -1f, 1f) * fade;
            }
            return data;
        }

        private static float[] Tones(float[] freqs, float noteLen, float gap)
        {
            int noteN = Mathf.CeilToInt(noteLen * Rate), gapN = Mathf.CeilToInt(gap * Rate);
            var data = new float[(noteN + gapN) * freqs.Length];
            int o = 0;
            foreach (float fq in freqs)
            {
                for (int i = 0; i < noteN; i++)
                {
                    float t = i / (float)Rate;
                    float env = Env(t, 0.004f, noteLen * 0.45f);
                    data[o + i] = (Mathf.Sin(2f * Mathf.PI * fq * t) * 0.5f + Mathf.Sin(2f * Mathf.PI * fq * 2f * t) * 0.15f) * env * 0.6f;
                }
                o += noteN + gapN;
            }
            return data;
        }
    }
}
