using Breachline.Player;
using UnityEngine;

namespace Breachline.UI
{
    /// <summary>
    /// Nom + barre de vie au-dessus d'un joueur (objet séparé : ne tourne pas avec le joueur).
    /// Visible seulement quand le joueur est vivant et visible pour le joueur local.
    /// </summary>
    public class PlayerOverheadUI : MonoBehaviour
    {
        private NetworkPlayerController2D _player;
        private SpriteRenderer _playerSprite;
        private Transform _fill;
        private Transform _lag;
        private SpriteRenderer _fillSr;
        private SpriteRenderer _bgSr;
        private SpriteRenderer _lagSr;
        private TextMesh _name;
        private float _lagValue = 1f;
        private const float BarWidth = 1.3f;
        private const float BarHeight = 0.13f;

        public static PlayerOverheadUI Attach(NetworkPlayerController2D player)
        {
            var go = new GameObject($"Overhead_{player.OwnerClientId}");
            var ui = go.AddComponent<PlayerOverheadUI>();
            ui._player = player;
            ui._playerSprite = player.GetComponent<SpriteRenderer>();
            ui.Build();
            return ui;
        }

        private void Build()
        {
            _bgSr = MakeBar("Bg", new Color(0.02f, 0.03f, 0.05f, 0.9f), 7, -0.04f, BarWidth + 0.08f, BarHeight + 0.08f);
            _lagSr = MakeBar("Lag", new Color(1f, 0.9f, 0.9f, 0.85f), 8, 0f, BarWidth, BarHeight);
            _lag = _lagSr.transform;
            _fillSr = MakeBar("Fill", Color.white, 9, 0f, BarWidth, BarHeight);
            _fill = _fillSr.transform;
            _name = WorldFx.CreateText(transform, "Name", 9);
            _name.transform.localPosition = new Vector3(0f, 0.42f, 0f);
            _name.characterSize = 0.075f;
            _name.fontStyle = FontStyle.Bold;
        }

        private SpriteRenderer MakeBar(string name, Color color, int order, float xOffset, float width, float height)
        {
            var go = new GameObject(name);
            go.transform.SetParent(transform, false);
            go.transform.localPosition = new Vector3(-BarWidth * 0.5f + xOffset, 0f, 0f);
            go.transform.localScale = new Vector3(width, height, 1f);
            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = WorldFx.WhiteSprite;
            sr.color = color;
            sr.sortingOrder = order;
            return sr;
        }

        private void LateUpdate()
        {
            if (_player == null) { Destroy(gameObject); return; }

            transform.position = _player.transform.position + new Vector3(0f, 1.0f, 0f);
            bool show = _player.IsAlive.Value && _playerSprite != null && _playerSprite.enabled;
            _bgSr.enabled = show;
            _fillSr.enabled = show;
            _lagSr.enabled = show;
            _name.gameObject.SetActive(show && !_player.IsOwner);
            if (!show) return;

            float ratio = Mathf.Clamp01(_player.Health.Value / (float)Mathf.Max(1, _player.MaxHealth));
            // La partie claire « rattrape » la vie restante : on voit combien on vient de perdre
            _lagValue = ratio > _lagValue ? ratio : Mathf.MoveTowards(_lagValue, ratio, Time.deltaTime * 0.7f);
            _fill.localScale = new Vector3(BarWidth * ratio, BarHeight, 1f);
            _lag.localScale = new Vector3(BarWidth * _lagValue, BarHeight, 1f);

            Color team = _player.TeamId.Value == 0 ? new Color(0.35f, 0.66f, 1f) : new Color(1f, 0.42f, 0.42f);
            _fillSr.color = ratio < 0.3f ? Color.Lerp(new Color(1f, 0.2f, 0.15f), team, Mathf.PingPong(Time.time * 4f, 1f)) : team;
            _name.text = _player.PlayerName.Value.ToString();
            _name.color = team;
        }
    }
}
