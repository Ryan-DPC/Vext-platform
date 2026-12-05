using System.Collections.Generic;
using Breachline.Player;
using Breachline.Vext;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.UI;

namespace Breachline.UI
{
    /// <summary>
    /// Éléments de combat du HUD : viseur (avec marqueur de touche), jauge de dash et fil des éliminations.
    /// Construit dans le panneau HUD par BreachlineHudAndDraftUI.
    /// </summary>
    public class CombatHud : MonoBehaviour
    {
        private Font _font;
        private RectTransform _canvasRt;
        private RectTransform _crosshair;
        /// <summary>Écart actuel des branches du viseur (px), pour l'auto-test.</summary>
        public static float CrosshairGap;
        /// <summary>Texte du bandeau d'info (auto-test).</summary>
        public static string InfoText = string.Empty;
        public static float BlindAlpha;
        private readonly List<Image> _crossParts = new List<Image>();
        private float _hitMarkerUntil;
        private Image _dashFill;
        private Text _dashLabel;
        private RectTransform _feed;
        private readonly List<(GameObject go, float until)> _feedRows = new List<(GameObject, float)>();
        private readonly Dictionary<NetworkPlayerController2D, int> _lastHp = new Dictionary<NetworkPlayerController2D, int>();
        private bool _cursorHidden;

        /// <summary>Nombre de lignes affichées dans le fil des éliminations (lu par l'auto-test).</summary>
        public int KillFeedCount => _feedRows.Count;

        public static CombatHud Build(RectTransform hudPanel, RectTransform canvasRt, Font font)
        {
            var hud = hudPanel.gameObject.AddComponent<CombatHud>();
            hud._font = font;
            hud._canvasRt = canvasRt;
            hud.BuildCrosshair(hudPanel);
            hud.BuildDash(hudPanel);
            hud.BuildFeed(hudPanel);
            hud.BuildInfo(hudPanel);
            NetworkPlayerController2D.OnKill += hud.OnKill;
            return hud;
        }

        private void OnDestroy()
        {
            NetworkPlayerController2D.OnKill -= OnKill;
            if (_cursorHidden) Cursor.visible = true;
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

        private Image Img(Transform parent, string name, Vector2 pos, Vector2 size, Color color)
        {
            var rt = Rect(parent, name, new Vector2(0.5f, 0.5f), pos, size);
            var img = rt.gameObject.AddComponent<Image>();
            img.color = color;
            img.raycastTarget = false;
            return img;
        }

        private Text Label(Transform parent, string name, string text, int size, TextAnchor anchor, Color color, Vector2 pos, Vector2 box)
        {
            var rt = Rect(parent, name, new Vector2(0.5f, 0.5f), pos, box);
            var t = rt.gameObject.AddComponent<Text>();
            t.font = _font;
            t.text = text;
            t.fontSize = size;
            t.alignment = anchor;
            t.color = color;
            t.supportRichText = true;
            t.raycastTarget = false;
            return t;
        }

        private void BuildCrosshair(Transform parent)
        {
            _crosshair = Rect(parent, "Crosshair", Vector2.zero, Vector2.zero, new Vector2(40, 40));
            var shadow = new Color(0f, 0f, 0f, 0.7f);
            var white = new Color(1f, 1f, 1f, 0.95f);
            // ombre puis trait, pour rester lisible sur fond clair comme sombre
            foreach (var (pos, size) in new[] {
                         (new Vector2(0, 11), new Vector2(3, 10)), (new Vector2(0, -11), new Vector2(3, 10)),
                         (new Vector2(11, 0), new Vector2(10, 3)), (new Vector2(-11, 0), new Vector2(10, 3)),
                         (Vector2.zero, new Vector2(3, 3)) })
            {
                var sh = Img(_crosshair, "Shadow", pos, size + new Vector2(2, 2), shadow);
                var ln = Img(_crosshair, "Line", pos, size, white);
                _crossParts.Add(ln);
                if (pos != Vector2.zero) { _arms.Add((sh.rectTransform, pos)); _arms.Add((ln.rectTransform, pos)); }
            }
            // Marqueur de touche : 4 petits traits en X, invisibles hors touche
            foreach (var pos in new[] { new Vector2(10, 10), new Vector2(-10, 10), new Vector2(10, -10), new Vector2(-10, -10) })
            {
                var bar = Img(_crosshair, "Hit", pos, new Vector2(9, 3), new Color(1f, 0.3f, 0.25f, 0f));
                bar.rectTransform.localRotation = Quaternion.Euler(0, 0, pos.x * pos.y > 0 ? 45f : -45f);
                _hitBars.Add(bar);
            }
        }

        private readonly List<Image> _hitBars = new List<Image>();
        private readonly List<(RectTransform rt, Vector2 basePos)> _arms = new List<(RectTransform, Vector2)>();
        private float _armOffset;

        private void BuildDash(Transform parent)
        {
            var box = Rect(parent, "DashBox", new Vector2(0.5f, 0f), new Vector2(0, 70), new Vector2(240, 20));
            var bg = box.gameObject.AddComponent<Image>();
            bg.color = new Color(0.04f, 0.05f, 0.07f, 0.85f);
            bg.raycastTarget = false;
            var fillRt = Rect(box, "Fill", new Vector2(0f, 0.5f), Vector2.zero, new Vector2(236, 16));
            fillRt.pivot = new Vector2(0f, 0.5f);
            fillRt.anchoredPosition = new Vector2(2, 0);
            _dashFill = fillRt.gameObject.AddComponent<Image>();
            _dashFill.raycastTarget = false;
            _dashLabel = Label(box, "DashLabel", "DASH", 13, TextAnchor.MiddleCenter, Color.white, Vector2.zero, new Vector2(240, 20));
        }

        private Text _infoLabel;

        private Image _blindOverlay;

        private void BuildInfo(Transform parent)
        {
            // Flash : écran blanc qui s'estompe (sous le reste du HUD pour garder les infos lisibles)
            var ov = new GameObject("BlindOverlay", typeof(RectTransform), typeof(Image));
            ov.transform.SetParent(parent, false);
            ov.transform.SetAsFirstSibling();
            var ort = ov.GetComponent<RectTransform>();
            ort.anchorMin = Vector2.zero; ort.anchorMax = Vector2.one; ort.offsetMin = Vector2.zero; ort.offsetMax = Vector2.zero;
            _blindOverlay = ov.GetComponent<Image>();
            _blindOverlay.color = new Color(1f, 1f, 0.96f, 0f);
            _blindOverlay.raycastTarget = false;

            var box = Rect(parent, "InfoBox", new Vector2(0.5f, 0f), new Vector2(0, 100), new Vector2(520, 24));
            _infoLabel = Label(box, "InfoLabel", "", 14, TextAnchor.MiddleCenter, Color.white, Vector2.zero, new Vector2(520, 24));
            var outline = _infoLabel.gameObject.AddComponent<Outline>();
            outline.effectColor = new Color(0f, 0f, 0f, 0.85f);
        }

        private void BuildFeed(Transform parent)
        {
            _feed = Rect(parent, "KillFeed", new Vector2(1f, 1f), new Vector2(-170, -100), new Vector2(320, 120));
        }

        // ---------- événements ----------
        private void OnKill(string killer, int killerTeam, string victim, int victimTeam)
        {
            var rowRt = Rect(_feed, "Row", new Vector2(0.5f, 1f), Vector2.zero, new Vector2(320, 24));
            var bg = rowRt.gameObject.AddComponent<Image>();
            bg.color = new Color(0.04f, 0.05f, 0.07f, 0.8f);
            bg.raycastTarget = false;
            string k = $"<color=#{TeamHex(killerTeam)}>{killer}</color>";
            string v = $"<color=#{TeamHex(victimTeam)}>{victim}</color>";
            Label(rowRt, "Text", $"{k}  <color=#9AA4B5>élimine</color>  {v}", 14, TextAnchor.MiddleCenter, Color.white, Vector2.zero, new Vector2(316, 24));
            _feedRows.Insert(0, (rowRt.gameObject, Time.unscaledTime + 6f));
            while (_feedRows.Count > 4)
            {
                Destroy(_feedRows[_feedRows.Count - 1].go);
                _feedRows.RemoveAt(_feedRows.Count - 1);
            }
            LayoutFeed();
        }

        private static string TeamHex(int team) => team == 0 ? "5AA9FF" : team == 1 ? "FF6B6B" : "FFFFFF";

        private void LayoutFeed()
        {
            for (int i = 0; i < _feedRows.Count; i++)
                ((RectTransform)_feedRows[i].go.transform).anchoredPosition = new Vector2(0, -12 - i * 28);
        }

        // ---------- mise à jour ----------
        private void Update()
        {
            var local = NetworkPlayerController2D.Local;
            bool inRound = local != null && local.IsAlive.Value;

            // Fil des éliminations : les lignes expirent
            for (int i = _feedRows.Count - 1; i >= 0; i--)
            {
                if (Time.unscaledTime < _feedRows[i].until) continue;
                Destroy(_feedRows[i].go);
                _feedRows.RemoveAt(i);
                LayoutFeed();
            }

            // Viseur : à la souris (joueur humain) ou au point visé (pilote auto)
            _crosshair.gameObject.SetActive(inRound);
            bool hideCursor = inRound && !VextBridge.Config.AutoPilot;
            if (hideCursor != _cursorHidden) { Cursor.visible = !hideCursor; _cursorHidden = hideCursor; }
            if (inRound)
            {
                Vector2 screen;
                var mouse = Mouse.current;
                if (!VextBridge.Config.AutoPilot && mouse != null) screen = mouse.position.ReadValue();
                else
                {
                    var cam = Camera.main;
                    screen = cam != null ? (Vector2)cam.WorldToScreenPoint(local.transform.position + local.transform.up * 5f) : Vector2.zero;
                }
                float scale = _canvasRt.localScale.x > 0f ? _canvasRt.localScale.x : 1f;
                _crosshair.anchoredPosition = screen / scale;
            }

            // Marqueur de touche quand un ennemi visible perd des PV
            var players = FindObjectsByType<NetworkPlayerController2D>(FindObjectsSortMode.None);
            foreach (var p in players)
            {
                int hp = p.Health.Value;
                if (local != null && p != local && p.TeamId.Value != local.TeamId.Value
                    && _lastHp.TryGetValue(p, out int prev) && hp < prev)
                {
                    var sr = p.GetComponent<SpriteRenderer>();
                    if (sr != null && sr.enabled) _hitMarkerUntil = Time.unscaledTime + (p.IsAlive.Value ? 0.12f : 0.35f);
                }
                _lastHp[p] = hp;
            }
            float hitA = Mathf.Clamp01((_hitMarkerUntil - Time.unscaledTime) / 0.12f);
            foreach (var bar in _hitBars) bar.color = new Color(1f, 0.3f, 0.25f, hitA);
            float spread = 1f + 0.25f * hitA;
            _crosshair.localScale = new Vector3(spread, spread, 1f);

            // Écartement du viseur = dispersion réelle de l'arme (immobile = serré, course = large)
            float target = 0f;
            if (inRound)
            {
                var weapon = local.GetComponent<Breachline.Combat.NetworkWeapon2D>();
                var cam = Camera.main;
                if (weapon != null && cam != null && cam.orthographic)
                {
                    float halfDeg = weapon.CurrentSpread * 0.5f;
                    float worldOff = Mathf.Tan(halfDeg * Mathf.Deg2Rad) * 5f;
                    float canvasScale = _canvasRt.localScale.x > 0f ? _canvasRt.localScale.x : 1f;
                    float px = worldOff / (cam.orthographicSize * 2f) * Screen.height / canvasScale;
                    target = Mathf.Clamp(px - 6f, 0f, 60f);
                }
            }
            _armOffset = Mathf.Lerp(_armOffset, target, 1f - Mathf.Exp(-14f * Time.unscaledDeltaTime));
            foreach (var (rt, basePos) in _arms) rt.anchoredPosition = basePos + basePos.normalized * _armOffset;
            CrosshairGap = _armOffset;

            // Jauge de dash
            bool showDash = inRound;
            _dashFill.transform.parent.gameObject.SetActive(showDash);
            if (showDash)
            {
                float cd = local.DashCooldown01;
                _dashFill.rectTransform.sizeDelta = new Vector2(236f * (1f - cd), 16f);
                bool ready = cd <= 0f;
                _dashFill.color = ready ? new Color(0.3f, 0.85f, 1f, 0.95f) : new Color(0.35f, 0.42f, 0.55f, 0.95f);
                int left = local.DashesLeft;
                if (left <= 0)
                {
                    _dashFill.rectTransform.sizeDelta = new Vector2(0f, 16f);
                    _dashLabel.text = "DASH épuisé pour la manche";
                }
                else _dashLabel.text = ready ? $"<b>DASH ×{left}</b> — Espace" : $"DASH ×{left}";
            }

            // Flash : voile blanc
            var viewerB = NetworkPlayerController2D.Viewer;
            float blind = viewerB != null && viewerB.IsAlive.Value ? viewerB.Blind01 : 0f;
            if (_blindOverlay != null) _blindOverlay.color = new Color(1f, 1f, 0.96f, blind * 0.97f);
            BlindAlpha = blind;

            // Bandeau d'info : aveuglé / collé au mur / spectateur
            string info = string.Empty;
            if (local != null && local.IsAlive.Value && local.IsBlind)
                info = "<color=#FFB000><b>AVEUGLÉ</b></color> — reculez à couvert";
            else if (local != null && local.IsAlive.Value && local.IsHugging)
                info = local.IsPeeking ? "<color=#F5C542><b>DÉCALÉ</b></color> — les ennemis vus sont signalés à l'équipe · relâchez pour revenir"
                                       : "<b>COLLÉ AU MUR</b> — vous tenez l'angle : tout ennemi vu est signalé à l'équipe";
            else if (local != null && local.IsAlive.Value && local.IsHoldingAngle && !NetworkPlayerController2D.Frozen)
                info = "<color=#9AA4B5>ANGLE TENU</color> — tout ennemi vu est signalé à l'équipe";
            else if (local != null && local.IsAlive.Value && local.IsSlowed)
                info = "<color=#FF6A5A><b>TOUCHÉ</b></color> — ralenti";
            else if (local != null && !local.IsAlive.Value && NetworkPlayerController2D.Spectated != null)
                info = $"<color=#9AA4B5>SPECTATEUR</color> — <b>{NetworkPlayerController2D.Spectated.PlayerName.Value}</b>   ·   clic : coéquipier suivant";
            _infoLabel.text = info;
            InfoText = info;
        }
    }
}
