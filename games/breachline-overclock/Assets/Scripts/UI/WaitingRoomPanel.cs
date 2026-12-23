using System.Text;
using Breachline.Game;
using Breachline.Player;
using UnityEngine;
using UnityEngine.UI;

namespace Breachline.UI
{
    /// <summary>Waiting room of a dedicated server: who is here, who is ready, and the Ready button.</summary>
    public class WaitingRoomPanel : MonoBehaviour
    {
        private const float RefreshSeconds = 0.2f;
        private static readonly Color ReadyColor = new Color(0.16f, 0.55f, 0.32f);
        private static readonly Color NotReadyColor = new Color(0.90f, 0.55f, 0.05f);

        private GameObject _box;
        private Text _title, _roster, _buttonLabel;
        private Image _buttonImage;
        private float _nextRefresh;
        private string _loggedRoster;

        public static WaitingRoomPanel Build(RectTransform hudPanel, Font font)
        {
            var panel = hudPanel.gameObject.AddComponent<WaitingRoomPanel>();
            panel.BuildBox(hudPanel, font);
            return panel;
        }

        private void BuildBox(RectTransform parent, Font font)
        {
            _box = new GameObject("WaitingRoom", typeof(RectTransform), typeof(Image));
            _box.transform.SetParent(parent, false);
            Place(_box, Vector2.zero, new Vector2(460, 440));
            _box.GetComponent<Image>().color = new Color(0.05f, 0.06f, 0.09f, 0.92f);

            _title = AddText(_box.transform, font, "Title", 20, new Vector2(0, 176), new Vector2(430, 60));
            _roster = AddText(_box.transform, font, "Roster", 16, new Vector2(0, 14), new Vector2(400, 260));

            var button = new GameObject("ReadyBtn", typeof(RectTransform), typeof(Image), typeof(Button));
            button.transform.SetParent(_box.transform, false);
            Place(button, new Vector2(0, -172), new Vector2(240, 48));
            _buttonImage = button.GetComponent<Image>();
            button.GetComponent<Button>().onClick.AddListener(ToggleReady);
            _buttonLabel = AddText(button.transform, font, "Label", 18, Vector2.zero, new Vector2(230, 44));
            _box.SetActive(false);
        }

        private static void Place(GameObject go, Vector2 position, Vector2 size)
        {
            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = rt.anchorMax = rt.pivot = new Vector2(0.5f, 0.5f);
            rt.anchoredPosition = position;
            rt.sizeDelta = size;
        }

        private static Text AddText(Transform parent, Font font, string name, int size, Vector2 position, Vector2 box)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Text));
            go.transform.SetParent(parent, false);
            Place(go, position, box);
            var text = go.GetComponent<Text>();
            text.font = font;
            text.fontSize = size;
            text.alignment = TextAnchor.MiddleCenter;
            text.color = new Color(0.90f, 0.92f, 0.96f);
            text.raycastTarget = false;
            return text;
        }

        private static void ToggleReady()
        {
            BreachlineHudAndDraftUI.NoteClick(); // otherwise the HUD click fallback toggles it twice
            var local = NetworkPlayerController2D.Local;
            if (local != null) local.SetReadyServerRpc(!local.IsReady.Value);
        }

        /// <summary>A headless bot shows nothing: its log says what its waiting room contains.</summary>
        private void LogRosterForBots(string roster)
        {
            if (!Breachline.Vext.VextBridge.Config.IsBot || roster == _loggedRoster) return;
            _loggedRoster = roster;
            string plain = System.Text.RegularExpressions.Regex.Replace(roster, "<[^>]+>", string.Empty);
            Debug.Log($"[Bot] Waiting room: {plain.Trim().Replace("\r", string.Empty).Replace("\n", " | ")}");
        }

        private void Update()
        {
            var match = MatchManager2v2.Instance;
            var local = NetworkPlayerController2D.Local;
            bool visible = match != null && match.IsSpawned && local != null && match.InWaitingRoom;
            if (_box.activeSelf != visible) _box.SetActive(visible);
            if (!visible || Time.unscaledTime < _nextRefresh) return;
            _nextRefresh = Time.unscaledTime + RefreshSeconds;

            int size = match.TeamSize.Value;
            int players = 0, ready = 0;
            var roster = new StringBuilder();
            foreach (var player in NetworkPlayerController2D.AllPlayers)
            {
                if (player == null) continue;
                players++;
                if (player.IsReady.Value) ready++;
                string name = player == local ? $"<b>{player.PlayerName.Value}</b>" : player.PlayerName.Value.ToString();
                string state = player.IsReady.Value ? "<color=#73F29A>prêt</color>" : "<color=#9AA4B5>pas prêt</color>";
                roster.AppendLine($"{name}   ·   {state}");
            }
            LogRosterForBots(roster.ToString());
            _title.text = $"<b>SALLE D'ATTENTE  {size}v{size}</b>\n<size=14>{players}/{size * 2} joueurs   ·   {ready} prêts</size>";
            _roster.text = players < WaitingRoom.MinPlayers ? roster + "\nEn attente d'un autre joueur…" : roster.ToString();
            _buttonLabel.text = local.IsReady.Value ? "ANNULER" : "PRÊT";
            _buttonImage.color = local.IsReady.Value ? ReadyColor : NotReadyColor;
        }
    }
}
