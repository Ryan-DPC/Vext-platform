using UnityEngine;

namespace Breachline.Game
{
    /// <summary>
    /// Charge posée : objet clignotant avec bips qui s'accélèrent, cercle de désamorçage ;
    /// effets d'explosion et de désamorçage. Créé sur chaque client à partir de l'état du MatchManager.
    /// </summary>
    public class BombVisual : MonoBehaviour
    {
        private static BombVisual _current;
        private static Sprite _disc;
        private SpriteRenderer _core, _ring;
        private TextMesh _label;
        private float _nextBeep;

        /// <summary>Événements reçus (auto-test) : 1 = posée, 2 = désamorcée, 3 = explosion.</summary>
        public static int LastEvent;
        public static string LastEventBy = string.Empty;

        private static Sprite Disc
        {
            get
            {
                if (_disc != null) return _disc;
                const int n = 64;
                var tex = new Texture2D(n, n, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
                var px = new Color32[n * n];
                for (int y = 0; y < n; y++)
                    for (int x = 0; x < n; x++)
                    {
                        float d = new Vector2(x - n / 2f + 0.5f, y - n / 2f + 0.5f).magnitude / (n / 2f);
                        px[y * n + x] = new Color32(255, 255, 255, (byte)(Mathf.Clamp01((1f - d) * 4f) * 255));
                    }
                tex.SetPixels32(px);
                tex.Apply();
                _disc = Sprite.Create(tex, new Rect(0, 0, n, n), new Vector2(0.5f, 0.5f), n / 2f);
                return _disc;
            }
        }

        private static SpriteRenderer MakeDisc(Transform parent, string name, Color c, float radius, int order)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            var sr = go.AddComponent<SpriteRenderer>();
            sr.sprite = Disc;
            sr.color = c;
            sr.sortingOrder = order;
            go.transform.localScale = Vector3.one * radius;
            return sr;
        }

        /// <summary>Appelé chaque image par le MatchManager (tous les clients).</summary>
        public static void Sync(MatchManager2v2 mgr)
        {
            bool planted = mgr != null && mgr.Phase.Value == MatchPhase.PlayingRound && mgr.Bomb.Value == MatchManager2v2.BombPhase.Planted;
            if (!planted)
            {
                if (_current != null) Destroy(_current.gameObject);
                _current = null;
                return;
            }
            if (Application.isBatchMode) return;
            if (_current == null)
            {
                var go = new GameObject("Bomb");
                _current = go.AddComponent<BombVisual>();
                _current._ring = MakeDisc(go.transform, "DefuseZone", new Color(1f, 0.3f, 0.25f, 0.12f), MatchManager2v2.DefuseRadius, 6);
                _current._core = MakeDisc(go.transform, "Core", new Color(1f, 0.25f, 0.2f, 1f), 0.28f, 14);
                var lab = new GameObject("Label");
                lab.transform.SetParent(go.transform, false);
                lab.transform.localPosition = new Vector3(0f, 0.6f, 0f);
                var font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
                var tm = lab.AddComponent<TextMesh>();
                tm.font = font; tm.fontSize = 44; tm.characterSize = 0.075f; tm.anchor = TextAnchor.MiddleCenter; tm.fontStyle = FontStyle.Bold;
                tm.color = new Color(1f, 0.45f, 0.4f);
                lab.GetComponent<MeshRenderer>().sharedMaterial = font.material;
                lab.GetComponent<MeshRenderer>().sortingOrder = 44;
                _current._label = tm;
            }
            _current.transform.position = mgr.BombPos.Value;
            int left = mgr.BombSecondsLeft.Value;
            _current._label.text = $"CHARGE {left}s";
            // Bips de plus en plus rapprochés
            float frac = Mathf.Clamp01(left / MatchManager2v2.BombSeconds);
            if (Time.time >= _current._nextBeep)
            {
                _current._nextBeep = Time.time + Mathf.Lerp(0.18f, 1.1f, frac);
                Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.CardPick, mgr.BombPos.Value, 0.35f);
                _current._core.transform.localScale = Vector3.one * 0.42f;
            }
            _current._core.transform.localScale = Vector3.Lerp(_current._core.transform.localScale, Vector3.one * 0.28f, Time.deltaTime * 8f);
        }

        public static void OnEvent(int kind, Vector2 pos, string who)
        {
            LastEvent = kind;
            LastEventBy = who;
            if (Application.isBatchMode) return;
            switch (kind)
            {
                case 1: Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.RoundStart, pos, 0.8f); break;
                case 2: Burst(pos, new Color(0.4f, 1f, 0.55f), 3f, 0.8f); Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.RoundWin, pos, 0.8f); break;
                case 3: Burst(pos, new Color(1f, 0.6f, 0.25f), 9f, 1.2f); Breachline.Audio.Sfx.PlayAt(Breachline.Audio.SfxId.ShotHeavy, pos, 1f); break;
            }
        }

        private static void Burst(Vector2 pos, Color c, float radius, float life)
        {
            var go = new GameObject("BombBurst");
            go.transform.position = pos;
            var b = go.AddComponent<BurstFx>();
            b.Init(MakeDisc(go.transform, "Flash", c, 0.5f, 48), radius, life);
        }

        private class BurstFx : MonoBehaviour
        {
            private SpriteRenderer _sr;
            private float _r, _life, _t;
            public void Init(SpriteRenderer sr, float r, float life) { _sr = sr; _r = r; _life = life; }
            private void Update()
            {
                _t += Time.deltaTime;
                float k = Mathf.Clamp01(_t / _life);
                _sr.transform.localScale = Vector3.one * Mathf.Lerp(0.5f, _r, Mathf.Sqrt(k));
                var c = _sr.color; c.a = 0.85f * (1f - k); _sr.color = c;
                if (_t >= _life) Destroy(gameObject);
            }
        }
    }
}
