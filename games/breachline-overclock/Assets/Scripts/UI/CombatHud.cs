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
        public static int DamageIndicatorsShown { get; private set; }
        private readonly List<Image> _crossParts = new List<Image>();
        private float _hitMarkerUntil;
        private Image _dmgIndicator;
        private float _dmgIndicatorUntil;
        private float _dmgIndicatorAngle;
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
            hud.gameObject.AddComponent<PingWheel>().Init(hudPanel);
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
            // Dégâts infligés (confirmés par le serveur), à droite du viseur
            _hitText = Label(_crosshair, "HitDamage", "", 16, TextAnchor.MiddleLeft, Color.white, new Vector2(78, 18), new Vector2(120, 24));
            var ho = _hitText.gameObject.AddComponent<Outline>();
            ho.effectColor = new Color(0f, 0f, 0f, 0.9f);
            // Indicateur directionnel de dégâts reçus autour du viseur
            var dmgPivot = Rect(_crosshair, "DmgPivot", new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            _dmgIndicator = Img(dmgPivot, "DmgIndicator", new Vector2(0, 34), new Vector2(18, 6), new Color(1f, 0.2f, 0.15f, 0f));
        }

        private Text _hitText;
        private int _seenConfirms;
        private Color _hitColor = Color.white;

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

            BuildActionAndPings(parent);
            var box = Rect(parent, "InfoBox", new Vector2(0.5f, 0f), new Vector2(0, 112), new Vector2(560, 64));
            _infoLabel = Label(box, "InfoLabel", "", 14, TextAnchor.LowerCenter, Color.white, Vector2.zero, new Vector2(560, 64));
            var outline = _infoLabel.gameObject.AddComponent<Outline>();
            outline.effectColor = new Color(0f, 0f, 0f, 0.85f);
        }

        private Image _actionFill;
        private Text _actionLabel, _pingFeed;
        /// <summary>Texte de la barre d'action (auto-test).</summary>
        public static string ActionText = string.Empty;

        private void BuildActionAndPings(Transform parent)
        {
            // Barre de pose / désamorçage
            var box = Rect(parent, "ActionBox", new Vector2(0.5f, 0f), new Vector2(0, 190), new Vector2(320, 24));
            var bg = box.gameObject.AddComponent<Image>();
            bg.color = new Color(0.04f, 0.05f, 0.07f, 0.88f);
            bg.raycastTarget = false;
            var fillRt = Rect(box, "Fill", new Vector2(0f, 0.5f), new Vector2(2, 0), new Vector2(316, 20));
            fillRt.pivot = new Vector2(0f, 0.5f);
            _actionFill = fillRt.gameObject.AddComponent<Image>();
            _actionFill.raycastTarget = false;
            _actionLabel = Label(box, "ActionLabel", "", 13, TextAnchor.MiddleCenter, Color.white, Vector2.zero, new Vector2(320, 24));
            box.gameObject.SetActive(false);

            // Fil des pings d'équipe (bas gauche)
            var pf = Rect(parent, "PingFeed", new Vector2(0f, 0f), new Vector2(200, 170), new Vector2(380, 100));
            _pingFeed = pf.gameObject.AddComponent<Text>();
            _pingFeed.font = _font;
            _pingFeed.fontSize = 14;
            _pingFeed.alignment = TextAnchor.LowerLeft;
            _pingFeed.supportRichText = true;
            _pingFeed.raycastTarget = false;
            _pingFeed.color = Color.white;
            var o = pf.gameObject.AddComponent<Outline>();
            o.effectColor = new Color(0f, 0f, 0f, 0.85f);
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
        private Camera _mainCam;
        private Camera MainCam => _mainCam != null ? _mainCam : (_mainCam = Camera.main);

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
            // Boutique ou menu ouvert : curseur visible pour choisir, viseur masqué
            var match = Breachline.Game.MatchManager2v2.Instance;
            bool waitingRoom = match != null && match.InWaitingRoom;
            bool uiOpen = BreachlineHudAndDraftUI.ShopVisible || SettingsMenu.IsOpen || waitingRoom;
            _crosshair.gameObject.SetActive(inRound && !uiOpen);
            bool hideCursor = inRound && !uiOpen && !VextBridge.Config.AutoPilot;
            if (hideCursor != _cursorHidden) { Cursor.visible = !hideCursor; _cursorHidden = hideCursor; }
            if (inRound)
            {
                Vector2 screen;
                var mouse = Mouse.current;
                if (!VextBridge.Config.AutoPilot && mouse != null) screen = mouse.position.ReadValue();
                else
                {
                    var cam = MainCam;
                    screen = cam != null ? (Vector2)cam.WorldToScreenPoint(local.transform.position + local.transform.up * 5f) : Vector2.zero;
                }
                float scale = _canvasRt.localScale.x > 0f ? _canvasRt.localScale.x : 1f;
                _crosshair.anchoredPosition = screen / scale;
            }

            // Marqueur de touche quand un ennemi visible perd des PV
            var players = NetworkPlayerController2D.AllPlayers;
            foreach (var p in players)
            {
                int hp = p.Health.Value;
                if (local != null && p != local && p.TeamId.Value != local.TeamId.Value
                    && _lastHp.TryGetValue(p, out int prev) && hp < prev)
                {
                    var sr = p.GetComponent<SpriteRenderer>();
                    if (sr != null && sr.enabled) _hitMarkerUntil = Time.unscaledTime + (p.IsAlive.Value ? 0.12f : 0.35f);
                }
                if (local != null && p == local && _lastHp.TryGetValue(p, out int prevLocal) && hp < prevLocal)
                {
                    float bestDist = float.MaxValue;
                    float angle = 0f;
                    foreach (var enemy in players)
                    {
                        if (enemy == null || enemy.TeamId.Value == local.TeamId.Value || !enemy.IsAlive.Value) continue;
                        Vector2 dir = (Vector2)enemy.transform.position - (Vector2)local.transform.position;
                        float d = dir.sqrMagnitude;
                        if (d < bestDist && d > 0.001f) { bestDist = d; angle = Mathf.Atan2(dir.y, dir.x) * Mathf.Rad2Deg - 90f; }
                    }
                    _dmgIndicatorAngle = angle;
                    _dmgIndicatorUntil = Time.unscaledTime + 0.8f;
                    DamageIndicatorsShown++;
                }
                _lastHp[p] = hp;
            }
            if (_dmgIndicator != null)
            {
                float dmgA = Mathf.Clamp01((_dmgIndicatorUntil - Time.unscaledTime) / 0.8f);
                _dmgIndicator.color = new Color(1f, 0.2f, 0.15f, dmgA * 0.95f);
                if (_dmgIndicator.transform.parent != null)
                    _dmgIndicator.transform.parent.localRotation = Quaternion.Euler(0f, 0f, _dmgIndicatorAngle);
            }
            // Touche confirmée par le serveur (même sur un ennemi hors de vue)
            if (NetworkPlayerController2D.HitConfirms != _seenConfirms)
            {
                _seenConfirms = NetworkPlayerController2D.HitConfirms;
                bool kill = NetworkPlayerController2D.LastHitKill;
                _hitMarkerUntil = Time.unscaledTime + (kill ? 0.35f : 0.14f);
                _hitColor = kill ? new Color(1f, 0.3f, 0.25f) : NetworkPlayerController2D.LastHitHead ? new Color(1f, 0.82f, 0.25f) : Color.white;
                if (kill) CameraFollow2D.Shake(0.08f);
            }
            float since = Time.unscaledTime - NetworkPlayerController2D.LastHitTime;
            if (since < 0.9f && NetworkPlayerController2D.LastHitTime > 0f)
            {
                string tag = NetworkPlayerController2D.LastHitKill ? "<b>ÉLIMINÉ</b>  " : NetworkPlayerController2D.LastHitHead ? "<b>TÊTE</b>  " : "";
                _hitText.text = tag + "-" + NetworkPlayerController2D.LastHitDamage;
                var hc = _hitColor; hc.a = Mathf.Clamp01(1f - (since - 0.5f) / 0.4f); _hitText.color = hc;
            }
            else _hitText.text = "";
            float hitA = Mathf.Clamp01((_hitMarkerUntil - Time.unscaledTime) / 0.12f);
            foreach (var bar in _hitBars) { var bc = _hitColor; bc.a = hitA; bar.color = bc; }
            float spread = 1f + 0.25f * hitA;
            _crosshair.localScale = new Vector3(spread, spread, 1f);

            // Écartement du viseur = dispersion réelle de l'arme (immobile = serré, course = large)
            float target = 0f;
            if (inRound)
            {
                var weapon = local.GetComponent<Breachline.Combat.NetworkWeapon2D>();
                var cam = MainCam;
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
            bool showDash = false; // affiché dans le bloc vie du HUD tactique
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

            // Barre de pose / désamorçage
            int act = local != null && local.IsAlive.Value ? local.ActionKind.Value : 0;
            var wR = local != null && local.IsAlive.Value ? local.Weapon : null;
            bool reloading = act == 0 && wR != null && wR.IsReloading;
            _actionFill.transform.parent.gameObject.SetActive(act != 0 || reloading);
            ActionText = string.Empty;
            if (reloading)
            {
                float rp = wR.Reload01;
                _actionFill.rectTransform.sizeDelta = new Vector2(316f * rp, 20f);
                _actionFill.color = new Color(0.95f, 0.8f, 0.3f, 0.95f);
                ActionText = "RECHARGEMENT…";
                _actionLabel.text = $"<b>{ActionText}</b>";
            }
            else if (act != 0)
            {
                float prog = Mathf.Clamp01(local.ActionProgress.Value);
                _actionFill.rectTransform.sizeDelta = new Vector2(316f * prog, 20f);
                _actionFill.color = act == 1 ? new Color(1f, 0.45f, 0.3f, 0.95f) : new Color(0.35f, 0.9f, 0.5f, 0.95f);
                ActionText = act == 1 ? "POSE DE LA CHARGE…" : "DÉSAMORÇAGE…";
                _actionLabel.text = $"<b>{ActionText}</b> {prog * 100f:0}%";
            }
            _pingFeed.text = PingSystem.FeedText;

            // Indication d'objectif (pose / désamorçage possible ici)
            string objective = string.Empty;
            var mgrO = Breachline.Game.MatchManager2v2.Instance;
            if (act == 0 && local != null && local.IsAlive.Value && mgrO != null && mgrO.Phase.Value == Breachline.Game.MatchPhase.PlayingRound && !NetworkPlayerController2D.Frozen)
            {
                Vector2 lp = local.transform.position;
                bool atk = mgrO.IsAttacker(local.TeamId.Value);
                if (atk && mgrO.Bomb.Value == Breachline.Game.MatchManager2v2.BombPhase.None && mgrO.SitesOpen && Breachline.Game.MatchManager2v2.SiteAt(lp) != null)
                    objective = "<color=#FF9A4F><b>G (maintenir)</b></color> : poser la charge — restez immobile 4 s";
                else if (!atk && mgrO.Bomb.Value == Breachline.Game.MatchManager2v2.BombPhase.Planted && (lp - mgrO.BombPos.Value).magnitude <= Breachline.Game.MatchManager2v2.DefuseRadius)
                    objective = "<color=#5AE08A><b>G (maintenir)</b></color> : désamorcer la charge — 7 s immobile";
            }

            // Bandeau d'info : aveuglé / collé au mur / spectateur
            string info = string.Empty;
            if (local != null && local.IsAlive.Value && local.IsBlind)
                info = "<color=#FFB000><b>AVEUGLÉ</b></color> — reculez à couvert";
            else if (objective.Length > 0)
                info = objective;
            else if (wR != null && !wR.IsReloading && wR.Ammo.Value >= 0 && wR.Ammo.Value <= wR.CurrentWeapon.MagSize / 4)
                info = wR.Ammo.Value == 0 ? "<color=#FF5A4F><b>CHARGEUR VIDE</b></color> — R : recharger" : "<color=#F5B041>Munitions faibles</color> — R : recharger";
            else if (local != null && local.IsAlive.Value && local.IsHugging)
            {
                string hugKey = Binds.KeyName(Binds.Get(BindAction.Hug));
                string leanKeys = Binds.KeyName(Binds.Get(BindAction.LeanLeft)) + " / " + Binds.KeyName(Binds.Get(BindAction.LeanRight));
                info = local.IsPeeking ? "<color=#F5C542><b>DÉCALÉ</b></color> — relâchez pour revenir à couvert"
                                       : $"<b>COLLÉ AU MUR</b> — {leanKeys} (maintenir) : se décaler · {hugKey} : se décoller";
            }
            else if (local != null && local.IsAlive.Value && local.HugFailedRecently)
                info = "<color=#9AA4B5>Aucun mur à portée</color> — approchez-vous d'un mur ou d'une caisse";
            else if (local != null && local.IsAlive.Value && local.IsHoldingAngle && !NetworkPlayerController2D.Frozen)
                info = "<color=#9AA4B5>ANGLE TENU</color> — tout ennemi vu est signalé à l'équipe";
            else if (local != null && local.IsAlive.Value && local.IsSlowed)
                info = "<color=#FF6A5A><b>TOUCHÉ</b></color> — ralenti";
            else if (local != null && !local.IsAlive.Value)
            {
                string recap = NetworkPlayerController2D.DeathRecap;
                string spec = NetworkPlayerController2D.Spectated != null
                    ? $"<color=#9AA4B5>SPECTATEUR</color> — <b>{NetworkPlayerController2D.Spectated.PlayerName.Value}</b>   ·   clic : coéquipier suivant"
                    : "";
                if (recap.Length == 0) recap = "<b>MANCHE EN COURS</b> — vous entrez à la prochaine"; // joined halfway
                info = spec.Length > 0 ? recap + "\n" + spec : recap;
            }
            _infoLabel.text = info;
            InfoText = info;
        }
    }
}
