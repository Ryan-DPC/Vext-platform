using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.Controls;

namespace Breachline.UI
{
    /// <summary>Actions du joueur réassignables.</summary>
    public enum BindAction
    {
        Up, Down, Left, Right, Walk, Hug, Dash, Interact, Reload, Ping, Shop,
        Smoke, Flash, Sensor, Primary, Secondary, LeanLeft, LeanRight, Rebuy
    }

    /// <summary>Touches (réassignables, mémorisées).</summary>
    public static class Binds
    {
        public static readonly string[] Labels =
        {
            "Avancer", "Reculer", "Gauche", "Droite", "Marcher (silencieux)", "Se coller au mur", "Dash",
            "Poser / désamorcer", "Recharger", "Ping d'équipe", "Boutique", "Fumigène", "Flash", "Capteur",
            "Arme principale", "Arme secondaire", "Se décaler à gauche", "Se décaler à droite", "Racheter l'équipement"
        };

        public static readonly Key[] Defaults =
        {
            Key.W, Key.S, Key.A, Key.D, Key.LeftShift, Key.C, Key.Space,
            Key.G, Key.R, Key.V, Key.B, Key.Digit3, Key.Digit4, Key.Digit5,
            Key.Digit1, Key.Digit2, Key.Q, Key.E, Key.T
        };

        private static Key[] _keys;

        public static Key Get(BindAction a)
        {
            if (_keys == null) Load();
            return _keys[(int)a];
        }

        public static void Set(BindAction a, Key k)
        {
            if (_keys == null) Load();
            // Une touche ne fait qu'une chose : l'action qui l'avait récupère l'ancienne touche
            for (int i = 0; i < _keys.Length; i++)
                if (i != (int)a && _keys[i] == k) _keys[i] = _keys[(int)a];
            _keys[(int)a] = k;
            Save();
        }

        public static void ResetAll()
        {
            _keys = (Key[])Defaults.Clone();
            Save();
        }

        private static void Load()
        {
            _keys = (Key[])Defaults.Clone();
            for (int i = 0; i < _keys.Length; i++)
            {
                int v = PlayerPrefs.GetInt("bind_" + (BindAction)i, -1);
                if (v > 0 && Enum.IsDefined(typeof(Key), v)) _keys[i] = (Key)v;
            }
            // Anciennes touches mémorisées : une nouvelle action ne vole pas une touche déjà prise
            for (int i = 0; i < _keys.Length; i++)
            {
                if (PlayerPrefs.HasKey("bind_" + (BindAction)i)) continue;
                for (int j = 0; j < _keys.Length; j++)
                    if (j != i && _keys[j] == _keys[i] && PlayerPrefs.HasKey("bind_" + (BindAction)j)) { _keys[i] = Key.None; break; }
            }
        }

        private static void Save()
        {
            for (int i = 0; i < _keys.Length; i++) PlayerPrefs.SetInt("bind_" + (BindAction)i, (int)_keys[i]);
            PlayerPrefs.Save();
        }

        private static KeyControl Control(BindAction a)
        {
            var kb = Keyboard.current;
            if (kb == null) return null;
            var k = Get(a);
            return k == Key.None ? null : kb[k];
        }

        public static bool Held(BindAction a) { var c = Control(a); return c != null && c.isPressed; }
        public static bool Down(BindAction a) { var c = Control(a); return c != null && c.wasPressedThisFrame; }
        public static bool Up(BindAction a) { var c = Control(a); return c != null && c.wasReleasedThisFrame; }

        public static string KeyName(Key k)
        {
            switch (k)
            {
                case Key.Space: return "Espace";
                case Key.LeftShift: return "Maj gauche";
                case Key.RightShift: return "Maj droite";
                case Key.LeftCtrl: return "Ctrl gauche";
                case Key.RightCtrl: return "Ctrl droit";
                case Key.LeftAlt: return "Alt";
                case Key.Tab: return "Tab";
                case Key.CapsLock: return "Verr. Maj";
                case Key.Enter: return "Entrée";
                case Key.Backspace: return "Retour";
                case Key.None: return "—";
            }
            var kb = Keyboard.current;
            if (kb != null && k != Key.None)
            {
                string disp = kb[k].displayName; // nom selon la disposition du clavier (AZERTY…)
                if (!string.IsNullOrEmpty(disp)) return disp.ToUpperInvariant();
            }
            return k.ToString();
        }
    }

    /// <summary>Paramètres du jeu (son, affichage), mémorisés entre les sessions.</summary>
    public static class GameSettings
    {
        public static float Master = 0.8f, Effects = 1f, Interface = 0.8f;
        /// <summary>0 = stéréo, 1 = casque (panoramique accentué), 2 = mono.</summary>
        public static int AudioMode;
        public static readonly string[] AudioModeLabels = { "Stéréo (enceintes)", "Casque (spatialisation accentuée)", "Mono" };
        /// <summary>0 = plein écran, 1 = plein écran sans bordure, 2 = fenêtré.</summary>
        public static int DisplayMode = 1;
        public static readonly string[] DisplayModeLabels = { "Plein écran", "Plein écran sans bordure", "Fenêtré" };
        public static int Width, Height;
        public static bool VSync = true;
        public static int FpsCap = 144;
        public static readonly int[] FpsCaps = { 60, 120, 144, 240, 0 };
        /// <summary>0 = Normal, 1 = Europe (40 ms), 2 = USA Est (115 ms), 3 = Asie (210 ms).</summary>
        public static int NetSimProfile;
        public static readonly string[] NetSimLabels = { "Normal", "EU 40ms", "US 115ms", "Asie 210ms" };

        private static bool _loaded;
        private static int _lastW, _lastH;

        public static void Load()
        {
            if (_loaded) return;
            _loaded = true;
            Master = PlayerPrefs.GetFloat("set_master", Master);
            Effects = PlayerPrefs.GetFloat("set_effects", Effects);
            Interface = PlayerPrefs.GetFloat("set_ui", Interface);
            AudioMode = PlayerPrefs.GetInt("set_audiomode", AudioMode);
            DisplayMode = PlayerPrefs.GetInt("set_display", DisplayMode);
            Width = PlayerPrefs.GetInt("set_w", 0);
            Height = PlayerPrefs.GetInt("set_h", 0);
            VSync = PlayerPrefs.GetInt("set_vsync", VSync ? 1 : 0) == 1;
            FpsCap = PlayerPrefs.GetInt("set_fps", FpsCap);
            NetSimProfile = PlayerPrefs.GetInt("net_sim_profile", NetSimProfile);
        }

        public static void Save()
        {
            PlayerPrefs.SetFloat("set_master", Master);
            PlayerPrefs.SetFloat("set_effects", Effects);
            PlayerPrefs.SetFloat("set_ui", Interface);
            PlayerPrefs.SetInt("set_audiomode", AudioMode);
            PlayerPrefs.SetInt("set_display", DisplayMode);
            PlayerPrefs.SetInt("set_w", Width);
            PlayerPrefs.SetInt("set_h", Height);
            PlayerPrefs.SetInt("set_vsync", VSync ? 1 : 0);
            PlayerPrefs.SetInt("set_fps", FpsCap);
            PlayerPrefs.SetInt("net_sim_profile", NetSimProfile);
            PlayerPrefs.Save();
        }

        public static int SimulatedRttMs() => NetSimProfile switch
        {
            1 => 40,
            2 => 115,
            3 => 210,
            _ => 0
        };

        public static void ApplyNetSim()
        {
            var nm = Unity.Netcode.NetworkManager.Singleton;
            var transport = nm != null ? nm.GetComponent<Unity.Netcode.Transports.UTP.UnityTransport>() : null;
            if (transport == null) return;
            switch (NetSimProfile)
            {
                case 1: transport.SetDebugSimulatorParameters(20, 4, 0); break;
                case 2: transport.SetDebugSimulatorParameters(58, 8, 0); break;
                case 3: transport.SetDebugSimulatorParameters(105, 12, 1); break;
                default: transport.SetDebugSimulatorParameters(0, 0, 0); break;
            }
        }

        public static void ApplyAudio()
        {
            AudioListener.volume = Mathf.Clamp01(Master);
        }

        public static FullScreenMode UnityMode(int m) =>
            m == 0 ? FullScreenMode.ExclusiveFullScreen : m == 1 ? FullScreenMode.FullScreenWindow : FullScreenMode.Windowed;

        public static void ApplyDisplay()
        {
            var mode = UnityMode(DisplayMode);
            int w = Width, h = Height;
            var r = Screen.currentResolution;
            if (mode == FullScreenMode.FullScreenWindow) { w = r.width; h = r.height; }
            else if (w <= 0 || h <= 0)
            {
                bool win = mode == FullScreenMode.Windowed;
                w = win ? Mathf.RoundToInt(r.width * 0.75f) : r.width;
                h = win ? Mathf.RoundToInt(r.height * 0.75f) : r.height;
            }
            Screen.SetResolution(w, h, mode);
            QualitySettings.vSyncCount = VSync ? 1 : 0;
            Application.targetFrameRate = VSync || FpsCap <= 0 ? -1 : FpsCap;
            _lastW = w; _lastH = h;
        }

        public static void ApplyDisplayRates()
        {
            QualitySettings.vSyncCount = VSync ? 1 : 0;
            Application.targetFrameRate = VSync || FpsCap <= 0 ? -1 : FpsCap;
        }

        /// <summary>Résolutions proposées (uniques, de la plus grande à la plus petite).</summary>
        public static List<Vector2Int> Resolutions()
        {
            var list = new List<Vector2Int>();
            foreach (var r in Screen.resolutions)
            {
                var v = new Vector2Int(r.width, r.height);
                if (v.x >= 960 && !list.Contains(v)) list.Add(v);
            }
            list.Sort((a, b) => (b.x * b.y).CompareTo(a.x * a.y));
            if (list.Count == 0) list.Add(new Vector2Int(Screen.width, Screen.height));
            return list;
        }

        /// <summary>Fenêtre redimensionnée à la main : on retient la nouvelle taille.</summary>
        public static void TrackWindowSize()
        {
            if (Screen.fullScreenMode != FullScreenMode.Windowed) return;
            if (Screen.width == _lastW && Screen.height == _lastH) return;
            _lastW = Screen.width; _lastH = Screen.height;
            if (DisplayMode == 2 && _lastW >= 640 && _lastH >= 360) { Width = _lastW; Height = _lastH; Save(); }
        }

        private static bool HasCommandLineScreenArgs()
        {
            foreach (var a in Environment.GetCommandLineArgs())
                if (a == "-screen-width" || a == "-screen-height" || a == "-screen-fullscreen" || a == "--autotest" || a == "-batchmode") return true;
            return false;
        }

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void Boot()
        {
            if (Application.isBatchMode) return;
            Load();
            ApplyAudio();
            // Au lancement : on reprend le mode d'affichage et la taille de la dernière session
            if (!HasCommandLineScreenArgs()) ApplyDisplay();
            else { _lastW = Screen.width; _lastH = Screen.height; }
            var go = new GameObject("GameSettingsTracker");
            UnityEngine.Object.DontDestroyOnLoad(go);
            go.AddComponent<Tracker>();
        }

        private class Tracker : MonoBehaviour
        {
            private float _next;
            private void Update()
            {
                if (Time.unscaledTime < _next) return;
                _next = Time.unscaledTime + 1f;
                TrackWindowSize();
            }
        }
    }
}
