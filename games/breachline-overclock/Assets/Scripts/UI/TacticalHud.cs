using System.Collections.Generic;
using Breachline.Combat;
using Breachline.Game;
using Breachline.Player;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.UI;

namespace Breachline.UI
{
    /// <summary>
    /// HUD tactique : vie / armure / or / dash en bas à gauche, arme et munitions en bas à droite,
    /// mini-carte en haut à gauche (coéquipiers, ennemis vus, sites, charge).
    /// </summary>
    public class TacticalHud : MonoBehaviour
    {
        private Font _font;
        // Vie
        private RectTransform _vitals;
        private Text _hpValue, _armorTag, _goldText, _dashText;
        private Image _hpFill, _hpLag;
        private float _hpLagValue = 1f;
        // Arme
        private RectTransform _weaponBox;
        private Text _weaponName, _ammoText, _slotText, _utilText;
        // Mini-carte
        private RectTransform _map;
        private RawImage _mapImage;
        private Texture2D _mapTex;
        private int _mapBuiltFor = int.MinValue;
        private Vector2 _mapHalf = new Vector2(27.5f, 17.5f);
        private const float MapW = 230f;
        private float _mapH = 146f;
        private readonly List<Image> _dots = new List<Image>();
        private readonly List<Text> _siteLabels = new List<Text>();
        private Image _bombDot;
        private RectTransform _selfArrow;

        /// <summary>Points affichés sur la mini-carte (auto-test).</summary>
        public static int MinimapDots;
        public static bool MinimapReady;
        public static bool ScoreboardVisible { get; private set; }
        public static int ScoreboardOpens { get; private set; }
        private RectTransform _scoreboard;
        private Text _scoreboardText;
        private RectTransform _pingPill;
        private Text _pingText;
        private float _nextPingUpdate;
        private readonly PingMeter _pingMeter = new PingMeter();

        public static TacticalHud Build(RectTransform hudPanel, Font font)
        {
            var hud = hudPanel.gameObject.AddComponent<TacticalHud>();
            hud._font = font;
            hud.BuildVitals(hudPanel);
            hud.BuildWeapon(hudPanel);
            hud.BuildMap(hudPanel);
            hud.BuildScoreboard(hudPanel);
            return hud;
        }

        // ---------- construction ----------
        private static RectTransform Rect(Transform parent, string name, Vector2 anchor, Vector2 pivot, Vector2 pos, Vector2 size)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = rt.anchorMax = anchor;
            rt.pivot = pivot;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
            return rt;
        }

        private static Image Img(Transform parent, string name, Vector2 anchor, Vector2 pivot, Vector2 pos, Vector2 size, Color c)
        {
            var img = Rect(parent, name, anchor, pivot, pos, size).gameObject.AddComponent<Image>();
            img.color = c;
            img.raycastTarget = false;
            return img;
        }

        private Text Txt(Transform parent, string name, int size, TextAnchor align, Vector2 anchor, Vector2 pivot, Vector2 pos, Vector2 box, Color c)
        {
            var t = Rect(parent, name, anchor, pivot, pos, box).gameObject.AddComponent<Text>();
            t.font = _font;
            t.fontSize = size;
            t.alignment = align;
            t.color = c;
            t.supportRichText = true;
            t.raycastTarget = false;
            t.horizontalOverflow = HorizontalWrapMode.Overflow;
            return t;
        }

        private static readonly Color Panel = new Color(0.04f, 0.05f, 0.075f, 0.82f);
        private static readonly Color Muted = new Color(0.6f, 0.66f, 0.76f);

        private void BuildVitals(Transform parent)
        {
            _vitals = Rect(parent, "Vitals", Vector2.zero, Vector2.zero, new Vector2(18, 16), new Vector2(270, 78));
            var bg = _vitals.gameObject.AddComponent<Image>();
            bg.color = Panel; bg.raycastTarget = false;
            var vOut = _vitals.gameObject.AddComponent<Outline>();
            vOut.effectColor = new Color(0.24f, 0.30f, 0.42f, 0.65f);
            vOut.effectDistance = new Vector2(1f, -1f);
            Img(_vitals, "Accent", new Vector2(0f, 0f), new Vector2(0f, 0f), Vector2.zero, new Vector2(4, 78), new Color(0.3f, 0.85f, 0.55f, 0.9f));
            _hpValue = Txt(_vitals, "Hp", 36, TextAnchor.MiddleLeft, new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(16, -2), new Vector2(110, 44), Color.white);
            _hpValue.fontStyle = FontStyle.Bold;
            Txt(_vitals, "HpLbl", 14, TextAnchor.MiddleLeft, new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(88, -16), new Vector2(40, 20), Muted).text = "PV";
            _armorTag = Txt(_vitals, "Armor", 14, TextAnchor.MiddleRight, new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-12, -4), new Vector2(120, 22), new Color(0.56f, 0.78f, 1f));
            _goldText = Txt(_vitals, "Gold", 15, TextAnchor.MiddleRight, new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-12, -24), new Vector2(120, 20), new Color(0.96f, 0.77f, 0.26f));
            var barBg = Img(_vitals, "HpBarBg", new Vector2(0f, 0f), new Vector2(0f, 0f), new Vector2(16, 22), new Vector2(240, 8), new Color(0.12f, 0.14f, 0.18f, 1f));
            _hpLag = Img(barBg.transform, "Lag", new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), Vector2.zero, new Vector2(240, 8), new Color(1f, 0.9f, 0.6f, 0.8f));
            _hpFill = Img(barBg.transform, "Fill", new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), Vector2.zero, new Vector2(240, 8), new Color(0.3f, 0.85f, 0.55f));
            _dashText = Txt(_vitals, "Dash", 14, TextAnchor.MiddleLeft, new Vector2(0f, 0f), new Vector2(0f, 0f), new Vector2(16, 2), new Vector2(240, 18), Muted);
        }

        private void BuildWeapon(Transform parent)
        {
            _weaponBox = Rect(parent, "WeaponBox", new Vector2(1f, 0f), new Vector2(1f, 0f), new Vector2(-18, 16), new Vector2(330, 84));
            var bg = _weaponBox.gameObject.AddComponent<Image>();
            bg.color = Panel; bg.raycastTarget = false;
            var wOut = _weaponBox.gameObject.AddComponent<Outline>();
            wOut.effectColor = new Color(0.24f, 0.30f, 0.42f, 0.65f);
            wOut.effectDistance = new Vector2(1f, -1f);
            Img(_weaponBox, "Accent", new Vector2(1f, 0f), new Vector2(1f, 0f), Vector2.zero, new Vector2(4, 78), new Color(0.96f, 0.62f, 0.04f, 0.9f));
            _ammoText = Txt(_weaponBox, "Ammo", 34, TextAnchor.MiddleRight, new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-16, -2), new Vector2(150, 44), Color.white);
            _ammoText.fontStyle = FontStyle.Bold;
            _weaponName = Txt(_weaponBox, "Name", 15, TextAnchor.MiddleLeft, new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(12, -8), new Vector2(150, 20), Color.white);
            _slotText = Txt(_weaponBox, "Slot", 14, TextAnchor.MiddleLeft, new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(12, -28), new Vector2(150, 16), Muted);
            _utilText = Txt(_weaponBox, "Utils", 14, TextAnchor.MiddleRight, new Vector2(1f, 0f), new Vector2(1f, 0f), new Vector2(-16, 6), new Vector2(300, 20), new Color(0.62f, 0.85f, 1f));
        }

        private void BuildMap(Transform parent)
        {
            _map = Rect(parent, "Minimap", new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(14, -14), new Vector2(MapW + 8, _mapH + 8));
            var frame = _map.gameObject.AddComponent<Image>();
            frame.color = new Color(0.03f, 0.04f, 0.06f, 0.85f); frame.raycastTarget = false;
            var mOut = _map.gameObject.AddComponent<Outline>();
            mOut.effectColor = new Color(0.24f, 0.30f, 0.42f, 0.65f);
            mOut.effectDistance = new Vector2(1f, -1f);
            _mapImage = Rect(_map, "MapImage", new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(MapW, _mapH)).gameObject.AddComponent<RawImage>();
            _mapImage.raycastTarget = false;
            _bombDot = Img(_mapImage.transform, "Bomb", new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(9, 9), new Color(1f, 0.35f, 0.25f));
            _bombDot.rectTransform.localRotation = Quaternion.Euler(0, 0, 45f);
            _bombDot.gameObject.SetActive(false);
            _selfArrow = Img(_mapImage.transform, "Self", new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0f), Vector2.zero, new Vector2(2, 14), new Color(1f, 1f, 1f, 0.8f)).rectTransform;
        }

        // ---------- mini-carte ----------
        private void RebuildMapTexture(NetworkPlayerController2D local)
        {
            _mapHalf = ArenaLayout.HalfExtents ?? new Vector2(27.5f, 17.5f);
            _mapH = Mathf.Round(MapW * _mapHalf.y / Mathf.Max(1f, _mapHalf.x));
            _map.sizeDelta = new Vector2(MapW + 8, _mapH + 8);
            _mapImage.rectTransform.sizeDelta = new Vector2(MapW, _mapH);
            int tw = 256, th = Mathf.Max(32, Mathf.RoundToInt(256f * _mapH / MapW));
            if (_mapTex == null || _mapTex.width != tw || _mapTex.height != th)
            {
                if (_mapTex != null) Destroy(_mapTex);
                _mapTex = new Texture2D(tw, th, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
            }
            var px = new Color32[tw * th];
            var floor = new Color32(22, 27, 38, 235);
            for (int i = 0; i < px.Length; i++) px[i] = floor;
            // Camps (zones de départ)
            for (int team = 0; team < 2; team++)
            {
                var cb = MatchManager2v2.CampBounds(team);
                if (cb != null) FillRect(px, tw, th, cb.Value, team == 0 ? new Color32(40, 70, 120, 255) : new Color32(110, 45, 50, 255));
            }
            // Sites
            foreach (var z in ControlZone.All)
            {
                if (z == null) continue;
                var c = (Vector2)z.transform.position;
                var b = new Bounds(c, new Vector3(z.Radius * 2f, z.Radius * 2f, 1f));
                FillCircle(px, tw, th, c, z.Radius, new Color32(120, 88, 30, 255));
            }
            // Murs et caisses (obstacles statiques)
            int mask = local != null ? local.ObstacleMaskValue : Physics2D.DefaultRaycastLayers;
            foreach (var col in FindObjectsByType<Collider2D>(FindObjectsSortMode.None))
            {
                if (col == null || col.isTrigger || !col.enabled || col.attachedRigidbody != null && col.attachedRigidbody.bodyType == RigidbodyType2D.Dynamic) continue;
                if (((1 << col.gameObject.layer) & mask) == 0) continue;
                FillRect(px, tw, th, col.bounds, new Color32(120, 132, 155, 255));
            }
            _mapTex.SetPixels32(px);
            _mapTex.Apply(false);
            _mapImage.texture = _mapTex;

            foreach (var l in _siteLabels) if (l != null) Destroy(l.gameObject);
            _siteLabels.Clear();
            foreach (var z in ControlZone.All)
            {
                if (z == null) continue;
                var t = Txt(_mapImage.transform, "Site_" + z.Label, 14, TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), ToMap(z.transform.position), new Vector2(30, 20), new Color(1f, 0.82f, 0.4f, 0.95f));
                t.text = $"<b>{z.Label}</b>";
                _siteLabels.Add(t);
            }
            MinimapReady = true;
        }

        private Vector2Int ToTex(Vector2 world, int tw, int th) =>
            new Vector2Int(Mathf.RoundToInt((world.x / (_mapHalf.x * 2f) + 0.5f) * (tw - 1)), Mathf.RoundToInt((world.y / (_mapHalf.y * 2f) + 0.5f) * (th - 1)));

        private void FillRect(Color32[] px, int tw, int th, Bounds b, Color32 c)
        {
            var a = ToTex(b.min, tw, th);
            var z = ToTex(b.max, tw, th);
            for (int y = Mathf.Max(0, a.y); y <= Mathf.Min(th - 1, z.y); y++)
                for (int x = Mathf.Max(0, a.x); x <= Mathf.Min(tw - 1, z.x); x++)
                    px[y * tw + x] = c;
        }

        private void FillCircle(Color32[] px, int tw, int th, Vector2 center, float r, Color32 c)
        {
            var a = ToTex(center - new Vector2(r, r), tw, th);
            var z = ToTex(center + new Vector2(r, r), tw, th);
            var m = ToTex(center, tw, th);
            float rx = Mathf.Max(1f, (z.x - a.x) * 0.5f), ry = Mathf.Max(1f, (z.y - a.y) * 0.5f);
            for (int y = Mathf.Max(0, a.y); y <= Mathf.Min(th - 1, z.y); y++)
                for (int x = Mathf.Max(0, a.x); x <= Mathf.Min(tw - 1, z.x); x++)
                {
                    float dx = (x - m.x) / rx, dy = (y - m.y) / ry;
                    if (dx * dx + dy * dy <= 1f) px[y * tw + x] = c;
                }
        }

        private Vector2 ToMap(Vector2 world) =>
            new Vector2(world.x / (_mapHalf.x * 2f) * MapW, world.y / (_mapHalf.y * 2f) * _mapH);

        private Image Dot(int i)
        {
            while (_dots.Count <= i)
            {
                var d = Img(_mapImage.transform, "Dot", new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(8, 8), Color.white);
                _dots.Add(d);
            }
            return _dots[i];
        }

        private void UpdateMap(NetworkPlayerController2D local)
        {
            int key = ArenaLayout.AppliedFor * 1000 + ControlZone.All.Count;
            if (key != _mapBuiltFor) { _mapBuiltFor = key; RebuildMapTexture(local); }
            int n = 0;
            var viewer = NetworkPlayerController2D.Viewer ?? local;
            foreach (var p in NetworkPlayerController2D.AllPlayers)
            {
                if (p == null || !p.IsAlive.Value) continue;
                bool mate = p.TeamId.Value == local.TeamId.Value;
                // Ennemis : seulement ceux qu'on voit (ou repérés par l'équipe)
                var sr = p.GetComponent<SpriteRenderer>();
                if (!mate && (sr == null || !sr.enabled)) continue;
                var d = Dot(n++);
                d.gameObject.SetActive(true);
                bool me = p == viewer;
                d.rectTransform.sizeDelta = me ? new Vector2(10, 10) : new Vector2(8, 8);
                d.color = me ? Color.white : mate ? (local.TeamId.Value == 0 ? new Color(0.36f, 0.66f, 1f) : new Color(1f, 0.45f, 0.45f))
                                              : new Color(1f, 0.25f, 0.2f);
                d.rectTransform.anchoredPosition = ToMap(p.transform.position);
                d.rectTransform.localRotation = mate ? Quaternion.identity : Quaternion.Euler(0, 0, 45f);
            }
            for (int i = n; i < _dots.Count; i++) if (_dots[i].gameObject.activeSelf) _dots[i].gameObject.SetActive(false);
            MinimapDots = n;
            if (viewer != null)
            {
                _selfArrow.gameObject.SetActive(true);
                _selfArrow.anchoredPosition = ToMap(viewer.transform.position);
                _selfArrow.localRotation = viewer.transform.rotation;
                _selfArrow.SetAsLastSibling();
            }
            var mgr = MatchManager2v2.Instance;
            bool bomb = mgr != null && mgr.Bomb.Value == MatchManager2v2.BombPhase.Planted;
            _bombDot.gameObject.SetActive(bomb && Mathf.Repeat(Time.unscaledTime, 0.8f) < 0.55f);
            if (bomb) _bombDot.rectTransform.anchoredPosition = ToMap(mgr.BombPos.Value);
        }

        private void BuildScoreboard(Transform parent)
        {
            _scoreboard = Rect(parent, "Scoreboard", new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(560, 320));
            var bg = _scoreboard.gameObject.AddComponent<Image>();
            bg.color = new Color(0.04f, 0.05f, 0.075f, 0.94f);
            bg.raycastTarget = false;
            var sbOutline = _scoreboard.gameObject.AddComponent<Outline>();
            sbOutline.effectColor = new Color(0.24f, 0.30f, 0.42f, 0.75f);
            sbOutline.effectDistance = new Vector2(1f, -1f);
            Img(_scoreboard, "ScoreboardAccent", new Vector2(0f, 1f), new Vector2(0f, 1f), Vector2.zero, new Vector2(560, 3), new Color(0.96f, 0.62f, 0.04f, 0.95f));
            _scoreboardText = Txt(_scoreboard, "Rows", 15, TextAnchor.UpperLeft, new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(18, -16), new Vector2(524, 288), Color.white);
            _scoreboard.gameObject.SetActive(false);
            _pingPill = Rect(parent, "PingPill", new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-18, -18), new Vector2(128, 28));
            var pBg = _pingPill.gameObject.AddComponent<Image>();
            pBg.color = new Color(0.04f, 0.05f, 0.075f, 0.80f); pBg.raycastTarget = false;
            var pOut = _pingPill.gameObject.AddComponent<Outline>();
            pOut.effectColor = new Color(0.24f, 0.30f, 0.42f, 0.60f); pOut.effectDistance = new Vector2(1f, -1f);
            _pingText = Txt(_pingPill, "PingText", 14, TextAnchor.MiddleCenter, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(124, 24), new Color(0.35f, 0.90f, 0.55f));
            _pingPill.gameObject.SetActive(false);
        }

        // ---------- mise à jour ----------
        private void Update()
        {
            var local = NetworkPlayerController2D.Local;
            var mgr = MatchManager2v2.Instance;
            bool inGame = local != null && mgr != null && mgr.Phase.Value != MatchPhase.WaitingForPlayers;
            bool alive = inGame && local.IsAlive.Value;
            _map.gameObject.SetActive(inGame && !BreachlineHudAndDraftUI.ShopVisible);
            _vitals.gameObject.SetActive(alive);
            _weaponBox.gameObject.SetActive(alive);
            if (_pingPill != null && _pingText != null)
            {
                _pingPill.gameObject.SetActive(inGame);
                if (inGame && Time.unscaledTime >= _nextPingUpdate)
                {
                    _nextPingUpdate = Time.unscaledTime + 0.5f;
                    var nm = Unity.Netcode.NetworkManager.Singleton;
                    var utp = nm != null ? nm.GetComponent<Unity.Netcode.Transports.UTP.UnityTransport>() : null;
                    int rtt = 0;
                    if (utp != null && nm.IsConnectedClient && !nm.IsHost)
                    {
                        _pingMeter.Update(utp.ConnectionData.Address, (int)utp.GetCurrentRtt(Unity.Netcode.NetworkManager.ServerClientId), Time.unscaledTime);
                        rtt = _pingMeter.Current(Time.unscaledTime);
                    }
                    else _pingMeter.Reset();
                    if (rtt <= 0) rtt = GameSettings.SimulatedRttMs();
                    string pingStr = rtt > 0 ? $"PING {rtt} ms" : "PING < 1 ms";
                    if (ArenaLayout.SelectedMap == 1 && local != null)
                    {
                        string floor = HouseMapBuilder.FloorOf(local.transform.position) == 1 ? "1er ÉTAGE" : "RDC";
                        _pingPill.sizeDelta = new Vector2(215, 28);
                        _pingText.rectTransform.sizeDelta = new Vector2(210, 24);
                        _pingText.text = $"{floor}  ·  {pingStr}";
                    }
                    else
                    {
                        _pingPill.sizeDelta = new Vector2(128, 28);
                        _pingText.rectTransform.sizeDelta = new Vector2(124, 24);
                        _pingText.text = pingStr;
                    }
                    _pingText.color = rtt <= 70 ? new Color(0.35f, 0.90f, 0.55f) : rtt <= 140 ? new Color(0.96f, 0.72f, 0.22f) : new Color(1f, 0.35f, 0.35f);
                }
            }
            bool tabHeld = inGame && Keyboard.current != null && Keyboard.current.tabKey.isPressed;
            if (tabHeld && !ScoreboardVisible) ScoreboardOpens++;
            ScoreboardVisible = tabHeld;
            if (_scoreboard != null)
            {
                _scoreboard.gameObject.SetActive(tabHeld);
                if (tabHeld)
                {
                    var sb = new System.Text.StringBuilder();
                    for (int team = 0; team <= 1; team++)
                    {
                        sb.AppendLine(team == 0 ? "<color=#5BA8FF><b>ÉQUIPE BLEUE</b></color>" : "<color=#FF6B6B><b>ÉQUIPE ROUGE</b></color>");
                        foreach (var p in NetworkPlayerController2D.AllPlayers)
                        {
                            if (p == null || p.TeamId.Value != team) continue;
                            string state = p.IsAlive.Value ? $"{p.Health.Value} PV" : "<color=#9AA4B5>MORT</color>";
                            string wName = p.Weapon != null ? p.Weapon.CurrentWeapon.Name : "-";
                            string cred = p.Weapon != null ? $" · {p.Weapon.Credits.Value} or" : "";
                            sb.AppendLine($"  {p.PlayerName.Value}  |  {state}  |  {wName}{cred}");
                        }
                        if (team == 0) sb.AppendLine();
                    }
                    _scoreboardText.text = sb.ToString();
                }
            }
            if (!inGame) return;
            if (_map.gameObject.activeSelf) UpdateMap(local);
            if (!alive) return;

            var w = local.Weapon;
            // Vie
            int hp = local.Health.Value;
            float ratio = Mathf.Clamp01(hp / (float)Mathf.Max(1, local.MaxHealth));
            _hpValue.text = hp.ToString();
            Color hc = ratio > 0.6f ? new Color(0.3f, 0.85f, 0.55f) : ratio > 0.3f ? new Color(0.96f, 0.69f, 0.25f) : new Color(1f, 0.35f, 0.31f);
            _hpValue.color = ratio > 0.3f ? Color.white : hc;
            _hpFill.color = hc;
            _hpFill.rectTransform.sizeDelta = new Vector2(240f * ratio, 8f);
            _hpLagValue = _hpLagValue > ratio ? Mathf.MoveTowards(_hpLagValue, ratio, Time.unscaledDeltaTime * 0.6f) : ratio;
            _hpLag.rectTransform.sizeDelta = new Vector2(240f * _hpLagValue, 8f);
            _armorTag.text = w != null && w.HasArmor ? "<b>ARMURE</b>" : "";
            _goldText.text = w != null ? $"<b>{w.Credits.Value}</b> <size=11>or</size>" : "";
            int dashes = local.DashesLeft;
            string dashKey = Binds.KeyName(Binds.Get(BindAction.Dash));
            string pips = new string('■', Mathf.Max(0, dashes)) + new string('□', Mathf.Max(0, local.DashesPerRound - dashes));
            _dashText.text = dashes <= 0 ? "DASH épuisé" : local.DashCooldown01 > 0f ? $"DASH <color=#5B6577>{pips}</color>" : $"DASH <color=#4FD8FF>{pips}</color>  {dashKey}";

            // Arme
            if (w != null)
            {
                var cw = w.CurrentWeapon;
                _weaponName.text = $"<b>{cw.Name}</b>";
                int ammo = w.Ammo.Value, mag = cw.MagSize;
                if (w.IsReloading) _ammoText.text = "<size=20><color=#F5C542>RECHARGE…</color></size>";
                else
                {
                    int a = ammo < 0 ? mag : ammo;
                    string col = a == 0 ? "FF5A4F" : a <= mag / 4 ? "F5B041" : "FFFFFF";
                    _ammoText.text = $"<color=#{col}>{a}</color><size=18><color=#7D8799> / {mag}</color></size>";
                }
                string gear = GearCatalog.Describe(w.GearMask.Value);
                string k1 = Binds.KeyName(Binds.Get(BindAction.Primary)), k2 = Binds.KeyName(Binds.Get(BindAction.Secondary));
                string other = w.HoldingPrimary ? $"{k2} : {WeaponCatalog.GetByIndex(w.SecondaryOrSidearm).Name}"
                             : w.PrimaryIndex.Value >= 0 ? $"{k1} : {WeaponCatalog.GetByIndex(w.PrimaryIndex.Value).Name}" : "";
                _slotText.text = gear.Length > 0 ? (other.Length > 0 ? other + "  ·  " : "") + gear : other;
                string utils = "";
                for (int k = 0; k < UtilityCatalog.Count; k++)
                    if (w.HasUtility((UtilityKind)k))
                        utils += $"  <color=#5B6577>[</color>{Binds.KeyName(Binds.Get(BindAction.Smoke + k))}<color=#5B6577>]</color> {UtilityCatalog.Names[k]}";
                _utilText.text = utils;
            }
        }
    }
}
