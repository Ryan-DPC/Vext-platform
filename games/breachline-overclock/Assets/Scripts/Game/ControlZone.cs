using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Game
{
    /// <summary>
    /// Site à capturer (A / B). L'état de capture est tenu par MatchManager2v2 (serveur) ;
    /// ce composant ne fait que l'afficher : disque, anneau de progression à la couleur de l'équipe, lettre.
    /// Dessiné par-dessus le brouillard : on sait toujours où en sont les sites.
    /// </summary>
    public class ControlZone : MonoBehaviour
    {
        [SerializeField] private string label = "A";
        [SerializeField] private float radius = 2.6f;

        public static readonly List<ControlZone> All = new List<ControlZone>();
        public string Label => label;
        public float Radius => radius;

        /// <summary>Progression affichée : -1 (rouge) … 0 (neutre) … +1 (bleu).</summary>
        public float Progress { get; set; }
        public bool Contested { get; set; }
        /// <summary>Secondes avant ouverture (0 = capturable).</summary>
        public int LockedFor { get; set; }

        private SpriteRenderer _disc;
        private LineRenderer _ring;
        private LineRenderer _progressArc;
        private TextMesh _letter;
        private static Sprite _discSprite;
        private static Material _lineMat;
        private const int Segments = 72;

        public static readonly Color Blue = new Color(0.35f, 0.66f, 1f);
        public static readonly Color Red = new Color(1f, 0.42f, 0.42f);

        private void OnEnable() { if (!All.Contains(this)) All.Add(this); }
        private void OnDisable() { All.Remove(this); }

        public bool Contains(Vector2 p) => (p - (Vector2)transform.position).sqrMagnitude <= radius * radius;

        private void Start()
        {
            if (Application.isBatchMode) return;
            if (_lineMat == null) _lineMat = new Material(Shader.Find("Sprites/Default"));

            var discGo = new GameObject("Disc");
            discGo.transform.SetParent(transform, false);
            discGo.transform.localScale = Vector3.one * radius * 2f;
            _disc = discGo.AddComponent<SpriteRenderer>();
            _disc.sprite = DiscSprite();
            _disc.sortingOrder = 0;

            _ring = MakeLine("Ring", 0.07f, 7);
            SetCircle(_ring, 1f);
            _progressArc = MakeLine("Progress", 0.16f, 8);

            var letterGo = new GameObject("Letter");
            letterGo.transform.SetParent(transform, false);
            _letter = letterGo.AddComponent<TextMesh>();
            var font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            _letter.font = font;
            _letter.fontSize = 64;
            _letter.characterSize = 0.09f;
            _letter.anchor = TextAnchor.MiddleCenter;
            _letter.alignment = TextAlignment.Center;
            _letter.fontStyle = FontStyle.Bold;
            var mr = letterGo.GetComponent<MeshRenderer>();
            mr.sharedMaterial = font.material;
            mr.sortingOrder = 8;
        }

        private LineRenderer MakeLine(string name, float width, int order)
        {
            var go = new GameObject(name);
            go.transform.SetParent(transform, false);
            var lr = go.AddComponent<LineRenderer>();
            lr.useWorldSpace = false;
            lr.loop = false;
            lr.widthMultiplier = width;
            lr.sharedMaterial = _lineMat;
            lr.sortingOrder = order;
            lr.numCapVertices = 2;
            return lr;
        }

        private void SetCircle(LineRenderer lr, float fraction)
        {
            int n = Mathf.Max(2, Mathf.CeilToInt(Segments * Mathf.Clamp01(fraction)) + 1);
            lr.positionCount = n;
            for (int i = 0; i < n; i++)
            {
                float a = Mathf.PI * 0.5f - (i / (float)(n - 1)) * Mathf.PI * 2f * Mathf.Clamp01(fraction);
                lr.SetPosition(i, new Vector3(Mathf.Cos(a) * radius, Mathf.Sin(a) * radius, 0f));
            }
        }

        private static Sprite DiscSprite()
        {
            if (_discSprite != null) return _discSprite;
            const int n = 128;
            var tex = new Texture2D(n, n, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            var px = new Color[n * n];
            for (int y = 0; y < n; y++)
                for (int x = 0; x < n; x++)
                {
                    float dx = (x + 0.5f) / n * 2f - 1f, dy = (y + 0.5f) / n * 2f - 1f;
                    float r = Mathf.Sqrt(dx * dx + dy * dy);
                    // disque doux + hachures diagonales légères (lisible comme « zone »)
                    float stripe = ((x + y) / 6) % 2 == 0 ? 1f : 0.55f;
                    px[y * n + x] = new Color(1f, 1f, 1f, r <= 1f ? stripe : 0f);
                }
            tex.SetPixels(px);
            tex.Apply();
            _discSprite = Sprite.Create(tex, new Rect(0, 0, n, n), new Vector2(0.5f, 0.5f), n);
            return _discSprite;
        }

        private void Update()
        {
            if (_disc == null) return;
            float p = Progress;
            Color team = p >= 0f ? Blue : Red;
            Color neutral = new Color(0.85f, 0.88f, 0.95f);
            Color tint = Color.Lerp(neutral, team, Mathf.Abs(p));
            _disc.color = new Color(tint.r, tint.g, tint.b, (LockedFor > 0 ? 0.035f : 0.07f) + 0.08f * Mathf.Abs(p));
            Color ringColor = Contested ? Color.Lerp(new Color(1f, 0.8f, 0.2f), Color.white, Mathf.PingPong(Time.time * 3f, 1f)) : tint;
            _ring.startColor = _ring.endColor = new Color(ringColor.r, ringColor.g, ringColor.b, 0.55f);
            _progressArc.enabled = Mathf.Abs(p) > 0.005f;
            if (_progressArc.enabled)
            {
                SetCircle(_progressArc, Mathf.Abs(p));
                _progressArc.startColor = _progressArc.endColor = team;
            }
            if (LockedFor > 0)
            {
                _ring.startColor = _ring.endColor = new Color(0.6f, 0.64f, 0.72f, 0.3f);
                _letter.text = $"{label}\n<size=30>{LockedFor}s</size>";
                _letter.color = new Color(0.7f, 0.74f, 0.82f, 0.6f);
                return;
            }
            _letter.text = Mathf.Abs(p) > 0.005f ? $"{label}\n<size=36>{Mathf.Abs(p) * 100f:0}%</size>" : label;
            _letter.color = new Color(tint.r, tint.g, tint.b, 0.9f);
        }
    }
}
