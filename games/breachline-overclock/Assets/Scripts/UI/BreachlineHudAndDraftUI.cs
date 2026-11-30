using Breachline.Cards;
using Breachline.Combat;
using Breachline.Game;
using Breachline.Player;
using Breachline.Vext;
using Unity.Netcode;
using Unity.Netcode.Transports.UTP;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem.UI;
using UnityEngine.UI;

namespace Breachline.UI
{
    /// <summary>
    /// Self-contained runtime UI for Host/Join menu, 2v2 Score/HP HUD, and Overclock Card Draft.
    /// </summary>
    public class BreachlineHudAndDraftUI : MonoBehaviour
    {
        private Canvas _canvas;
        private GameObject _menuPanel;
        private GameObject _hudPanel;
        private GameObject _draftPanel;
        private GameObject _matchOverPanel;

        private InputField _ipInput;
        private InputField _vextEmailInput;
        private InputField _vextPasswordInput;
        private GameObject _vextLoginBox;
        private Text _vextBadgeText;
        private Text _scoreText;
        private Text _phaseText;
        private Text _hpText;
        private Text _matchOverText;
        private Text _weaponLabel;
        private Text _skinLabel;
        private Transform _cardsContainer;

        private Font _font;
        private bool _reportedResult;
        private int _selectedWeaponIdx;
        private int _selectedSkinIdx;
        private string _lastPresenceKey;

        private void Awake()
        {
            _selectedWeaponIdx = PlayerPrefs.GetInt("vext_weapon_idx", 0);
            _selectedSkinIdx = PlayerPrefs.GetInt("vext_skin_idx", 0);
            _font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            EnsureEventSystem();
            BuildCanvas();
        }

        private void OnEnable()
        {
            VextBridge.OnProfileUpdated += RefreshVextBadge;
            if (MatchManager2v2.Instance != null)
            {
                MatchManager2v2.Instance.OnDraftOffered += RefreshDraftCards;
            }
        }

        private void OnDisable()
        {
            VextBridge.OnProfileUpdated -= RefreshVextBadge;
            if (MatchManager2v2.Instance != null)
            {
                MatchManager2v2.Instance.OnDraftOffered -= RefreshDraftCards;
            }
        }

        private void Update()
        {
            var nm = NetworkManager.Singleton;
            bool isConnected = nm != null && nm.IsListening;

            _menuPanel.SetActive(!isConnected);
            _hudPanel.SetActive(isConnected);

            if (!isConnected)
            {
                _draftPanel.SetActive(false);
                _matchOverPanel.SetActive(false);
                _reportedResult = false;
                return;
            }

            var mgr = MatchManager2v2.Instance;
            if (mgr == null) return;

            _scoreText.text = $"BLUE {mgr.Team0Score.Value}   —   ROUND {mgr.CurrentRound.Value}   —   {mgr.Team1Score.Value} RED";
            _phaseText.text = mgr.Phase.Value.ToString().ToUpperInvariant();

            string presenceKey = $"{mgr.Phase.Value}:{mgr.CurrentRound.Value}:{mgr.Team0Score.Value}-{mgr.Team1Score.Value}";
            if (presenceKey != _lastPresenceKey)
            {
                _lastPresenceKey = presenceKey;
                string details = mgr.Phase.Value == MatchPhase.WaitingForPlayers
                    ? "En attente de joueurs"
                    : $"Round {mgr.CurrentRound.Value} • {mgr.Team0Score.Value}-{mgr.Team1Score.Value}";
                VextBridge.SendRichPresence(mgr.Phase.Value.ToString(), details, nm.ConnectedClientsList.Count, 4);
            }

            var localPlayer = FindLocalPlayer();
            if (localPlayer != null)
            {
                var weapon = localPlayer.GetComponent<NetworkWeapon2D>();
                string weaponName = weapon != null ? weapon.CurrentWeapon.Name : "VX-4 Carbine";
                string pName = localPlayer.PlayerName.Value.ToString();
                _hpText.text = $"{pName}  |  TEAM {(localPlayer.TeamId.Value == 0 ? "BLUE" : "RED")}  |  HP: {localPlayer.Health.Value}  |  {weaponName}";
            }

            bool showDraft = mgr.Phase.Value == MatchPhase.CardDraft
                             && localPlayer != null
                             && localPlayer.TeamId.Value == mgr.ClientDraftTeam;

            if (showDraft && !_draftPanel.activeSelf)
            {
                RefreshDraftCards();
            }
            _draftPanel.SetActive(showDraft);

            bool isOver = mgr.Phase.Value == MatchPhase.MatchOver;
            _matchOverPanel.SetActive(isOver);
            if (isOver)
            {
                string winner = mgr.Team0Score.Value > mgr.Team1Score.Value ? "BLUE TEAM WINS!" : "RED TEAM WINS!";
                _matchOverText.text = $"{winner}\n{mgr.Team0Score.Value} - {mgr.Team1Score.Value}";

                if (!_reportedResult && nm.IsServer)
                {
                    _reportedResult = true;
                    string winKey = mgr.Team0Score.Value > mgr.Team1Score.Value ? "team0" : "team1";
                    _ = VextBridge.ReportMatchResultAsync(winKey, mgr.Team0Score.Value, mgr.Team1Score.Value);
                }
            }
        }

        private NetworkPlayerController2D FindLocalPlayer()
        {
            var nm = NetworkManager.Singleton;
            if (nm == null || nm.LocalClient == null || nm.LocalClient.PlayerObject == null) return null;
            return nm.LocalClient.PlayerObject.GetComponent<NetworkPlayerController2D>();
        }

        private void RefreshVextBadge()
        {
            if (_vextBadgeText == null) return;
            if (VextBridge.Config.HasAuth)
            {
                string uname = !string.IsNullOrEmpty(VextBridge.Config.Username) ? VextBridge.Config.Username : "Connecté";
                int onlineCount = 0;
                foreach (var f in VextBridge.Friends)
                {
                    if (f.status == "online") onlineCount++;
                }
                _vextBadgeText.text = $"VEXT: {uname}   |   Amis: {VextBridge.Friends.Count} ({onlineCount} en ligne)   |   Groupes: {VextBridge.Groups.Count}";
                if (_vextLoginBox != null) _vextLoginBox.SetActive(false);
            }
            else
            {
                _vextBadgeText.text = "VEXT: Non connecté (Mode Invité ou Connexion ci-dessous)";
                if (_vextLoginBox != null) _vextLoginBox.SetActive(true);
            }
        }

        private async void OnVextLoginClicked()
        {
            if (_vextEmailInput == null || _vextPasswordInput == null) return;
            _vextBadgeText.text = "VEXT: Connexion en cours...";
            bool ok = await VextBridge.LoginWithVextAsync(_vextEmailInput.text.Trim(), _vextPasswordInput.text);
            if (!ok && _vextBadgeText != null)
            {
                _vextBadgeText.text = "VEXT: Échec de connexion (vérifiez vos identifiants)";
            }
        }

        private void CycleWeapon()
        {
            _selectedWeaponIdx = (_selectedWeaponIdx + 1) % WeaponCatalog.All.Count;
            PlayerPrefs.SetInt("vext_weapon_idx", _selectedWeaponIdx);
            if (_weaponLabel != null)
            {
                _weaponLabel.text = $"ARME: {WeaponCatalog.GetByIndex(_selectedWeaponIdx).Name}";
            }
        }

        private void CycleSkin()
        {
            _selectedSkinIdx = (_selectedSkinIdx + 1) % OperatorSkins.All.Count;
            PlayerPrefs.SetInt("vext_skin_idx", _selectedSkinIdx);
            if (_skinLabel != null)
            {
                _skinLabel.text = $"SKIN: {OperatorSkins.GetByIndex(_selectedSkinIdx).Name}";
            }
        }

        private void OnHostClicked()
        {
            var nm = NetworkManager.Singleton;
            if (nm == null) return;
            var transport = nm.GetComponent<UnityTransport>();
            if (transport != null) transport.SetConnectionData("0.0.0.0", 7777);
            nm.StartHost();
        }

        private void OnJoinClicked()
        {
            var nm = NetworkManager.Singleton;
            if (nm == null) return;
            var transport = nm.GetComponent<UnityTransport>();
            string ip = string.IsNullOrWhiteSpace(_ipInput.text) ? "127.0.0.1" : _ipInput.text.Trim();
            if (transport != null) transport.SetConnectionData(ip, 7777);
            nm.StartClient();
        }

        private void RefreshDraftCards()
        {
            if (_cardsContainer == null || MatchManager2v2.Instance == null) return;

            for (int i = _cardsContainer.childCount - 1; i >= 0; i--)
            {
                Destroy(_cardsContainer.GetChild(i).gameObject);
            }

            foreach (string cardId in MatchManager2v2.Instance.ClientOfferedCardIds)
            {
                var card = OverclockCardCatalog.GetById(cardId);
                if (card == null) continue;

                var btnObj = CreateButton(_cardsContainer, $"Card_{card.Id}",
                    $"[{card.Rarity.ToString().ToUpperInvariant()}]\n{card.Title}\n\n{card.Description}",
                    new Vector2(220, 260), new Color(0.118f, 0.145f, 0.196f, 0.98f),
                    () =>
                    {
                        MatchManager2v2.Instance?.SubmitCardPickServerRpc(card.Id);
                        _draftPanel.SetActive(false);
                    });
                btnObj.GetComponentInChildren<Text>().fontSize = 15;
            }
        }

        private static void EnsureEventSystem()
        {
            if (FindFirstObjectByType<EventSystem>() != null) return;
            var es = new GameObject("EventSystem", typeof(EventSystem), typeof(InputSystemUIInputModule));
            DontDestroyOnLoad(es);
        }

        private void BuildCanvas()
        {
            var canvasObj = new GameObject("BreachlineCanvas", typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
            canvasObj.transform.SetParent(transform, false);
            _canvas = canvasObj.GetComponent<Canvas>();
            _canvas.renderMode = RenderMode.ScreenSpaceOverlay;

            var scaler = canvasObj.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280, 720);

            // 1. Menu Panel
            _menuPanel = CreatePanel(_canvas.transform, "MenuPanel", new Color(0.067f, 0.082f, 0.110f, 0.96f));
            var menuCol = CreateVerticalGroup(_menuPanel.transform, "MenuCol", 10);
            CreateText(menuCol.transform, "Title", "BREACHLINE: OVERCLOCK", 34, TextAnchor.MiddleCenter, new Color(0.95f, 0.97f, 1f));
            _vextBadgeText = CreateText(menuCol.transform, "VextBadge", "", 14, TextAnchor.MiddleCenter, new Color(0.58f, 0.78f, 1f));

            _vextLoginBox = CreateVerticalGroup(menuCol.transform, "VextLoginBox", 6);
            _vextEmailInput = CreateInputField(_vextLoginBox.transform, "Email Vext");
            _vextPasswordInput = CreateInputField(_vextLoginBox.transform, "Mot de passe");
            _vextPasswordInput.contentType = InputField.ContentType.Password;
            CreateButton(_vextLoginBox.transform, "VextLoginBtn", "CONNEXION VEXT", new Vector2(260, 36), new Color(0.18f, 0.50f, 0.42f), OnVextLoginClicked);
            RefreshVextBadge();

            _ipInput = CreateInputField(menuCol.transform, "127.0.0.1");

            var weaponBtn = CreateButton(menuCol.transform, "WeaponBtn",
                $"ARME: {WeaponCatalog.GetByIndex(_selectedWeaponIdx).Name}",
                new Vector2(260, 40), new Color(0.16f, 0.20f, 0.27f), CycleWeapon);
            _weaponLabel = weaponBtn.GetComponentInChildren<Text>();

            var skinBtn = CreateButton(menuCol.transform, "SkinBtn",
                $"SKIN: {OperatorSkins.GetByIndex(_selectedSkinIdx).Name}",
                new Vector2(260, 40), new Color(0.16f, 0.20f, 0.27f), CycleSkin);
            _skinLabel = skinBtn.GetComponentInChildren<Text>();

            CreateButton(menuCol.transform, "HostBtn", "HOST MATCH (2v2)", new Vector2(260, 46), new Color(0.145f, 0.388f, 0.922f), OnHostClicked);
            CreateButton(menuCol.transform, "JoinBtn", "JOIN MATCH", new Vector2(260, 46), new Color(0.20f, 0.255f, 0.333f), OnJoinClicked);

            // 2. HUD Panel
            _hudPanel = CreatePanel(_canvas.transform, "HudPanel", Color.clear);
            var topBar = CreateRect(_hudPanel.transform, "TopBar", new Vector2(0.5f, 1f), new Vector2(0.5f, 1f), new Vector2(0, -34), new Vector2(620, 44));
            topBar.gameObject.AddComponent<Image>().color = new Color(0.082f, 0.102f, 0.137f, 0.90f);
            _scoreText = CreateText(topBar, "ScoreText", "BLUE 0 — ROUND 0 — 0 RED", 18, TextAnchor.MiddleCenter, Color.white);
            _phaseText = CreateText(CreateRect(_hudPanel.transform, "PhaseWrap", new Vector2(0.5f, 1f), new Vector2(0.5f, 1f), new Vector2(0, -70), new Vector2(300, 24)),
                "PhaseText", "WAITING", 13, TextAnchor.MiddleCenter, new Color(0.58f, 0.66f, 0.78f));

            var bottomBar = CreateRect(_hudPanel.transform, "BottomBar", new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0, 32), new Vector2(520, 36));
            bottomBar.gameObject.AddComponent<Image>().color = new Color(0.082f, 0.102f, 0.137f, 0.90f);
            _hpText = CreateText(bottomBar, "HpText", "HP: 100", 16, TextAnchor.MiddleCenter, new Color(0.30f, 0.85f, 0.55f));

            // 3. Draft Panel
            _draftPanel = CreatePanel(_canvas.transform, "DraftPanel", new Color(0.05f, 0.06f, 0.09f, 0.88f));
            var draftCol = CreateVerticalGroup(_draftPanel.transform, "DraftCol", 20);
            CreateText(draftCol.transform, "DraftTitle", "OVERCLOCK DRAFT — CHOISISSEZ UNE CARTE", 24, TextAnchor.MiddleCenter, new Color(0.96f, 0.62f, 0.04f));
            var row = new GameObject("CardsRow", typeof(RectTransform), typeof(HorizontalLayoutGroup));
            row.transform.SetParent(draftCol.transform, false);
            var hlg = row.GetComponent<HorizontalLayoutGroup>();
            hlg.spacing = 18;
            hlg.childAlignment = TextAnchor.MiddleCenter;
            hlg.childControlWidth = false;
            hlg.childControlHeight = false;
            _cardsContainer = row.transform;

            // 4. Match Over Panel
            _matchOverPanel = CreatePanel(_canvas.transform, "MatchOverPanel", new Color(0.03f, 0.02f, 0.07f, 0.88f));
            var overCol = CreateVerticalGroup(_matchOverPanel.transform, "OverCol", 18);
            _matchOverText = CreateText(overCol.transform, "MatchOverText", "MATCH OVER", 32, TextAnchor.MiddleCenter, Color.white);
            CreateButton(overCol.transform, "QuitBtn", "QUITTER LA PARTIE", new Vector2(240, 44), new Color(0.85f, 0.25f, 0.35f), () =>
            {
                NetworkManager.Singleton?.Shutdown();
            });
        }

        private GameObject CreatePanel(Transform parent, string name, Color color)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = Vector2.zero;
            rt.anchorMax = Vector2.one;
            rt.offsetMin = Vector2.zero;
            rt.offsetMax = Vector2.zero;
            var img = go.GetComponent<Image>();
            img.color = color;
            img.raycastTarget = color.a > 0.01f;
            return go;
        }

        private RectTransform CreateRect(Transform parent, string name, Vector2 min, Vector2 max, Vector2 pos, Vector2 size)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = min;
            rt.anchorMax = max;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
            return rt;
        }

        private GameObject CreateVerticalGroup(Transform parent, string name, float spacing)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(VerticalLayoutGroup), typeof(ContentSizeFitter));
            go.transform.SetParent(parent, false);
            var vlg = go.GetComponent<VerticalLayoutGroup>();
            vlg.spacing = spacing;
            vlg.childAlignment = TextAnchor.MiddleCenter;
            vlg.childControlWidth = false;
            vlg.childControlHeight = false;
            var csf = go.GetComponent<ContentSizeFitter>();
            csf.horizontalFit = ContentSizeFitter.FitMode.PreferredSize;
            csf.verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            return go;
        }

        private Text CreateText(Transform parent, string name, string content, int fontSize, TextAnchor anchor, Color color)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Text));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.sizeDelta = new Vector2(580, Mathf.Max(32, fontSize + 18));
            var t = go.GetComponent<Text>();
            t.font = _font;
            t.text = content;
            t.fontSize = fontSize;
            t.alignment = anchor;
            t.color = color;
            return t;
        }

        private InputField CreateInputField(Transform parent, string defaultValue)
        {
            var go = new GameObject("IpInput", typeof(RectTransform), typeof(Image), typeof(InputField));
            go.transform.SetParent(parent, false);
            go.GetComponent<RectTransform>().sizeDelta = new Vector2(260, 40);
            go.GetComponent<Image>().color = new Color(0.15f, 0.12f, 0.22f, 1f);

            var txt = CreateText(go.transform, "Text", defaultValue, 16, TextAnchor.MiddleCenter, Color.white);
            txt.rectTransform.anchorMin = Vector2.zero;
            txt.rectTransform.anchorMax = Vector2.one;
            txt.rectTransform.sizeDelta = Vector2.zero;

            var input = go.GetComponent<InputField>();
            input.textComponent = txt;
            input.text = defaultValue;
            return input;
        }

        private GameObject CreateButton(Transform parent, string name, string label, Vector2 size, Color bgColor, UnityEngine.Events.UnityAction onClick)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Image), typeof(Button));
            go.transform.SetParent(parent, false);
            go.GetComponent<RectTransform>().sizeDelta = size;
            go.GetComponent<Image>().color = bgColor;
            go.GetComponent<Button>().onClick.AddListener(onClick);

            var txt = CreateText(go.transform, "Label", label, 16, TextAnchor.MiddleCenter, Color.white);
            txt.rectTransform.anchorMin = Vector2.zero;
            txt.rectTransform.anchorMax = Vector2.one;
            txt.rectTransform.sizeDelta = new Vector2(-16, -16);
            return go;
        }
    }
}
