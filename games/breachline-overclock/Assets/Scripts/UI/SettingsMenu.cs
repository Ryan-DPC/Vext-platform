using System.Collections.Generic;
using Unity.Netcode;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.UI;

namespace Breachline.UI
{
    /// <summary>
    /// Menu pause (Échap en partie) et paramètres : son, affichage, touches.
    /// Construit par code, au-dessus de toute l'interface.
    /// </summary>
    public class SettingsMenu : MonoBehaviour
    {
        public static SettingsMenu Instance { get; private set; }
        /// <summary>Un menu (pause ou paramètres) est ouvert : le joueur ne contrôle plus son personnage.</summary>
        public static bool IsOpen => Instance != null && (Instance._pause.activeSelf || Instance._settings.activeSelf);

        private static readonly Color Accent = new Color(0.96f, 0.62f, 0.04f);
        private static readonly Color Panel = new Color(0.05f, 0.06f, 0.09f, 0.97f);
        private static readonly Color Btn = new Color(0.13f, 0.16f, 0.23f);
        private static readonly Color BtnOn = new Color(0.55f, 0.36f, 0.05f);

        private Font _font;
        private GameObject _root, _pause, _settings;
        private readonly GameObject[] _tabs = new GameObject[3];
        private readonly Image[] _tabButtons = new Image[3];
        private int _tab;
        private readonly List<System.Action> _refreshers = new List<System.Action>();
        private int _capturing = -1;
        private readonly Text[] _bindLabels = new Text[System.Enum.GetValues(typeof(BindAction)).Length];
        private Text _displayNote;
        private int _pendingMode, _pendingRes;
        private List<Vector2Int> _resolutions;

        public static SettingsMenu Create(Transform canvas, Font font)
        {
            var go = new GameObject("SettingsMenu", typeof(RectTransform));
            go.transform.SetParent(canvas, false);
            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = Vector2.zero; rt.anchorMax = Vector2.one; rt.offsetMin = Vector2.zero; rt.offsetMax = Vector2.zero;
            go.transform.SetAsLastSibling();
            var m = go.AddComponent<SettingsMenu>();
            m._font = font;
            m._root = go;
            m.Build();
            Instance = m;
            return m;
        }

        // ---------- construction ----------
        private RectTransform Rect(Transform parent, string name, Vector2 anchor, Vector2 pos, Vector2 size)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = rt.anchorMax = anchor;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
            return rt;
        }

        private Text Label(Transform parent, string text, int size, TextAnchor anchor, Vector2 pos, Vector2 box, Color color)
        {
            var rt = Rect(parent, "Text", new Vector2(0.5f, 0.5f), pos, box);
            var t = rt.gameObject.AddComponent<Text>();
            t.font = _font; t.text = text; t.fontSize = size; t.alignment = anchor; t.color = color; t.supportRichText = true;
            t.raycastTarget = false;
            return t;
        }

        private (Button b, Image img, Text t) Button(Transform parent, string text, Vector2 pos, Vector2 size, System.Action onClick, Color? color = null)
        {
            var rt = Rect(parent, "Btn", new Vector2(0.5f, 0.5f), pos, size);
            var img = rt.gameObject.AddComponent<Image>();
            img.color = color ?? Btn;
            var b = rt.gameObject.AddComponent<Button>();
            var cb = b.colors; cb.highlightedColor = new Color(1.25f, 1.25f, 1.25f); cb.pressedColor = new Color(0.8f, 0.8f, 0.8f); b.colors = cb;
            b.onClick.AddListener(() => { BreachlineHudAndDraftUI.NoteClick(); Breachline.Audio.Sfx.PlayUi(Breachline.Audio.SfxId.CardPick, 0.5f); onClick(); });
            var t = Label(rt, text, 15, TextAnchor.MiddleCenter, Vector2.zero, size, Color.white);
            return (b, img, t);
        }

        private GameObject Overlay(string name, Vector2 size, out RectTransform box)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image));
            go.transform.SetParent(_root.transform, false);
            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = Vector2.zero; rt.anchorMax = Vector2.one; rt.offsetMin = Vector2.zero; rt.offsetMax = Vector2.zero;
            go.GetComponent<Image>().color = new Color(0f, 0f, 0f, 0.55f);
            box = Rect(go.transform, "Box", new Vector2(0.5f, 0.5f), Vector2.zero, size);
            box.gameObject.AddComponent<Image>().color = Panel;
            var o = box.gameObject.AddComponent<Outline>();
            o.effectColor = new Color(Accent.r, Accent.g, Accent.b, 0.55f); o.effectDistance = new Vector2(2f, -2f);
            go.SetActive(false);
            return go;
        }

        private void Build()
        {
            // Menu pause
            _pause = Overlay("Pause", new Vector2(360, 330), out var pbox);
            Label(pbox, "<b>PAUSE</b>", 26, TextAnchor.MiddleCenter, new Vector2(0, 120), new Vector2(320, 40), Color.white);
            Button(pbox, "REPRENDRE", new Vector2(0, 60), new Vector2(260, 42), ClosePause, new Color(0.15f, 0.39f, 0.92f));
            Button(pbox, "PARAMÈTRES", new Vector2(0, 8), new Vector2(260, 42), () => OpenSettings());
            Button(pbox, "QUITTER LA PARTIE", new Vector2(0, -44), new Vector2(260, 42), () => { ClosePause(); NetworkManager.Singleton?.Shutdown(); }, new Color(0.6f, 0.22f, 0.3f));
            Button(pbox, "QUITTER LE JEU", new Vector2(0, -96), new Vector2(260, 42), Application.Quit, new Color(0.35f, 0.12f, 0.16f));
            Label(pbox, "Échap : reprendre", 12, TextAnchor.MiddleCenter, new Vector2(0, -140), new Vector2(320, 20), new Color(0.6f, 0.65f, 0.75f));

            // Paramètres
            _settings = Overlay("Settings", new Vector2(760, 600), out var sbox);
            Label(sbox, "<b>PARAMÈTRES</b>", 24, TextAnchor.MiddleCenter, new Vector2(0, 262), new Vector2(700, 40), Color.white);
            string[] tabNames = { "SON", "AFFICHAGE", "TOUCHES" };
            for (int i = 0; i < 3; i++)
            {
                int k = i;
                var (_, img, _) = Button(sbox, tabNames[i], new Vector2(-200 + i * 200, 212), new Vector2(190, 36), () => ShowTab(k));
                _tabButtons[i] = img;
                var page = Rect(sbox, "Tab" + i, new Vector2(0.5f, 0.5f), new Vector2(0, -20), new Vector2(720, 420)).gameObject;
                _tabs[i] = page;
            }
            Button(sbox, "FERMER", new Vector2(0, -264), new Vector2(200, 40), CloseSettings, new Color(0.15f, 0.39f, 0.92f));
            BuildAudio(_tabs[0].transform);
            BuildDisplay(_tabs[1].transform);
            BuildKeys(_tabs[2].transform);
            ShowTab(0);
        }

        private float RowY(int i) => 170 - i * 50;

        private void Stepper(Transform page, int row, string name, System.Func<string> value, System.Action minus, System.Action plus)
        {
            float y = RowY(row);
            Label(page, name, 16, TextAnchor.MiddleLeft, new Vector2(-170, y), new Vector2(320, 36), new Color(0.85f, 0.88f, 0.95f));
            var val = Label(page, value(), 16, TextAnchor.MiddleCenter, new Vector2(170, y), new Vector2(220, 36), Accent);
            Button(page, "−", new Vector2(40, y), new Vector2(40, 34), () => { minus(); GameSettings.Save(); RefreshAll(); });
            Button(page, "+", new Vector2(300, y), new Vector2(40, 34), () => { plus(); GameSettings.Save(); RefreshAll(); });
            _refreshers.Add(() => val.text = value());
        }

        private static string Pct(float v) => $"{Mathf.RoundToInt(v * 100f)} %";

        private void BuildAudio(Transform page)
        {
            Stepper(page, 0, "Volume général", () => Pct(GameSettings.Master),
                () => { GameSettings.Master = Mathf.Clamp01(GameSettings.Master - 0.1f); GameSettings.ApplyAudio(); },
                () => { GameSettings.Master = Mathf.Clamp01(GameSettings.Master + 0.1f); GameSettings.ApplyAudio(); });
            Stepper(page, 1, "Effets (tirs, pas, impacts)", () => Pct(GameSettings.Effects),
                () => GameSettings.Effects = Mathf.Clamp01(GameSettings.Effects - 0.1f),
                () => GameSettings.Effects = Mathf.Clamp01(GameSettings.Effects + 0.1f));
            Stepper(page, 2, "Interface (menus, annonces)", () => Pct(GameSettings.Interface),
                () => GameSettings.Interface = Mathf.Clamp01(GameSettings.Interface - 0.1f),
                () => GameSettings.Interface = Mathf.Clamp01(GameSettings.Interface + 0.1f));
            Stepper(page, 3, "Sortie audio", () => GameSettings.AudioModeLabels[GameSettings.AudioMode],
                () => GameSettings.AudioMode = (GameSettings.AudioMode + 2) % 3,
                () => GameSettings.AudioMode = (GameSettings.AudioMode + 1) % 3);
            Button(page, "TESTER LE SON", new Vector2(0, RowY(4) - 6), new Vector2(220, 36), () =>
            {
                var cam = Camera.main;
                Vector2 c = cam != null ? (Vector2)cam.transform.position : Vector2.zero;
                Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Shot, c + new Vector2(-10f, 0f));
                Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.Footstep, c + new Vector2(10f, 0f));
            });
            Label(page, "Le test joue un tir à gauche puis un pas à droite.\nLe périphérique (casque / enceintes) est celui choisi dans Windows.",
                15, TextAnchor.MiddleCenter, new Vector2(0, RowY(5) - 14), new Vector2(700, 50), new Color(0.6f, 0.65f, 0.75f));
        }

        private void BuildDisplay(Transform page)
        {
            _resolutions = GameSettings.Resolutions();
            Stepper(page, 0, "Mode d'affichage", () => GameSettings.DisplayModeLabels[_pendingMode],
                () => _pendingMode = (_pendingMode + 2) % 3, () => _pendingMode = (_pendingMode + 1) % 3);
            Stepper(page, 1, "Résolution", () => _pendingMode == 1 ? "Native (écran)" : $"{_resolutions[_pendingRes].x} × {_resolutions[_pendingRes].y}",
                () => _pendingRes = Mathf.Min(_resolutions.Count - 1, _pendingRes + 1), () => _pendingRes = Mathf.Max(0, _pendingRes - 1));
            Stepper(page, 2, "Synchronisation verticale", () => GameSettings.VSync ? "Activée" : "Désactivée",
                () => { GameSettings.VSync = !GameSettings.VSync; GameSettings.ApplyDisplayRates(); },
                () => { GameSettings.VSync = !GameSettings.VSync; GameSettings.ApplyDisplayRates(); });
            Stepper(page, 3, "Images par seconde max", () => GameSettings.VSync ? "(VSync)" : GameSettings.FpsCap <= 0 ? "Illimité" : GameSettings.FpsCap.ToString(),
                () => { CycleFps(-1); GameSettings.ApplyDisplayRates(); }, () => { CycleFps(1); GameSettings.ApplyDisplayRates(); });
            Button(page, "APPLIQUER L'AFFICHAGE", new Vector2(0, RowY(4) - 6), new Vector2(260, 38), ApplyDisplay, new Color(0.15f, 0.39f, 0.92f));
            Label(page, "Simulation réseau (Ping)", 15, TextAnchor.MiddleLeft, new Vector2(-200, RowY(5) - 6), new Vector2(260, 32), Color.white);
            var simImgs = new Image[4];
            for (int i = 0; i < 4; i++)
            {
                int idx = i;
                var (_, img, txt) = Button(page, GameSettings.NetSimLabels[idx], new Vector2(18 + idx * 92, RowY(5) - 6), new Vector2(86, 32), () =>
                {
                    GameSettings.NetSimProfile = idx;
                    GameSettings.Save();
                    GameSettings.ApplyNetSim();
                    RefreshAll();
                });
                txt.fontSize = 13;
                simImgs[idx] = img;
            }
            _displayNote = Label(page, "", 12, TextAnchor.MiddleCenter, new Vector2(0, RowY(5) - 44), new Vector2(680, 36), new Color(0.6f, 0.65f, 0.75f));
            _refreshers.Add(() =>
            {
                for (int i = 0; i < 4; i++) simImgs[i].color = GameSettings.NetSimProfile == i ? BtnOn : Btn;
                _displayNote.text = $"Actuel : {GameSettings.DisplayModeLabels[ModeIndex(Screen.fullScreenMode)]}, {Screen.width} × {Screen.height}. Mémorisé pour le prochain lancement.";
            });
        }

        private static int ModeIndex(FullScreenMode m) => m == FullScreenMode.ExclusiveFullScreen ? 0 : m == FullScreenMode.FullScreenWindow ? 1 : 2;

        private void CycleFps(int dir)
        {
            int i = System.Array.IndexOf(GameSettings.FpsCaps, GameSettings.FpsCap);
            if (i < 0) i = 2;
            i = (i + dir + GameSettings.FpsCaps.Length) % GameSettings.FpsCaps.Length;
            GameSettings.FpsCap = GameSettings.FpsCaps[i];
        }

        private void ApplyDisplay()
        {
            GameSettings.DisplayMode = _pendingMode;
            var r = _resolutions[Mathf.Clamp(_pendingRes, 0, _resolutions.Count - 1)];
            GameSettings.Width = r.x; GameSettings.Height = r.y;
            GameSettings.Save();
            GameSettings.ApplyDisplay();
            RefreshAll();
        }

        private void BuildKeys(Transform page)
        {
            int n = _bindLabels.Length;
            int perCol = (n + 1) / 2;
            for (int i = 0; i < n; i++)
            {
                int k = i;
                int col = i / perCol, row = i % perCol;
                float x = col == 0 ? -180 : 180, y = 185 - row * 44;
                Label(page, Binds.Labels[i], 14, TextAnchor.MiddleLeft, new Vector2(x - 60, y), new Vector2(200, 34), new Color(0.85f, 0.88f, 0.95f));
                var (_, _, t) = Button(page, "", new Vector2(x + 105, y), new Vector2(130, 34), () => { _capturing = k; RefreshAll(); });
                _bindLabels[i] = t;
            }
            Button(page, "TOUCHES PAR DÉFAUT", new Vector2(0, -200), new Vector2(240, 34), () => { Binds.ResetAll(); _capturing = -1; RefreshAll(); });
            _refreshers.Add(() =>
            {
                for (int i = 0; i < _bindLabels.Length; i++)
                    _bindLabels[i].text = i == _capturing ? "<color=#F5A00A>appuyez…</color>" : Binds.KeyName(Binds.Get((BindAction)i));
            });
        }

        private void ShowTab(int k)
        {
            _tab = k;
            _capturing = -1;
            for (int i = 0; i < 3; i++)
            {
                _tabs[i].SetActive(i == k);
                _tabButtons[i].color = i == k ? BtnOn : Btn;
            }
            RefreshAll();
        }

        private void RefreshAll() { foreach (var r in _refreshers) r(); }

        // ---------- ouverture / fermeture ----------
        public void OpenSettings()
        {
            GameSettings.Load();
            _pendingMode = ModeIndex(Screen.fullScreenMode);
            _resolutions = GameSettings.Resolutions();
            _pendingRes = Mathf.Max(0, _resolutions.FindIndex(v => v.x == Screen.width && v.y == Screen.height));
            _pause.SetActive(false);
            _settings.SetActive(true);
            _root.transform.SetAsLastSibling();
            ShowTab(_tab);
        }

        private void CloseSettings()
        {
            _settings.SetActive(false);
            _capturing = -1;
            // En partie : on revient au menu pause
            var nm = NetworkManager.Singleton;
            if (nm != null && nm.IsListening) _pause.SetActive(true);
        }

        /// <summary>Auto-test : referme tout.</summary>
        public void CloseForTest() { _settings.SetActive(false); _pause.SetActive(false); _capturing = -1; }

        private void OpenPause() { _pause.SetActive(true); _root.transform.SetAsLastSibling(); }
        private void ClosePause() { _pause.SetActive(false); }

        private void Update()
        {
            var kb = Keyboard.current;
            if (kb == null) return;
            // Réassignation : la prochaine touche pressée devient la nouvelle touche
            if (_capturing >= 0)
            {
                if (kb.escapeKey.wasPressedThisFrame) { _capturing = -1; RefreshAll(); return; }
                foreach (var key in kb.allKeys)
                {
                    if (key == null || !key.wasPressedThisFrame || key.keyCode == Key.Escape) continue;
                    Binds.Set((BindAction)_capturing, key.keyCode);
                    _capturing = -1;
                    RefreshAll();
                    break;
                }
                return;
            }
            if (!kb.escapeKey.wasPressedThisFrame) return;
            if (_settings.activeSelf) { CloseSettings(); return; }
            var nm = NetworkManager.Singleton;
            bool inGame = nm != null && nm.IsListening;
            if (!inGame) return;
            if (_pause.activeSelf) ClosePause(); else OpenPause();
        }
    }
}
