using System.Collections.Generic;
using Breachline.Player;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.UI;

namespace Breachline.UI
{
    /// <summary>
    /// Pings d'équipe : repère au sol + ligne dans le fil des annonces, visibles seulement par l'équipe.
    /// V : appui court = « Ennemi ici » sous la souris ; maintenu = roue de choix.
    /// </summary>
    public static class PingSystem
    {
        public const int KindCount = 5;
        public static readonly string[] Labels = { "Ennemi ici", "Je tiens ici", "On y va", "Attention", "Besoin d'aide" };
        public static readonly Color[] Colors =
        {
            new Color(1f, 0.36f, 0.32f), new Color(0.38f, 0.72f, 1f), new Color(0.38f, 0.92f, 0.5f),
            new Color(1f, 0.82f, 0.25f), new Color(1f, 0.55f, 0.2f)
        };

        /// <summary>Repères affichés (auto-test).</summary>
        public static int Shown;

        private struct FeedLine { public string Text; public float Time; }
        private static readonly List<FeedLine> Feed = new List<FeedLine>();

        /// <summary>Annonces récentes (6 s), la plus récente en bas.</summary>
        public static string FeedText
        {
            get
            {
                Feed.RemoveAll(l => Time.unscaledTime - l.Time > 6f);
                if (Feed.Count == 0) return string.Empty;
                var sb = new System.Text.StringBuilder();
                foreach (var l in Feed) { if (sb.Length > 0) sb.Append('\n'); sb.Append(l.Text); }
                return sb.ToString();
            }
        }

        /// <summary>Où se trouve un point, en mots (site A/B, milieu, côté bleu/rouge).</summary>
        public static string Where(Vector2 p)
        {
            Breachline.Game.ControlZone best = null;
            float bd = 6.5f;
            foreach (var z in Breachline.Game.ControlZone.All)
            {
                if (z == null) continue;
                float d = (p - (Vector2)z.transform.position).magnitude;
                if (d < bd) { bd = d; best = z; }
            }
            if (best != null) return $"site {best.Label}";
            if (Mathf.Abs(p.x) < 6f) return "milieu";
            return p.x < 0f ? "côté bleu" : "côté rouge";
        }

        public static void Show(int kind, Vector2 pos, string sender)
        {
            kind = Mathf.Clamp(kind, 0, KindCount - 1);
            Shown++;
            string hex = ColorUtility.ToHtmlStringRGB(Colors[kind]);
            Feed.Add(new FeedLine { Text = $"<b>{sender}</b> : <color=#{hex}>{Labels[kind]}</color> <color=#8FA3BF>({Where(pos)})</color>", Time = Time.unscaledTime });
            while (Feed.Count > 4) Feed.RemoveAt(0);
            if (Application.isBatchMode) return;
            PingMarker.Spawn(kind, pos, sender);
            Breachline.Audio.Sfx.PlayUi(Breachline.Audio.SfxId.CardPick, 0.45f);
        }
    }

    /// <summary>Repère au sol : losange pulsé + libellé, 4 s.</summary>
    public class PingMarker : MonoBehaviour
    {
        private const float Life = 4f;
        private float _t;
        private TextMesh _icon, _label;
        private Color _color;
        public static int Active;

        public static void Spawn(int kind, Vector2 pos, string sender)
        {
            var go = new GameObject("Ping");
            go.transform.position = pos;
            var m = go.AddComponent<PingMarker>();
            m._color = PingSystem.Colors[kind];
            var font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            m._icon = MakeText(go.transform, "Icon", kind == 0 ? "◆" : kind == 1 ? "■" : kind == 2 ? "▲" : "!", 70, 0.12f, font, Vector3.zero);
            m._label = MakeText(go.transform, "Label", $"{PingSystem.Labels[kind]}\n<size=34>{sender}</size>", 40, 0.07f, font, new Vector3(0f, 0.75f, 0f));
            Active++;
        }

        private static TextMesh MakeText(Transform parent, string name, string text, int size, float charSize, Font font, Vector3 offset)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = offset;
            var tm = go.AddComponent<TextMesh>();
            tm.font = font;
            tm.text = text;
            tm.richText = true;
            tm.fontSize = size;
            tm.characterSize = charSize;
            tm.anchor = TextAnchor.MiddleCenter;
            tm.alignment = TextAlignment.Center;
            tm.fontStyle = FontStyle.Bold;
            var mr = go.GetComponent<MeshRenderer>();
            mr.sharedMaterial = font.material;
            mr.sortingOrder = 45;
            return tm;
        }

        private void Update()
        {
            _t += Time.deltaTime;
            float a = 1f - Mathf.Clamp01((_t - (Life - 0.8f)) / 0.8f);
            float pulse = 1f + Mathf.Sin(_t * 9f) * 0.12f;
            _icon.transform.localScale = Vector3.one * pulse;
            var c = _color; c.a = a;
            _icon.color = c;
            _label.color = new Color(1f, 1f, 1f, a * 0.95f);
            transform.rotation = Quaternion.identity;
            if (_t >= Life) Destroy(gameObject);
        }

        private void OnDestroy() => Active--;
    }

    /// <summary>Roue de pings (touche V) pour le joueur local.</summary>
    public class PingWheel : MonoBehaviour
    {
        private RectTransform _parent, _root;
        private readonly List<Text> _options = new List<Text>();
        private bool _open;
        private float _pressedAt;
        private Vector2 _centerScreen;
        private Vector2 _world;
        private int _selected = -1;
        private const float Radius = 92f;

        public void Init(RectTransform parent)
        {
            _parent = parent;
            var go = new GameObject("PingWheel", typeof(RectTransform));
            go.transform.SetParent(parent, false);
            _root = go.GetComponent<RectTransform>();
            _root.anchorMin = _root.anchorMax = new Vector2(0.5f, 0.5f);
            _root.sizeDelta = new Vector2(10, 10);
            var font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            for (int i = 0; i < PingSystem.KindCount; i++)
            {
                var o = new GameObject($"Opt{i}", typeof(RectTransform), typeof(Image));
                o.transform.SetParent(_root, false);
                var rt = o.GetComponent<RectTransform>();
                float ang = 90f - i * 360f / PingSystem.KindCount;
                rt.anchoredPosition = new Vector2(Mathf.Cos(ang * Mathf.Deg2Rad), Mathf.Sin(ang * Mathf.Deg2Rad)) * Radius;
                rt.sizeDelta = new Vector2(124, 30);
                var bg = o.GetComponent<Image>();
                bg.color = new Color(0.05f, 0.06f, 0.09f, 0.88f);
                bg.raycastTarget = false;
                var t = new GameObject("T", typeof(RectTransform), typeof(Text));
                t.transform.SetParent(o.transform, false);
                var trt = t.GetComponent<RectTransform>();
                trt.anchorMin = Vector2.zero; trt.anchorMax = Vector2.one; trt.offsetMin = Vector2.zero; trt.offsetMax = Vector2.zero;
                var txt = t.GetComponent<Text>();
                txt.font = font;
                txt.fontSize = 14;
                txt.alignment = TextAnchor.MiddleCenter;
                txt.text = PingSystem.Labels[i];
                txt.color = PingSystem.Colors[i];
                txt.raycastTarget = false;
                _options.Add(txt);
            }
            _root.gameObject.SetActive(false);
        }

        private Camera _mainCam;
        private Camera MainCam => _mainCam != null ? _mainCam : (_mainCam = Camera.main);

        private void Update()
        {
            var local = NetworkPlayerController2D.Local;
            var kb = Keyboard.current;
            var mouse = Mouse.current;
            var cam = MainCam;
            if (local == null || kb == null || mouse == null || local.UsesBotBrain || cam == null || SettingsMenu.IsOpen || BreachlineHudAndDraftUI.ShopVisible) { Close(); return; }

            if (Binds.Down(BindAction.Ping))
            {
                _pressedAt = Time.unscaledTime;
                _centerScreen = mouse.position.ReadValue();
                _world = cam.ScreenToWorldPoint(_centerScreen);
                _selected = -1;
            }
            if (Binds.Held(BindAction.Ping))
            {
                // Maintenu : on ouvre la roue autour du point visé
                if (!_open && Time.unscaledTime - _pressedAt > 0.18f) Open();
                if (_open)
                {
                    Vector2 d = mouse.position.ReadValue() - _centerScreen;
                    _selected = -1;
                    if (d.magnitude > 28f)
                    {
                        float ang = Mathf.Atan2(d.y, d.x) * Mathf.Rad2Deg;
                        float step = 360f / PingSystem.KindCount;
                        int idx = Mathf.RoundToInt(Mathf.Repeat(90f - ang, 360f) / step) % PingSystem.KindCount;
                        _selected = idx;
                    }
                    for (int i = 0; i < _options.Count; i++)
                    {
                        _options[i].fontStyle = i == _selected ? FontStyle.Bold : FontStyle.Normal;
                        _options[i].transform.parent.localScale = Vector3.one * (i == _selected ? 1.15f : 1f);
                    }
                }
            }
            if (Binds.Up(BindAction.Ping))
            {
                if (!_open) local.RequestPing(0, _world);                 // appui court : ennemi ici
                else if (_selected >= 0) local.RequestPing(_selected, _world);
                Close();
            }
        }

        private void Open()
        {
            _open = true;
            _root.gameObject.SetActive(true);
            if (RectTransformUtility.ScreenPointToLocalPointInRectangle(_parent, _centerScreen, null, out var lp))
            {
                _root.anchorMin = _root.anchorMax = new Vector2(0.5f, 0.5f);
                _root.anchoredPosition = lp;
            }
        }

        private void Close()
        {
            if (!_open) return;
            _open = false;
            _root.gameObject.SetActive(false);
        }
    }
}
